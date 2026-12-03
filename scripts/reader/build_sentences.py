"""
Builds the sentence pool for the reading page (reader.html).

Usage:
    pip install pymorphy3 wordfreq ruaccent zstandard
    python scripts/reader/build_sentences.py [--cache DIR] [--per-bucket N]

Downloads the Tatoeba exports into the cache directory (default: .cache/tatoeba), then:
1. keeps Russian sentences written by native speakers that have an English translation,
2. keeps 4-14 words and drops near-duplicates and most Tom/Mary sentences,
3. ranks every word by frequency (lemmatized with pymorphy3, ranked with wordfreq; names are
   skipped) and sorts each sentence into a bucket by its rarest word,
4. adds stress marks with ruaccent and flags sentences where a mark contradicts the ru-stress
   dictionary that the card validator uses,
5. writes src/reader/data/bucket-N.json and buckets.json.

Each sentence is [tatoeba id, stressed Russian, English, flags, ranks]: flags is a bit set
(1 = native audio exists on Tatoeba, 2 = at least one stress mark is uncertain), and ranks
holds the frequency rank of each distinct word, rarest first, for the comprehension model in
src/reader/model.ts. Buckets only let the app download the part of the pool near the reader's
vocabulary; the model, not the bucket, decides which sentence comes next.
"""

import argparse
import bz2
import json
import random
import re
import tarfile
import urllib.request
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'src/reader/data'
STRESS_DICTIONARY = ROOT / 'src/validators/ru-stress/dictionary.txt.zst'
EXPORTS = 'https://downloads.tatoeba.org/exports/'
FILES = {
    'rus_sentences_detailed.tsv': 'per_language/rus/rus_sentences_detailed.tsv.bz2',
    'eng_sentences.tsv': 'per_language/eng/eng_sentences.tsv.bz2',
    'links.csv': 'links.tar.bz2',
    'sentences_with_audio.csv': 'sentences_with_audio.tar.bz2',
    'user_languages.csv': 'user_languages.tar.bz2',
}

# Upper frequency rank of the rarest word in each bucket; bucket 1 is index 0.
BUCKET_LIMITS = [500, 1000, 2000, 3500, 6000, 10000, 20000]
UNKNOWN_RANK = 100_000
NAMES = re.compile(r'\b(Том|Тома|Тому|Томом|Томе|Мэри|Мэрии)\b')
NAME_SHARE = 0.04
STRESS = '́'
VOWELS = 'аеиоуыэюяё'
WORD = re.compile(r'[А-Яа-яЁё́-]+')


def fetch(cache: Path) -> None:
    cache.mkdir(parents=True, exist_ok=True)
    for name, remote in FILES.items():
        if (cache / name).exists():
            continue
        archive = cache / Path(remote).name
        if not archive.exists():
            print(f'downloading {remote}')
            request = urllib.request.Request(EXPORTS + remote, headers={'User-Agent': 'genanki-web reader build'})
            with urllib.request.urlopen(request) as response, open(archive, 'wb') as file:
                while chunk := response.read(1 << 20):
                    file.write(chunk)
        if remote.endswith('.tar.bz2'):
            with tarfile.open(archive) as tar:
                tar.extractall(cache, filter='data')
        else:
            with bz2.open(archive) as source, open(cache / name, 'wb') as target:
                while chunk := source.read(1 << 20):
                    target.write(chunk)


def load_pool(cache: Path) -> dict[int, tuple[str, str]]:
    native = set()
    for line in open(cache / 'user_languages.csv', encoding='utf8'):
        parts = line.rstrip('\n').split('\t')
        if len(parts) >= 3 and parts[0] == 'rus' and parts[1] == '5':
            native.add(parts[2])

    russian = {}
    for line in open(cache / 'rus_sentences_detailed.tsv', encoding='utf8'):
        parts = line.split('\t')
        if parts[3] in native and 4 <= len(parts[2].split()) <= 14:
            russian[int(parts[0])] = parts[2].strip()

    linked: dict[int, int] = {}
    for line in open(cache / 'links.csv'):
        source, target = map(int, line.split('\t'))
        if source in russian and source not in linked:
            linked[source] = target
    wanted = set(linked.values())

    english = {}
    for line in open(cache / 'eng_sentences.tsv', encoding='utf8'):
        parts = line.rstrip('\n').split('\t')
        if int(parts[0]) in wanted:
            english[int(parts[0])] = parts[2]

    return {
        sid: (text, english[linked[sid]])
        for sid, text in russian.items()
        if linked.get(sid) in english
    }


def load_audio(cache: Path) -> set[int]:
    return {int(line.split('\t')[0]) for line in open(cache / 'sentences_with_audio.csv')}


def dedupe_key(text: str) -> str:
    text = NAMES.sub('', text.lower().replace('ё', 'е'))
    return re.sub(r'[^а-я ]', '', text).replace('вы ', 'ты ').strip()


