"""
Builds the sentence pool for genanki read (reader.html) from three sources:

- Tatoeba: native-speaker Russian sentences with a human English translation (~45%),
- OpenSubtitles v2018 en-ru (OPUS, https://www.opensubtitles.org): film and TV dialogue with the
  aligned English subtitles, as cards of one to three consecutive lines (~40%),
- Leipzig Corpora Collection rus-ru_web-public_2019_1M: Russian web sentences, translated to
  English with the OPUS-MT ru-en model and marked as machine-translated (~15%).

Usage (from the repository root):
    uv run --project tools/reader-data reader-data export [--scale 1.0] [--workers 2]

Downloads go to the cache directory (default .cache/reader). For each source the script filters
candidates, drops subtitle and Tatoeba pairs whose English does not match a machine translation
of the Russian (misaligned lines), ranks every word by frequency (lemmatized with pymorphy3, ranked with wordfreq; names
skipped), sorts sentences into buckets by their rarest word, adds stress marks with ruaccent
(flagging marks that contradict the ru-stress dictionary), and writes to src/reader/data/:

- manifest.json: buckets, their shard files, and counts,
- words.json.zst: [[lemma, rank], ...]; a sentence refers to words by index into this list,
- b{bucket}-{shard}.json.zst: [[id, stressed Russian, English, flags, words], ...].

`id` is stable across runs: "t" + Tatoeba id, or "s"/"w" + a hash of the Russian text, so the
reader's history survives regeneration. `flags`: 1 = Tatoeba has a native recording, 2 = a stress
mark is uncertain, 4 = the English is machine-translated. `words` has one entry per Cyrillic word
token of the stressed text (the regex WORD below, which the app mirrors), holding the word's index
or -1 for names and fragments. Output is deterministic, so unchanged shards keep their bytes and
their content-hashed URLs, and browsers keep their cached copies.
"""

from __future__ import annotations

import argparse
import bz2
import hashlib
import json
import multiprocessing
import random
import re
import shutil
import tarfile
import tempfile
import urllib.request
import zipfile
from collections import Counter, defaultdict
from collections.abc import Callable
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

# tools/reader-data/src/reader_data/export.py → the repository root
ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'src/reader/data'
STRESS_DICTIONARY = ROOT / 'src/validators/ru-stress/dictionary.txt.zst'

TATOEBA = 'https://downloads.tatoeba.org/exports/'
TATOEBA_FILES = {
    'rus_sentences_detailed.tsv': 'per_language/rus/rus_sentences_detailed.tsv.bz2',
    'eng_sentences.tsv': 'per_language/eng/eng_sentences.tsv.bz2',
    'links.csv': 'links.tar.bz2',
    'sentences_with_audio.csv': 'sentences_with_audio.tar.bz2',
    'user_languages.csv': 'user_languages.tar.bz2',
}
SUBTITLES_URL = 'https://object.pouta.csc.fi/OPUS-OpenSubtitles/v2018/moses/en-ru.txt.zip'
WEB_URL = 'https://downloads.wortschatz-leipzig.de/corpora/rus-ru_web-public_2019_1M.tar.gz'
WEB_SENTENCES = 'rus-ru_web-public_2019_1M/rus-ru_web-public_2019_1M-sentences.txt'
MT_URL = 'https://object.pouta.csc.fi/OPUS-MT-models/ru-en/opus-2020-02-26.zip'

# Upper frequency rank of the rarest word in each bucket; bucket 1 is index 0.
BUCKET_LIMITS = [500, 1000, 2000, 3500, 6000, 10000, 20000]
# Sentences per source, before --scale; each bucket gets an even share.
TARGETS = {'t': 90_000, 's': 80_000, 'w': 30_000}
SHARD_SIZE = 3000
# Candidates selected per bucket before the alignment check drops misaligned pairs.
OVERSAMPLE = 1.35
# Character n-gram F-score between a pair's English and a machine translation of its Russian;
# misaligned subtitle pairs score about 0.1-0.25, loose but correct ones 0.3 and up.
ALIGN_THRESHOLD = 0.3
# Lines per subtitle card and how often each length is cut from a run of consecutive lines.
CHUNK_WEIGHTS = {1: 0.4, 2: 0.35, 3: 0.25}
MAX_CHUNK_WORDS = 30
# Machine translations shorter than this fraction of the Russian probably dropped a clause.
MIN_LENGTH_RATIO = 0.55
# Sampling rate per card length, which brings the cards to roughly 35/40/25%, and the cap per film.
SAMPLE_PER_MILLE = {1: 120, 2: 300, 3: 600}
CARDS_PER_FILM = 20
UNKNOWN_RANK = 100_000
STRESS = '́'
VOWELS = 'аеиоуыэюяё'
# One token per Cyrillic word, stress marks and hyphenated compounds included. The app splits the
# stressed text with the same pattern to find which word was tapped.
WORD = re.compile(r'[А-Яа-яЁё́-]+')
NAMES = re.compile(r'\b(Том|Тома|Тому|Томом|Томе|Мэри|Мэрии)\b')
NAME_SHARE = 0.04
USER_AGENT = {'User-Agent': 'genanki-web reader build'}


