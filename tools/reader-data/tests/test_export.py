from collections import Counter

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
)


def test_chrf_is_one_for_equal_text_and_symmetric_in_spirit():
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
