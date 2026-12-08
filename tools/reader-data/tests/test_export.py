from collections import Counter
from pathlib import Path

from reader_data.export import (
    ALIGN_THRESHOLD,
    CHUNK_WEIGHTS,
    aligned,
    complete,
    bucket_of,
    chrf,
    chunk_sizes,
    clean_subtitle,
    clean_web,
    dedupe_key,
    stable_id,
    tatoeba_candidates,
    limit_ruaccent_threads,
    replace_folder,
    tidy_stress,
)
from reader_data.cli import default_workers


def test_chrf_scores_equal_text_one_and_unrelated_text_below_threshold():
    assert chrf('I was at the match.', 'I was at the match.') == 1
    assert chrf('', 'anything') == 0
    close = chrf("It's no longer interesting!", "It's not fun anymore!")
    far = chrf('I was at the match.', 'Do you remember me?')
    assert close > far
    assert far < ALIGN_THRESHOLD


def test_alignment_needs_every_line_to_match():
    machine = {'Я была на матче.': 'I was at the match.', 'Привет.': 'Hello.'}
    assert aligned([('Привет.', 'Hello.')], machine)
    assert not aligned([('Привет.', 'Hello.'), ('Я была на матче.', 'Do you remember me?')], machine)


def test_chunk_sizes_cover_the_run_and_repeat_for_the_same_seed():
    for length in range(1, 40):
        sizes = chunk_sizes(length, f'film{length}')
        assert sum(sizes) == length
        assert all(1 <= size <= 3 for size in sizes)
        assert sizes == chunk_sizes(length, f'film{length}')


def test_chunk_sizes_follow_the_weights_over_many_runs():
    counts = Counter(size for seed in range(3000) for size in chunk_sizes(30, str(seed))[:-1])
    total = sum(counts.values())
    for size, weight in CHUNK_WEIGHTS.items():
        assert abs(counts[size] / total - weight) < 0.03


def test_clean_subtitle_keeps_one_speaker_lines_and_rejects_noise():
    assert clean_subtitle('- Я уже дома.', '- I am home now.') == ('Я уже дома.', 'I am home now.')
    assert clean_subtitle('Ты где? - Здесь.', 'Where are you? - Here.') is None
    assert clean_subtitle('<i>Я дома.</i>', 'I am home.') is None
    assert clean_subtitle('ДА!', 'YES!') is None
    assert clean_subtitle('Я уже дома', 'I am home now') is None  # no sentence end
    assert clean_subtitle('Да.', 'Yes.') is None  # too short
    assert clean_subtitle('Я дома, правда, честно, совсем.', 'Hi.') is None  # length ratio


def test_clean_web_rejects_lists_legalese_and_names():
    assert clean_web('Я долго думал, что сказать ему вечером.') is not None
    assert clean_web('Статья 5 закона о налогах.') is None
    assert clean_web('Совет Министров Российской Федерации утвердил план.') is None
    assert clean_web('короткая фраза без заглавной буквы.') is None
    assert clean_web('В городе сегодня было тихо и спокойно.') is not None
    assert clean_web('Каждый день, каждый день… - Я знаю!') is None
    assert clean_web('Он пришёл домой. Потом он долго спал.') is None
    assert clean_web('ВНИМАНИЕ всем жителям нашего дома сегодня.') is None


def test_ids_are_stable_and_ignore_case_and_yo():
    assert stable_id('s', 'Всё хорошо.') == stable_id('s', 'все хорошо')
    assert stable_id('s', 'Привет.') != stable_id('w', 'Привет.')
    assert dedupe_key('Вы где, Том?') == dedupe_key('ты где?')


def test_buckets_follow_the_rarest_rank():
    assert bucket_of(1) == 1
    assert bucket_of(500) == 1
    assert bucket_of(501) == 2
    assert bucket_of(20_000) == 7
    assert bucket_of(20_001) is None


def test_complete_rejects_translations_that_drop_a_clause():
    assert complete('Каждый день, каждый день, я знаю!', 'Every day, every day, I know!')
    assert not complete('Посмотреть рейтинг темы А какая у вас машина?', "What's your car?")


def test_capitals_after_a_sentence_end_are_words_not_names():
    from reader_data.export import Lexicon

    lexicon = Lexicon()
    tokens = lexicon.tokens('Ты где? Я тут, Маша. - Да!')
    # the lone dash is a token without a word
    assert [token is None for token in tokens] == [False, False, False, False, True, True, False]


def test_tatoeba_uses_the_first_english_link_after_links_to_other_languages(tmp_path: Path):
    files = {
        'user_languages.csv': 'rus\t5\tanna\n',
        'rus_sentences_detailed.tsv': '10\trus\tЯ была вчера на матче.\tanna\t2020-01-01\t2020-01-01\n',
        # sentence 5 is French, so the English translation is the second link
        'links.csv': '10\t5\n10\t20\n',
        'eng_sentences.tsv': '20\teng\tI was at the match yesterday.\n',
        'sentences_with_audio.csv': '',
    }
    for name, text in files.items():
        (tmp_path / name).write_text(text, encoding='utf8')

    candidates = tatoeba_candidates(tmp_path)

    assert [(row[0], row[2]) for row in candidates] == [('t10', 'I was at the match yesterday.')]


def test_tidy_stress_drops_needless_marks_and_flags_unlisted_stress():
    dictionary = {'замок': 'за́мок|замо́к', 'мама': 'ма́ма'}

    assert tidy_stress('Ма́ма в за́мке.', dictionary) == ('Ма́ма в за́мке.', False)
    assert tidy_stress('мама́', dictionary) == ('мама́', True)
    assert tidy_stress('замо́к', dictionary) == ('замо́к', False)
    # ё and one-syllable words lose their marks
    assert tidy_stress('ещё́ до́м', dictionary) == ('ещё дом', False)


def test_tidy_stress_gives_the_same_text_when_run_again():
    marked, _ = tidy_stress('ещё́ до́м ма́ма', {})
    assert tidy_stress(marked, {})[0] == marked


def test_default_workers_follow_cores_and_free_memory():
    gib = 2**30
    assert default_workers(8, 12 * gib) == 4
    assert default_workers(2, 64 * gib) == 2
    assert default_workers(8, 1 * gib) == 1
    assert default_workers(8, None) == 2


def test_ruaccent_sessions_use_one_thread(monkeypatch):
    import ruaccent.session_helper as session_helper

    created = []
    monkeypatch.setattr(session_helper, 'SessionOptions', session_helper.SessionOptions)
    def record_session(path, sess_options, providers):
        created.append(sess_options)

    monkeypatch.setattr(session_helper, 'InferenceSession', record_session)

    limit_ruaccent_threads()
    session_helper.create_session('model.onnx')

    assert created[0].intra_op_num_threads == 1
    assert created[0].inter_op_num_threads == 1


def test_replace_folder_keeps_the_old_folder_until_filling_finishes(tmp_path: Path):
    folder = tmp_path / 'leipzig'
    folder.mkdir()
    (folder / 'old.txt').write_text('old')

    def interrupted(partial: Path) -> None:
        (partial / 'half.txt').write_text('half')
        raise KeyboardInterrupt

    try:
        replace_folder(folder, interrupted)
    except KeyboardInterrupt:
        pass
    assert [path.name for path in folder.iterdir()] == ['old.txt']

    replace_folder(folder, lambda partial: (partial / 'new.txt').write_text('new'))
    assert [path.name for path in folder.iterdir()] == ['new.txt']
    assert not folder.with_name('leipzig.part').exists()