# ---------------------------------------------------------------------------------------------
# downloads


def download(url: str, target: Path) -> Path:
    if not target.exists():
        print(f'downloading {url}', flush=True)
        target.parent.mkdir(parents=True, exist_ok=True)
        partial = target.with_suffix(target.suffix + '.part')
        request = urllib.request.Request(url, headers=USER_AGENT)
        with urllib.request.urlopen(request) as response, open(partial, 'wb') as file:
            while chunk := response.read(1 << 20):
                file.write(chunk)
        partial.rename(target)
    return target


def replace_folder(folder: Path, fill: Callable[[Path], None]) -> None:
    """Fills a fresh temporary folder, then moves it to `folder`.

    An interrupted run leaves only the temporary folder, so the next run starts it again.
    """
    partial = folder.with_name(folder.name + '.part')
    shutil.rmtree(partial, ignore_errors=True)
    partial.mkdir(parents=True)
    fill(partial)
    shutil.rmtree(folder, ignore_errors=True)
    partial.rename(folder)


def fetch_tatoeba(cache: Path) -> Path:
    folder = cache / 'tatoeba'
    folder.mkdir(parents=True, exist_ok=True)
    for name, remote in TATOEBA_FILES.items():
        target = folder / name
        if target.exists():
            continue
        archive = download(TATOEBA + remote, folder / Path(remote).name)
        partial = target.with_name(name + '.part')
        if remote.endswith('.tar.bz2'):
            with tempfile.TemporaryDirectory(dir=folder) as unpacked, tarfile.open(archive) as tar:
                tar.extractall(unpacked, filter='data')
                Path(unpacked, name).rename(partial)
        else:
            with bz2.open(archive) as source, open(partial, 'wb') as unpacked:
                shutil.copyfileobj(source, unpacked, 1 << 20)
        partial.rename(target)
    return folder


def fetch_subtitles(cache: Path) -> Path:
    folder = cache / 'opensubtitles'
    names = [f'OpenSubtitles.en-ru.{suffix}' for suffix in ('ru', 'en', 'ids')]
    if not all((folder / name).exists() for name in names):
        archive = download(SUBTITLES_URL, cache / 'opensubtitles-en-ru.zip')
        with zipfile.ZipFile(archive) as opened:
            replace_folder(folder, opened.extractall)
    return folder


def fetch_web(cache: Path) -> Path:
    folder = cache / 'leipzig'
    if not (folder / WEB_SENTENCES).exists():
        with tarfile.open(download(WEB_URL, cache / 'leipzig.tar.gz')) as tar:
            replace_folder(folder, lambda partial: tar.extractall(partial, filter='data'))
    return folder / WEB_SENTENCES


def fetch_translator(cache: Path) -> Path:
    folder = cache / 'opus-mt-ru-en'
    converted = folder / 'ct2'
    if not (converted / 'model.bin').exists():
        with zipfile.ZipFile(download(MT_URL, cache / 'opus-mt-ru-en.zip')) as archive:
            archive.extractall(folder)
        from ctranslate2.converters import OpusMTConverter

        def convert(partial: Path) -> None:
            OpusMTConverter(str(folder)).convert(str(partial), quantization='int8', force=True)

        replace_folder(converted, convert)
    return folder


# ---------------------------------------------------------------------------------------------
# cleaning and filters


def stable_id(prefix: str, text: str) -> str:
    """A short id from the normalized text, so the same sentence keeps its id across runs."""
    digest = hashlib.blake2b(dedupe_key(text).encode(), digest_size=6).digest()
    return prefix + base36(int.from_bytes(digest, 'big'))


