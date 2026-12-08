# Third-party notices

## Interface assets

The background uses **Topography** from [Hero Patterns](https://heropatterns.com/) by Steve Schoger, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The original SVG was recolored gray; CSS changes its scale, opacity, and visible area. The original pattern is distributed at https://heropatterns.com/js/app.js.

Icons are from [Lucide](https://lucide.dev/), distributed by `@iconify-json/lucide` under ISC. Iconify embeds their SVG data in the built CSS. The [upstream license](https://github.com/lucide-icons/lucide/blob/main/LICENSE) includes the Lucide and Feather copyright notices.

## Russian dictionary data

`src/validators/ru-stress/dictionary.txt.zst`, `src/validators/ru-aspect/aspects.tsv.zst`, `src/validators/ru-lexicon/lexicon.txt.zst`, and `data/ru-aspect.tsv` are adapted from two sources, both licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/):

- [English Wiktionary](https://en.wiktionary.org/), as extracted by [wiktextract](https://github.com/tatuylonen/wiktextract) and published on [kaikki.org](https://kaikki.org/dictionary/rawdata.html). Wiktionary text is also available under the GFDL.
- The [OpenRussian dictionary data](https://en.openrussian.org/dictionary-data), exported from its [public TogetherDB database](https://app.togetherdb.com/db/fwoedz5fvtwvq03v/openrussian_public/words).

`scripts/build-ru-aspect.mjs --stress --lexicon` keeps stressed word forms, extracts verb aspects and partners (keeping Wiktionary's facts per stressed headword and adding OpenRussian headwords), and collects parts of speech, genders and ё spellings for the lexicon. It applies manual supplements and compresses the results.

The derived dictionaries and supplements are distributed under CC BY-SA 4.0. Source dates and counts are recorded in `data/ru-aspect.sources.json` and `data/ru-lexicon.sources.json`.

## genanki read sentence data

`src/reader/data/` is built by `tools/reader-data` from:

- Sentences and English translations from [Tatoeba](https://tatoeba.org), under [CC BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/). Recordings play from Tatoeba's servers and keep their own licenses.
- Film and TV subtitle lines from [OpenSubtitles.org](https://www.opensubtitles.org), as aligned in the [OPUS](https://opus.nlpl.eu) OpenSubtitles v2018 corpus (P. Lison and J. Tiedemann, 2016, *OpenSubtitles2016: Extracting Large Parallel Corpora from Movie and TV Subtitles*).
- Web sentences from the [Leipzig Corpora Collection](https://wortschatz.uni-leipzig.de), corpus `rus-ru_web-public_2019_1M`.
- Word frequency ranks from [wordfreq](https://github.com/rspeer/wordfreq), whose data is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
- Stress marks from [ruaccent](https://github.com/Den4ikAI/ruaccent), MIT license.
- Machine translations from the [OPUS-MT](https://github.com/Helsinki-NLP/Opus-MT) ru-en model, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Interface code

`src/reader/sheetDrag.ts` is adapted from [az4521/zam](https://github.com/az4521/zam) (GPL-3.0), used with the author's permission.

## Runtime

Python runtime notices and license texts are shipped with `runtime/`; see [runtime-notices.md](runtime-notices.md).