class Scorer:
    def __init__(self) -> None:
        import pymorphy3
        from wordfreq import top_n_list

        self.morph = pymorphy3.MorphAnalyzer()
        self.rank: dict[str, int] = {}
        for i, word in enumerate(top_n_list('ru', 100_000)):
            self.rank.setdefault(word.replace('ё', 'е'), i)
        self.lemmas: dict[str, str] = {}

    def lemma(self, word: str) -> str:
        if word not in self.lemmas:
            self.lemmas[word] = self.morph.parse(word)[0].normal_form.replace('ё', 'е')
        return self.lemmas[word]

    def ranks(self, text: str) -> list[int]:
        """One 1-based frequency rank per distinct lemma, rarest first; names are skipped."""
        by_lemma: dict[str, int] = {}
        for i, word in enumerate(WORD.findall(text)):
            # a capital letter inside the sentence marks a name, which says nothing about difficulty
            if i > 0 and word[0].isupper():
                continue
            plain = word.lower().replace('ё', 'е').strip('-')
            if not plain:
                continue
            lemma = self.lemma(plain)
            rank = min(self.rank.get(lemma, UNKNOWN_RANK), self.rank.get(plain, UNKNOWN_RANK)) + 1
            by_lemma[lemma] = min(rank, by_lemma.get(lemma, rank))
        return sorted(by_lemma.values(), reverse=True)


def bucket_of(ranks: list[int]) -> int | None:
    rarest = ranks[0] if ranks else 1
    for bucket, limit in enumerate(BUCKET_LIMITS, start=1):
        if rarest <= limit:
            return bucket
    return None


def load_stress_dictionary() -> dict[str, set[str]]:
    import zstandard

    text = zstandard.ZstdDecompressor().decompress(STRESS_DICTIONARY.read_bytes()).decode()
    forms: dict[str, set[str]] = defaultdict(set)
    previous = ''
    for line in text.splitlines():
        form = previous[: int(line[0], 36)] + line[1:]
        forms[form.replace(STRESS, '')].add(form)
        previous = form
    return forms


class Stresser:
    def __init__(self) -> None:
        from ruaccent import RUAccent

        self.accent = RUAccent()
        self.accent.load(omograph_model_size='turbo3.1', use_dictionary=True)
        self.dictionary = load_stress_dictionary()

    def mark(self, text: str) -> tuple[str, bool]:
        marked = self.accent.process_all(text)
        # ruaccent writes "+" before the stressed vowel
        marked = re.sub(r'\+([А-Яа-яЁё])', lambda m: m.group(1) + STRESS, marked).replace('+', '')
        uncertain = False

        def tidy(match: re.Match) -> str:
            nonlocal uncertain
            word = match.group(0)
            plain = word.replace(STRESS, '')
            syllables = sum(c in VOWELS for c in plain.lower())
            # ё already shows the stress, and one-syllable words do not need a mark
            if 'ё' in plain.lower() or syllables < 2:
                return plain
            known = self.dictionary.get(plain.lower())
            if STRESS in word and known and word.lower() not in known:
                uncertain = True
            return word

        return WORD.sub(tidy, marked), uncertain


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument('--cache', type=Path, default=ROOT / '.cache/tatoeba')
    parser.add_argument('--per-bucket', type=int, default=6000)
    parser.add_argument('--seed', type=int, default=72)
    args = parser.parse_args()

    fetch(args.cache)
    pool = load_pool(args.cache)
    audio = load_audio(args.cache)
    print(f'{len(pool)} native sentences with an English translation')

    random_ = random.Random(args.seed)
    ids = sorted(pool)
    random_.shuffle(ids)
    # recorded sentences go first so that deduplication keeps them
    ids.sort(key=lambda sid: sid not in audio)

    scorer = Scorer()
    seen: set[str] = set()
    buckets: dict[int, list[tuple[int, list[int]]]] = defaultdict(list)
    named: dict[int, int] = defaultdict(int)
    for sid in ids:
        text = pool[sid][0]
        key = dedupe_key(text)
        if key in seen:
            continue
        ranks = scorer.ranks(text)
        bucket = bucket_of(ranks)
        if not ranks or bucket is None or len(buckets[bucket]) >= args.per_bucket:
            continue
        if NAMES.search(text):
            if named[bucket] >= args.per_bucket * NAME_SHARE:
                continue
            named[bucket] += 1
        seen.add(key)
        buckets[bucket].append((sid, ranks))
        if all(len(buckets[n]) >= args.per_bucket for n in range(1, len(BUCKET_LIMITS) + 1)):
            break

    stresser = Stresser()
    OUT.mkdir(parents=True, exist_ok=True)
    for old in [*OUT.glob('level-*.json'), *OUT.glob('bucket-*.json'), OUT / 'levels.json']:
        old.unlink(missing_ok=True)
    summary = []
    for bucket in sorted(buckets):
        rows = []
        for sid, ranks in sorted(buckets[bucket]):
            text, english = pool[sid]
            stressed, uncertain = stresser.mark(text)
            flags = (1 if sid in audio else 0) | (2 if uncertain else 0)
            rows.append([sid, stressed, english, flags, ranks])
        with open(OUT / f'bucket-{bucket}.json', 'w', encoding='utf8') as file:
            json.dump(rows, file, ensure_ascii=False, separators=(',', ':'))
        summary.append({
            'bucket': bucket,
            'minRank': BUCKET_LIMITS[bucket - 2] + 1 if bucket > 1 else 1,
            'maxRank': BUCKET_LIMITS[bucket - 1],
            'sentences': len(rows),
            'audio': sum(row[3] & 1 for row in rows),
            'uncertain': sum(row[3] >> 1 & 1 for row in rows),
        })
        print(summary[-1])

    with open(OUT / 'buckets.json', 'w', encoding='utf8') as file:
        json.dump(summary, file, indent=2)


if __name__ == '__main__':
    main()