def base36(number: int) -> str:
    digits = '0123456789abcdefghijklmnopqrstuvwxyz'
    out = ''
    while True:
        number, rest = divmod(number, 36)
        out = digits[rest] + out
        if not number:
            return out


def dedupe_key(text: str) -> str:
    # names go before lowercasing: the pattern matches their capitalized forms
    text = NAMES.sub('', text).lower().replace('ё', 'е')
    return re.sub(r'[^а-я ]', '', text).replace('вы ', 'ты ').strip()


def tidy_spaces(text: str) -> str:
    text = text.replace(' ', ' ').replace('...', '…')
    text = re.sub(r'\s+([,.!?…:;])', r'\1', text)
    return re.sub(r'\s+', ' ', text).strip()


def word_count(text: str) -> int:
    return len(WORD.findall(text))


def cyrillic_only(text: str) -> bool:
    """Russian letters and ordinary punctuation only: no Latin, digits, or markup."""
    return not re.search(r'[A-Za-z0-9<>\[\]{}#@*_/\\|♪♫~=+^%$&]', text)


def clean_subtitle(russian: str, english: str) -> tuple[str, str] | None:
    """A one-speaker subtitle line and its English, or None when the pair is unusable."""
    russian, english = tidy_spaces(russian), tidy_spaces(english)
    # a leading dash marks dialogue; a dash inside means two speakers in one line
    russian = re.sub(r'^[-–—]\s*', '', russian)
    english = re.sub(r'^[-–—]\s*', '', english)
    if re.search(r'\s[-–—]\s', russian) or re.search(r'\s[-–—]\s', english):
        return None
    if not cyrillic_only(russian) or not re.fullmatch(r"[A-Za-z0-9 ,.!?'\"’‘“”:;…()-]+", english):
        return None
    if not re.match(r'[А-ЯЁ]', russian) or not re.search(r'[.!?…]$', russian):
        return None
    if not 3 <= word_count(russian) <= 14 or russian.upper() == russian:
        return None
    ratio = len(russian) / max(1, len(english))
    if not 0.6 <= ratio <= 1.9:
        return None
    return russian, english


def clean_web(text: str) -> str | None:
    """A plain, ordinary web sentence, or None for lists, legalese, headlines, and fragments."""
    text = tidy_spaces(text)
    if not cyrillic_only(text) or '№' in text or '«' in text and '»' not in text:
        return None
    # a capital then a lowercase letter or a space: one-letter words like Я or В may start it
    if not re.match(r'[А-ЯЁ][а-яё ]', text) or not re.search(r'[а-яё»)][.!?]$', text):
        return None
    if not 5 <= word_count(text) <= 16:
        return None
    # one sentence only: a sentence end inside is usually quoted dialogue or a run-on snippet
    if re.search(r'[.!?…]\s', text):
        return None
    # long chains of capitalized words are usually names of laws, places, or organizations
    capitals = sum(
        1
        for word in WORD.findall(text)[1:]
        if word[0].isupper()
    )  # fmt: off
    if capitals > 2 or text.count('(') or text.count(';') or text.count(':') > 1:
        return None
    return text


def character_grams(text: str, n: int) -> Counter[str]:
    return Counter(text[i : i + n] for i in range(len(text) - n + 1))


def chrf(hypothesis: str, reference: str, order: int = 4) -> float:
    """Character n-gram F-score (n = 1..order), a simple, language-agnostic similarity."""
    hypothesis_text = re.sub(r'\s+', ' ', hypothesis.lower()).strip()
    reference_text = re.sub(r'\s+', ' ', reference.lower()).strip()
    precision = recall = 0.0
    used = 0
    for n in range(1, order + 1):
        hypothesis_grams = character_grams(hypothesis_text, n)
        reference_grams = character_grams(reference_text, n)
        if not hypothesis_grams or not reference_grams:
            continue
        common = sum((hypothesis_grams & reference_grams).values())
        precision += common / sum(hypothesis_grams.values())
        recall += common / sum(reference_grams.values())
        used += 1
    if not used or precision + recall == 0:
        return 0.0
    precision, recall = precision / used, recall / used
    return 2 * precision * recall / (precision + recall)


