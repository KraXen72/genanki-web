# Development

Use Node 24, pnpm 10.34.9, and Python 3.11+ for package inspection in browser tests. VS Code includes TypeScript language support. The workspace recommends Python and Pylance for Python files.

```sh
pnpm install --frozen-lockfile
pnpm dev                         # http://localhost:3000
pnpm test                        # compiler, pack import, and real Pyodide exports
pnpm typecheck
pnpm exec playwright install chromium firefox
pnpm test:e2e                    # uses the running server on port 3000
```

For the production acceptance suite:

```sh
VITE_BASE=/genanki-web/ pnpm build
E2E_PRODUCTION=1 E2E_BASE_URL=http://127.0.0.1:4173/genanki-web/ pnpm test:e2e
```

Playwright starts the static preview server in production mode. It downloads actual APKGs and invokes `tests/inspect_package.py` to inspect their ZIP and SQLite data independently. Chromium and Firefox run the same flows. `UPDATE_SCREENSHOT=1` refreshes the README's 1920×1080 screenshot during the first Chromium export test.

## Contracts

- `schemas/manifest.schema.json` and `schemas/export.schema.json` are authoritative; `pnpm schemas:generate` regenerates their TypeScript types.
- `schemas/envelope.schema.json` owns the shared header, identity, source, and batch constraints.
- Each bundled `note.schema.json` owns subject-specific constraints and illustrative values; its identity examples can override shared example annotations.
- The schema build combines those definitions with the manifest's key/version into a portable, committed `input.schema.json`.
- The compiler, prompt reference, and TOML skeleton all consume that complete input schema.
- Imported packs supply the complete input schema directly and need no source schema or build step.
- `src/core/banned-text.ts` owns the supported text patterns; the authoring guide displays those same values. Portable JSON schemas repeat the patterns and are checked against this allowlist when loaded.
- `src/runtime/protocol.ts` owns worker requests, stages, and the verified export result shared by the worker and client.

The build regenerates contracts, prepares the runtime, type-checks the UI and worker separately, and bundles the site. Generated files must be committed; CI checks them for drift. Run `pnpm format` / `pnpm format:check` and `pnpm lint` to format and lint with Biome (`biome.jsonc`). Biome skips generated files, so regenerating them leaves no diff.

Duplicate detection ignores object-property order and preserves array order, including the order of meanings. Tests should check compiled fields, rendered layout, package contents, and user-visible transitions.

## Template authoring page

Edit the guide's prose and tables in `src/docs/template-guide.mdx`. `src/docs/TemplateDocs.tsx` supplies the page layout and navigation. `src/docs/components.tsx` provides copyable code blocks, scrollable tables, section anchors, and the starter ZIP download.

Vite compiles the repository-authored MDX with `@mdx-js/rollup`; `remark-gfm` handles Markdown tables. The plugin is restricted to `src/docs/*.mdx`. The guide reads examples from `examples/vocabulary-starter/` and supported patterns from `src/core/banned-text.ts`.

Install the recommended MDX extension in VS Code for syntax highlighting and language support.

## genanki read