def chunk_sizes(length: int, seed: str) -> list[int]:
    """Cuts a run of consecutive lines into cards of 1-3 lines, the same way on every run."""
    rng = random.Random(seed)
    sizes = []
    while length > 0:
        size = rng.choices(list(CHUNK_WEIGHTS), weights=list(CHUNK_WEIGHTS.values()))[0]
        size = min(size, length)
        sizes.append(size)
        length -= size
    return sizes


# ---------------------------------------------------------------------------------------------
# candidates per source


def tatoeba_candidates(folder: Path) -> list[tuple]:
    """Russian sentences by native speakers, each with its first English translation."""
    native = set()
    with open(folder / 'user_languages.csv', encoding='utf8') as file:
        for line in file:
            parts = line.rstrip('\n').split('\t')
            if len(parts) >= 3 and parts[0] == 'rus' and parts[1] == '5':
                native.add(parts[2])

    russian = {}
    with open(folder / 'rus_sentences_detailed.tsv', encoding='utf8') as file:
        for line in file:
            parts = line.split('\t')
            text = tidy_spaces(parts[2])
            if parts[3] in native and 4 <= len(text.split()) <= 14:
                russian[int(parts[0])] = text

    # links.csv links every language, so only links to English sentences count
    with open(folder / 'eng_sentences.tsv', encoding='utf8') as file:
        english_ids = {int(line.split('\t', 1)[0]) for line in file}
    linked: dict[int, int] = {}
    with open(folder / 'links.csv') as file:
        for line in file:
            source, target = map(int, line.split('\t'))
            if source in russian and source not in linked and target in english_ids:
                linked[source] = target
    del english_ids

    wanted = set(linked.values())
    english = {}
    with open(folder / 'eng_sentences.tsv', encoding='utf8') as file:
        for line in file:
            parts = line.rstrip('\n').split('\t')
            if int(parts[0]) in wanted:
                english[int(parts[0])] = parts[2]
    with open(folder / 'sentences_with_audio.csv') as file:
        audio = {int(line.split('\t')[0]) for line in file}

    candidates = []
    for sid, text in russian.items():
        translation = english.get(linked.get(sid))
        if translation is not None:
            candidates.append((f't{sid}', text, translation, 1 if sid in audio else 0, [(text, translation)]))
    return candidates


def subtitle_candidates(folder: Path, keep: int) -> list[tuple]:
    """About `keep` cards of 1-3 consecutive one-speaker lines, at most CARDS_PER_FILM per film.

    Lines are consecutive when both the Russian and the English subtitle sentence numbers follow
    on directly within the same pair of files, so a card never skips a line of the scene.
    """
    per_film: Counter[str] = Counter()
    seen: set[str] = set()
    found: list[tuple] = []
    usable = 0
    run: list[tuple[str, str]] = []
    run_key = ''
    last: tuple[str, str, int, int] | None = None

    def flush() -> None:
        nonlocal run
        if not run:
            return
        film = run_key.split('\t')[1].split('/')[2]
        start = 0
        for size in chunk_sizes(len(run), run_key):
            parts = run[start : start + size]
            start += size
            russian = ' '.join(part[0] for part in parts)
            english = ' '.join(part[1] for part in parts)
            if word_count(russian) > MAX_CHUNK_WORDS:
                continue
            key = dedupe_key(russian)
            if key in seen:
                continue
            seen.add(key)
            # a hash decides which cards are sampled, so reruns pick the same ones; longer cards
            # are rarer in the source (runs of clean lines are short), so they are sampled more
            if int(hashlib.blake2b(key.encode(), digest_size=4).hexdigest(), 16) % 1000 >= SAMPLE_PER_MILLE[size]:
                continue
            if per_film[film] >= CARDS_PER_FILM:
                continue
            per_film[film] += 1
            found.append((stable_id('s', russian), russian, english, 0, parts))
        run = []

    with (
        open(folder / 'OpenSubtitles.en-ru.ru', encoding='utf8') as russian_lines,
        open(folder / 'OpenSubtitles.en-ru.en', encoding='utf8') as english_lines,
        open(folder / 'OpenSubtitles.en-ru.ids', encoding='utf8') as id_lines,
    ):
        for russian, english, ids in zip(russian_lines, english_lines, id_lines):
            parts = ids.rstrip('\n').split('\t')
            # one subtitle sentence on each side; merged or split alignments are less reliable
            if len(parts) != 4 or ' ' in parts[2] or ' ' in parts[3]:
                flush()
                last = None
                continue
            documents = f'{parts[0]}\t{parts[1]}'
            number = (int(parts[2]), int(parts[3]))
            follows = last is not None and last[0] == documents and number == (last[1] + 1, last[2] + 1)
            last = (documents, number[0], number[1])
            pair = clean_subtitle(russian, english)
            if not follows or not pair:
                flush()
            if not pair:
                continue
            usable += 1
            if not run:
                run_key = f'{documents}\t{number[0]}'
            run.append(pair)
    flush()
    lengths = Counter(len(candidate[4]) for candidate in found)
    print(f'subtitles: {usable} usable lines, {len(found)} cards from {len(per_film)} films, '
          f'lines per card {dict(sorted(lengths.items()))}', flush=True)
    random.Random(7).shuffle(found)
    return found[:keep]


def web_candidates(path: Path) -> list[tuple]:
    found = []
    seen = set()
    with open(path, encoding='utf8') as file:
        for line in file:
            _, _, text = line.rstrip('\n').partition('\t')
            cleaned = clean_web(text)
            if not cleaned or dedupe_key(cleaned) in seen:
                continue
            seen.add(dedupe_key(cleaned))
            found.append((stable_id('w', cleaned), cleaned, '', 4, [(cleaned, '')]))
    print(f'web: {len(found)} usable sentences')
    return found


# ---------------------------------------------------------------------------------------------
# words, buckets, stress, translation


class Lexicon:
    def __init__(self) -> None:
        import pymorphy3
        from wordfreq import top_n_list

        self.morph = pymorphy3.MorphAnalyzer()
        self.rank: dict[str, int] = {}
        for i, word in enumerate(top_n_list('ru', 100_000)):
            self.rank.setdefault(word.replace('ё', 'е'), i + 1)
        self.lemmas: dict[str, str] = {}

    def lemma(self, word: str) -> str:
        if word not in self.lemmas:
            self.lemmas[word] = self.morph.parse(word)[0].normal_form.replace('ё', 'е')
        return self.lemmas[word]

    def tokens(self, text: str) -> list[tuple[str, int] | None]:
        """(lemma, rank) per WORD token, or None for names and fragments."""
        out: list[tuple[str, int] | None] = []
        for match in WORD.finditer(text):
            word = match.group()
            plain = word.replace(STRESS, '').lower().replace('ё', 'е').strip('-')
            # a capital letter inside a sentence marks a name, which says nothing about difficulty;
            # cards of several subtitle lines have several sentence starts
            before = text[: match.start()].rstrip(' -–—«"„')
            sentence_start = not before or before[-1] in '.!?…'
            if not plain or (not sentence_start and word[0].isupper()):
                out.append(None)
                continue
            lemma = self.lemma(plain)
            rank = min(self.rank.get(lemma, UNKNOWN_RANK), self.rank.get(plain, UNKNOWN_RANK))
            out.append((lemma, rank))
        return out


def bucket_of(rarest: int) -> int | None:
    for bucket, limit in enumerate(BUCKET_LIMITS, start=1):
        if rarest <= limit:
            return bucket
    return None


def select(
    candidates: list[tuple],
    lexicon: Lexicon,
    per_bucket: int,
    seen: set[str],
    cap_names: bool,
) -> dict[int, list[tuple[str, str, str, int]]]:
    buckets: dict[int, list] = defaultdict(list)
    named: Counter[int] = Counter()
    for candidate in candidates:
        key = dedupe_key(candidate[1])
        if key in seen:
            continue
        ranks = [
            token[1]
            for token in lexicon.tokens(candidate[1])
            if token
        ]  # fmt: off
        bucket = bucket_of(max(ranks)) if ranks else None
        if bucket is None or len(buckets[bucket]) >= per_bucket:
            continue
        if cap_names and NAMES.search(candidate[1]):
            if named[bucket] >= per_bucket * NAME_SHARE:
                continue
            named[bucket] += 1
        seen.add(key)
        buckets[bucket].append(candidate)
    return buckets