`reader.html` (genanki read) shows one Russian sentence at a time. The front has no stress marks; the back adds stress marks, a Czech/Slovak-style scientific transliteration (`iuliia`, with `ch` and `jo`), audio, and the English translation. **Again**, **Hard**, **Good**, and **Easy** refine an estimate of the reader's vocabulary size instead of scheduling the sentence. On touch screens, swipe up anywhere to show the answer, left for **Good**, and right for **Again**. Tapping a word on the back opens a one-item menu that marks it as unknown (**Didn't know**, shown with a faint red background) or clears the mark. The undo button (or U / Ctrl+Z) puts the last answered sentence back, with its marks, for this visit. After each answer, AnkiDroid-style dots show above the card for two seconds: one red (Again), two yellow (Hard), three green (Good), or four blue (Easy). On phones the settings open as a bottom sheet that can be swiped down to close; its drag code is adapted from [az4521/zam](https://github.com/az4521/zam) with permission.

### Comprehension model

The model lives in `src/reader/model.ts`. Each word is known with a Rasch probability `σ(1.5 · (θ − ln rank) + δ)`, where `θ` is the log of the vocabulary size, `rank` the word's frequency rank, and `δ` the reader's personal offset for that word (log-odds, within ±6). A sentence is understood when all its words are known (the product of those probabilities). Sentences are picked at random among those predicted 75–93% understood, aiming at 85%.

After each answer, `θ` takes one Elo-style step, the exact log-likelihood gradient of that answer, scaled by a step size that starts at 1.2 and decays to 0.06, capped at a factor of two per answer. Each word's `δ` takes its own step (starting at 1, decaying to 0.2 per word):

- without marks, a word gets its share of the sentence-level gradient, `(outcome − p) · (1 − p_i) / (1 − p)`: Good credits each word by its doubt, and Again blames mostly the words most likely to be unknown;
- a marked word is observed as unknown and moves by `−p_i`; the unmarked words of that sentence count as known, fully on Good and at half weight on Again.

Again counts as 0, Good as 1, Hard as 0.5, and Easy as Good with a double step. `tests/reader-model.test.ts` checks both gradients against numerical differentiation, the edge cases, and simulated readers on synthetic and real sentences.

### Storage and history

Settings, the estimate, the daily count, and the reading history are stored in `localStorage` under `genanki-web:reader:`. `understood` holds the ids of sentences answered Good or Easy, which never come back; `later` holds Again and Hard answers with their day, which come back after three days (and within the visit after five other sentences, for Again); `words` holds each lemma's offset and answer count. A year of daily reading takes a few hundred kilobytes. A browser without a saved estimate opens the settings to choose a starting vocabulary size; scores from the old 1–7 levels are converted.

### Sentence data

Sentences come from three sources, each with its own toggle in the settings:

- [Tatoeba](https://tatoeba.org) (CC BY 2.0 FR): native-speaker sentences of 4–14 words with a human English translation, about 45% of the pool. Audio streams from `audio.tatoeba.org` when a sentence has a recording and falls back to the browser's Russian voice; recordings are never bundled.
- [OpenSubtitles](https://www.opensubtitles.org) v2018 en-ru via [OPUS](https://opus.nlpl.eu): film and TV dialogue with the aligned English subtitles, about 40%. A card is one to three consecutive lines (3–14 words each, at most 30 in all) from the same film, so lengths vary; only 1:1 alignments without speaker dashes are kept, at most 20 cards per film.
- [Leipzig Corpora Collection](https://wortschatz.uni-leipzig.de) `rus-ru_web-public_2019_1M`: ordinary web sentences of 5–16 words, about 15%, translated with the OPUS-MT ru-en model and marked as machine translation.

The export is a [uv](https://docs.astral.sh/uv/) project in `tools/reader-data`. It runs on CPU (also in WSL) and needs about 8 GB of disk for downloads; each stress worker needs about 1.7 GB of memory, and the default worker count fits the cores and free memory:

```sh
uv run --project tools/reader-data reader-data export              # full pool, a few hours
uv run --project tools/reader-data reader-data export --scale 0.01 --out /tmp/reader-data   # quick test
uv run --project tools/reader-data --extra test pytest -q tools/reader-data/tests
```

The same export runs on GitHub with **Actions → Export reader data → Run workflow** (or `gh workflow run reader-data.yml`). It keeps the finished stress marks and translations in the Actions cache, runs the tests, commits `src/reader/data` to the default branch only if they pass, and starts a deploy.

Every Tatoeba and subtitle line is translated with OPUS-MT ru-en (CTranslate2, int8) and compared with its human English by character n-gram F-score; cards with a line below 0.3 are misaligned and dropped. The export removes near-duplicates and caps Tom/Mary sentences, ranks each word by the `wordfreq` rank of its lemma (names excluded), adds stress with `ruaccent` (flagging marks that contradict the ru-stress dictionary), and sorts sentences into seven buckets by their rarest word. Stress marks and translations are cached in `.cache/reader`, so a rerun after a filter change takes minutes instead of hours. It writes, to `src/reader/data/`:

- `manifest.json`: buckets and their shard files,
- `words.json.zst`: `[lemma, rank]` per word; sentences refer to words by index,
- `b{bucket}-{shard}.json.zst`: up to 3,000 sentences each, as `[id, stressed Russian, English, flags, words]`.

Ids are stable across runs (`t` + Tatoeba id, or `s`/`w` + a hash of the text), so the reading history survives regeneration. `words` has one entry per Cyrillic word token of the stressed text, matching the `WORD` pattern in `src/reader/session.ts`, with the word's index or `-1` for names. Output is deterministic, so unchanged shards keep their bytes and their content-hashed URLs. Commit the files: the export needs an hour and 1.4 GB of downloads, which is too much for every deploy, and plain git handles the roughly 10 MB without LFS.

The app downloads the word table and, for the buckets near the reader's vocabulary, one shard at a time, loading more only when fewer than 300 fresh sentences in the target band remain. Files are kept in Cache Storage (`genanki-web:reader-data:v1`) by content-hashed URL, because GitHub Pages lets browsers reuse files for only ten minutes; a cached file is never downloaded again, and files that a new deploy no longer lists are deleted.

## Russian dictionary data

| Command                                   | Output                                                            |
| ----------------------------------------- | ----------------------------------------------------------------- |
| `pnpm ru-stress:generate [dump.jsonl.gz]` | Compressed stress forms                                           |
| `pnpm ru-aspect:generate [dump.jsonl.gz]` | Compressed aspect rows, `data/ru-aspect.tsv`, and source metadata |
| `pnpm ru-data:generate [dump.jsonl.gz]`   | Stress, aspect and lexicon data from one streamed dump pass       |

Without a local path, the commands stream the full kaikki.org gzip dump. OpenRussian supplies fallback headwords through its public `words` and `verbs` exports. Wiktionary wins per stressed headword; the generator prints disagreement counts and the first 20 conflicts. Unknown aspect values are counted in the build log and source metadata. Manual rows in `src/validators/ru-aspect/supplement.tsv` override the same stressed headword last.

The same `pnpm ru-data:generate` build runs on GitHub with **Actions → Rebuild Russian dictionaries → Run workflow** (or `gh workflow run ru-data.yml`). It runs the tests and commits the dictionaries to the default branch only if they pass, with the source versions in the commit message.

The complete verb example is a note-level schema `examples` annotation, so its optional fields form a valid combination. The schema composer carries it into `input.schema.json`; the copied prompt still lists every optional field and enum in its field reference.

## Runtime

`runtime.lock.json` pins Pyodide 314.0.7, genanki 0.13.1, every Python dependency, and SHA-256 hashes for the delivered core files and wheels. `scripts/prepare-runtime.mjs` verifies cached assets or downloads the exact missing assets at build time into the ignored `public/runtime/` directory. Vite copies them into `dist/runtime/`.

Browser exports load runtime files from the same site. After Pyodide loads its local micropip and PyYAML wheels, `micropip.install(..., deps=False)` installs the explicit wheel list. Bootstrap checks SQLite availability before loading the adapter. Runtime licenses are included in the deployed assets.

The worker is created only after successful compilation. One worker handles one job at a time, reusing its initialized Python runtime after success. Cancellation or failure destroys the worker; retry initializes a fresh one. Upstream initialization can reject an internal promise without settling the loader, so the worker forwards unhandled rejections to the client as recoverable errors.

Python receives compiled field strings and card templates. Each job creates a temporary directory and temporarily points Python's `tempfile` there because genanki leaves its intermediate SQLite database behind. The adapter verifies the package and cleans temporary files before returning the byte buffer. The worker releases PyProxy objects, and the UI revokes replaced Blob URLs.

## Privacy and appearance

TOML and imported packs stay in memory and disappear on reload. An explicit light/dark preference is stored under `genanki-web:theme`; system mode removes that key. Production builds cache dictionary assets as described in [Template packs](packs.md#validators). Conversion and theme selection remain available when browser storage is restricted.

## Deployment

`.github/workflows/pages.yml` checks generated contracts, types, unit/runtime tests, and production browser flows under the repository subpath before deploying the default branch. In repository **Settings → Pages**, select **GitHub Actions** as the build source. GitHub serves the static files; the browser processes note content.

`VITE_BASE` controls all worker, Python, runtime, and bundled asset URLs. Build metadata is evaluated by Vite once: short Git commit (with `-dirty` for modified local builds), genanki version from the runtime lock, and UTC timestamp. GitHub Actions supplies the actual build commit through `GITHUB_SHA`.

## Device acceptance

Automated checks cover package structure, identity stability, timestamps, and browser behavior. Use an AnkiDroid device to check import/reimport behavior, review-progress preservation, Russian voice playback, and theme inheritance. Anki's import settings, local edits, and note-type compatibility affect updates.

## Desktop Anki fixups

`tools/anki-fixups/` is an independent Python 3.11+ CLI. Follow its [installation and collection workflow](../tools/anki-fixups/README.md) and install `requirements-desktop.txt` to match desktop Anki before opening a collection. Select that virtual environment in VS Code for Python language support.

| Command                                                                            | Action                                                                                          |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `python -m pip wheel --no-deps tools/anki-fixups -w _artifacts/anki-fixups/wheels` | Build the CLI                                                                                   |
| `python -m anki_fixups --help`                                                     | Run the CLI                                                                                     |
| `python -m pytest tools/anki-fixups/tests`                                         | Test parser, dictionary lookup, label formatting, and migrations on disposable Anki collections |

Python and TypeScript aspect tests share `tests/fixtures/ru-aspect.json`. The Category fixtures contain all distinct values from the inspected desktop vocabulary types. Integration tests export the repository's v4 templates through `src/runtime/adapter.py`, import the APKG with the official Anki library, review a legacy card, and check identities, fields, tags, scheduling, revlog, and grouped undo after migration.

Collection reports and local configuration contain private information. Keep reports under `_artifacts/`; `tools/anki-fixups/config.toml` is ignored. WSL tests use Linux-local copies; live Windows collections require native Windows Python for compatible file locking.