def load_stress_dictionary() -> dict[str, str]:
    """Accepted stressed forms per unstressed spelling, joined with "|" when there are several."""
    import zstandard

    text = zstandard.ZstdDecompressor().decompress(STRESS_DICTIONARY.read_bytes()).decode()
    forms: dict[str, str] = {}
    previous = ''
    for line in text.splitlines():
        form = previous[: int(line[0], 36)] + line[1:]
        plain = form.replace(STRESS, '')
        earlier = forms.get(plain)
        forms[plain] = form if earlier is None else f'{earlier}|{form}'
        previous = form
    return forms


def tidy_stress(marked: str, dictionary: dict[str, str]) -> tuple[str, bool]:
    """Removes marks that are not needed, and flags stress the dictionary does not list.

    Running it again on its own output gives the same text, so cached output can be checked
    against a newer dictionary.
    """
    uncertain = False

    def tidy(match: re.Match) -> str:
        nonlocal uncertain
        word = match.group(0)
        plain = word.replace(STRESS, '')
        # ё already shows the stress, and one-syllable words do not need a mark
        if 'ё' in plain.lower() or sum(c in VOWELS for c in plain.lower()) < 2:
            return plain
        known = dictionary.get(plain.lower())
        if STRESS in word and known and word.lower() not in known.split('|'):
            uncertain = True
        return word

    return WORD.sub(tidy, marked), uncertain


def single_threaded_session_options():
    """ONNX Runtime options for one thread; several worker processes share the cores instead."""
    from onnxruntime import SessionOptions

    options = SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    return options


def limit_ruaccent_threads() -> None:
    """Makes ruaccent's ONNX sessions single-threaded; otherwise each starts one thread per core."""
    import ruaccent.session_helper

    # create_session looks the options class up in its module on every call
    ruaccent.session_helper.SessionOptions = single_threaded_session_options


_accent = None


def _stress_worker(texts: list[str]) -> list[str]:
    """ruaccent's stress marks for each text, written with U+0301 after the stressed vowel."""
    global _accent
    if _accent is None:
        from ruaccent import RUAccent

        limit_ruaccent_threads()
        _accent = RUAccent()
        _accent.load(omograph_model_size='turbo3.1', use_dictionary=True)
    out = []
    for text in texts:
        marked = _accent.process_all(text)
        # ruaccent writes "+" before the stressed vowel
        marked = re.sub(r'\+([А-Яа-яЁё])', lambda m: m.group(1) + STRESS, marked).replace('+', '')
        out.append(marked)
    return out


def read_cache(path: Path) -> dict[str, list]:
    cache: dict[str, list] = {}
    if not path.exists():
        return cache
    with open(path, encoding='utf8') as file:
        for line in file:
            try:
                key, *value = json.loads(line)
            except ValueError:
                continue  # a line cut off by an interrupted run
            cache[key] = value
    return cache


def stress_all(texts: list[str], workers: int, cache_path: Path) -> list[tuple[str, bool]]:
    """Stress marks for each text, and whether the dictionary disagrees with any of them.

    Finished texts are kept in a cache so reruns are quick. The cache keeps the marked text;
    the uncertainty flag is computed again on every run, from the current stress dictionary.
    """
    dictionary = load_stress_dictionary()
    cache = read_cache(cache_path)
    missing = sorted({
        text
        for text in texts
        if text not in cache
    })  # fmt: off
    chunks = [missing[i : i + 2000] for i in range(0, len(missing), 2000)]
    if chunks:
        # fresh worker processes: forked ones would share, and slowly copy, the parent's large memory
        context = multiprocessing.get_context('spawn')
        with (
            ProcessPoolExecutor(max_workers=workers, mp_context=context) as pool,
            open(cache_path, 'a', encoding='utf8') as out,
        ):
            for done, (chunk, results) in enumerate(zip(chunks, pool.map(_stress_worker, chunks)), 1):
                for text, marked in zip(chunk, results):
                    tidied, uncertain = tidy_stress(marked, dictionary)
                    cache[text] = [tidied, uncertain]
                    out.write(json.dumps([text, tidied, uncertain], ensure_ascii=False) + '\n')
                out.flush()
                print(f'stress: {min(done * 2000, len(missing))}/{len(missing)}', flush=True)
    return [tidy_stress(cache[text][0], dictionary) for text in texts]


# texts per translate_batch call; enough that every replica stays busy until the call ends
TRANSLATION_CHUNK = 4096


def translate_all(texts: list[str], cache: Path, threads: int) -> list[str]:
    """English for each text; finished translations are cached so reruns are quick."""
    cache_path = cache / 'translations.jsonl'
    done = read_cache(cache_path)
    missing = sorted({
        text
        for text in texts
        if text not in done
    })  # fmt: off
    if missing:
        import ctranslate2
        import sentencepiece

        model = fetch_translator(cache)
        # small batches on many single-threaded replicas are far faster than one replica on all cores
        translator = ctranslate2.Translator(
            str(model / 'ct2'), device='cpu', intra_threads=1, inter_threads=threads
        )
        source = sentencepiece.SentencePieceProcessor(model_file=str(model / 'source.spm'))
        target = sentencepiece.SentencePieceProcessor(model_file=str(model / 'target.spm'))
        with open(cache_path, 'a', encoding='utf8') as out:
            for start in range(0, len(missing), TRANSLATION_CHUNK):
                batch = missing[start : start + TRANSLATION_CHUNK]
                results = translator.translate_batch(
                    [source.encode(text, out_type=str) for text in batch],
                    max_batch_size=32,
                    beam_size=2,
                )
                for text, result in zip(batch, results):
                    done[text] = [target.decode(result.hypotheses[0])]
                    out.write(json.dumps([text, done[text][0]], ensure_ascii=False) + '\n')
                out.flush()
                print(f'translate: {min(start + TRANSLATION_CHUNK, len(missing))}/{len(missing)}', flush=True)
    return [done[text][0] for text in texts]


# ---------------------------------------------------------------------------------------------
# output


def write_zst(path: Path, data) -> None:
    import zstandard

    raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
    # no timestamps or dictionaries: equal input gives byte-identical files
    path.write_bytes(zstandard.ZstdCompressor(level=19, write_checksum=False).compress(raw))


def aligned(parts: list[tuple[str, str]], machine: dict[str, str]) -> bool:
    """Whether every line's English is close enough to a machine translation of its Russian."""
    return all(chrf(machine[russian], english) >= ALIGN_THRESHOLD for russian, english in parts)


def complete(russian: str, english: str) -> bool:
    """Whether a machine translation is long enough to cover the whole Russian sentence."""
    return len(english.strip()) >= MIN_LENGTH_RATIO * len(russian)


def bucket_target(source: str, scale: float) -> int:
    """Sentences each bucket keeps from one source."""
    return int(TARGETS[source] * scale / len(BUCKET_LIMITS))


def gather_candidates(cache: Path) -> dict[str, list[tuple]]:
    """Candidate cards per source, in the order selection should prefer them."""
    tatoeba = tatoeba_candidates(fetch_tatoeba(cache))
    random.Random(72).shuffle(tatoeba)
    # recorded Tatoeba sentences go first so that deduplication keeps them
    tatoeba.sort(key=lambda candidate: not candidate[3] & 1)
    print(f'tatoeba: {len(tatoeba)} native sentences with an English translation', flush=True)
    subtitles = subtitle_candidates(fetch_subtitles(cache), keep=600_000)
    web = web_candidates(fetch_web(cache))
    random.Random(9).shuffle(web)
    return {'t': tatoeba, 's': subtitles, 'w': web}


def check_translations(
    chosen: dict[str, dict[int, list]], scale: float, cache: Path, threads: int
) -> list[tuple[str, str, str, int]]:
    """The rows whose English fits, trimmed to each bucket's target.

    Every line is machine-translated. Human-translated cards whose English is far from the
    machine translation are misaligned. Web sentences take the machine translation, unless it is
    so much shorter than the Russian that the model probably dropped part of it.
    """
    checked = set()
    for buckets in chosen.values():
        for bucket in buckets.values():
            for row in bucket:
                checked.update(russian for russian, _ in row[4])
    ordered = sorted(checked)
    machine = dict(zip(ordered, translate_all(ordered, cache, threads)))

    rows = []
    for source in ('t', 's', 'w'):
        kept_per_bucket = {}
        for bucket, candidates in chosen[source].items():
            if source == 'w':
                kept = [
                    (row[0], row[1], machine[row[1]], row[3])
                    for row in candidates
                    if complete(row[1], machine[row[1]])
                ]  # fmt: off
            else:
                kept = [
                    row[:4]
                    for row in candidates
                    if aligned(row[4], machine)
                ]  # fmt: off
            rejected = len(candidates) - len(kept)
            if rejected:
                print(f'{source} bucket {bucket}: {rejected} rejected of {len(candidates)}')
            kept_per_bucket[bucket] = kept[: bucket_target(source, scale)]
            rows.extend(kept_per_bucket[bucket])
        print(source, {bucket: len(kept) for bucket, kept in sorted(kept_per_bucket.items())})
    return rows


def run(cache: Path, scale: float, workers: int, threads: int, out: Path) -> None:
    """Writes the sentence pool: selects, checks translations, marks stress, then writes shards."""
    candidates = gather_candidates(cache)
    lexicon = Lexicon()
    seen: set[str] = set()
    chosen: dict[str, dict[int, list]] = {}
    for source in ('t', 's', 'w'):
        wanted = int(bucket_target(source, scale) * OVERSAMPLE)
        chosen[source] = select(candidates[source], lexicon, wanted, seen, cap_names=source == 't')

    rows = check_translations(chosen, scale, cache, threads)
    # the candidate lists are no longer needed; freeing them keeps the stress workers in memory
    del candidates, chosen
    stressed = stress_all([row[1] for row in rows], workers, cache / 'stress.jsonl')
    write_pool(out, lexicon, rows, stressed)


def shard_row(row: tuple, index: dict[str, int]) -> list:
    """A sentence as the app reads it, with each word token's index in the word table, or -1."""
    sid, text, english, flags, tokens = row
    word_indices = [index[token[0]] if token else -1 for token in tokens]
    return [sid, text, english, flags, word_indices]


def write_pool(
    out: Path,
    lexicon: Lexicon,
    rows: list[tuple[str, str, str, int]],
    stressed: list[tuple[str, bool]],
) -> None:
    """Writes the word table, the shards and the manifest for the stress-marked rows."""
    words: dict[str, int] = {}
    marked_rows = []
    dropped = 0
    for (sid, text, english, flags), (marked, uncertain) in zip(rows, stressed):
        tokens = lexicon.tokens(marked)
        if len(tokens) != len(WORD.findall(text)) or not any(tokens) or not english.strip():
            dropped += 1
            continue
        for token in tokens:
            if token:
                words[token[0]] = min(token[1], words.get(token[0], token[1]))
        marked_rows.append((sid, marked, english, flags | (2 if uncertain else 0), tokens))

    # A lemma's rank is its best rank over every form in the pool, so a sentence's bucket is
    # decided only now, from the same ranks the app will read from the word table.
    final: dict[int, list] = defaultdict(list)
    for row in marked_rows:
        ranks = [
            words[token[0]]
            for token in row[4]
            if token
        ]  # fmt: off
        bucket = bucket_of(max(ranks))
        if bucket is None:
            dropped += 1
            continue
        final[bucket].append(row)
    print(f'dropped after stress marking: {dropped}')

    table = sorted(words.items(), key=lambda item: (item[1], item[0]))
    index = {lemma: i for i, (lemma, _) in enumerate(table)}
    out.mkdir(parents=True, exist_ok=True)
    for old in [*out.glob('*.json'), *out.glob('*.json.zst')]:
        old.unlink()
    write_zst(out / 'words.json.zst', [[lemma, rank] for lemma, rank in table])

    manifest = {'words': len(table), 'buckets': [], 'sources': Counter()}
    for bucket in sorted(final):
        # a stable order mixes the sources within every shard
        entries = sorted(final[bucket], key=lambda row: hashlib.blake2b(row[0].encode()).digest())
        shards = []
        for number, start in enumerate(range(0, len(entries), SHARD_SIZE), start=1):
            chunk = entries[start : start + SHARD_SIZE]
            name = f'b{bucket}-{number}.json.zst'
            write_zst(out / name, [shard_row(row, index) for row in chunk])
            shards.append({'file': name, 'sentences': len(chunk)})
            manifest['sources'].update(row[0][0] for row in chunk)
        manifest['buckets'].append({
            'bucket': bucket,
            'minRank': BUCKET_LIMITS[bucket - 2] + 1 if bucket > 1 else 1,
            'maxRank': BUCKET_LIMITS[bucket - 1],
            'sentences': len(entries),
            'shards': shards,
        })
        print(manifest['buckets'][-1]['bucket'], len(entries), 'sentences', len(shards), 'shards')
    manifest['sources'] = dict(sorted(manifest['sources'].items()))
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=1) + '\n')
    print('sources', manifest['sources'])


