# genanki web

![genanki web on desktop at 1920×1080](docs/screenshot.png)

Generate Anki decks (`.apkg`) fully in your browser, even on your phone. An LLM writes the notes as TOML, and genanki web checks them and builds the deck locally.

## usage

1. Pick a template (e.g. Russian vocabulary) and click **Copy LLM prompt**
2. Paste the prompt into your LLM conversation
3. Find vocabulary in the wild! YouTube, Netflix, ... just copy / screenshot it and send it to the LLM. It queues the words until you ask for them.
4. Write `flush`, `export`, etc. and the LLM gives you TOML text that holds the notes
5. Paste that TOML into genanki web (the paste button reads your clipboard), or load a file with **Open TOML**
6. Click **Validate**, fix any errors and look over the warnings
7. Generate the deck, download the `.apkg` and import it into Anki or AnkiDroid!

Each note has an ID, such as `ru:книга:general`. By default, importing a package only adds new notes: if you mine a word again, the note already in Anki keeps its original sentence. When the LLM corrects notes you already imported, keep their IDs and tick **Overwrite existing notes** before generating the package.

## templates

I made genanki web to learn Russian, so it bundles a simple **Question & answer** template and the **Russian vocabulary** template.
You can create your own templates by following the [docs](https://kraxen72.github.io/genanki-web/docs.html) (there's a starter ZIP), and either load them from your device with **Import template ZIP**, or open a pull request to this repo.

Templates:

- validate the TOML using JSON schemas, including RegEx.
- preserve note IDs across corrections, remove identical duplicates, and reject conflicting IDs.
- put notes into a deck based on their source, such as `Ruština::Vocabulary::<source>`, or into a fallback, e.g. `Ruština::Vocabulary::Mix`.
- can turn on built-in content checks by name. Imported templates cannot run their own code.

## Russian checks

The Russian vocabulary template checks every batch against open dictionaries (Wiktionary and OpenRussian):

- **stress:** missing, misplaced and look-alike stress marks, and marks the dictionary disagrees with
- **verbs:** aspect, aspect partners and the motion verb pairs
- **words:** the kind against the part of speech and noun gender, inflected headwords, and missing ё
- **text:** IDs, duplicate sentences, quotes, mixed alphabets, sentence length, whether a sentence uses its word (including short forms and stem changes), and English glosses
- **glosses:** register labels such as `(colloquial)` and Russian text inside a Slovak or English gloss, which would give the answer away on the reverse card
- **batch habits:** e.g. many sentences starting the same way, or too many imperatives

The card shows every finding on one line, prefixed with `[error]`, `[warning]` or `[notice]`, and **Copy** copies them all, ready to paste back to the LLM. Errors block the export; warnings make you click **Export anyway**; notices only inform. See the [pack reference](docs/packs.md) for the full list of checks.

## genanki read

[genanki read](https://kraxen72.github.io/genanki-web/reader.html) shows one Russian sentence at a time, from Tatoeba, film and TV subtitles, and the web. The back adds stress marks, transliteration, audio and the English translation.

Your **Again** / **Hard** / **Good** / **Easy** answers refine an estimate of your vocabulary size, which picks sentences you can mostly understand. You can tap a word you didn't know, swipe to answer on a phone, and undo the last answer. Progress stays in your browser. See [genanki read](docs/development.md#genanki-read) for the model and the sentence data.

## offline and install

genanki web and genanki read both work as an installable app (PWA). Click **Install app** or **Save offline** once (in genanki read, they're in the settings), and the device keeps the whole site, including the dictionaries and genanki read's sentences. The download size is shown next to the button. On iPhone, use Share → Add to Home Screen.

An installed or saved copy updates itself in the background. It reloads only when no TOML or imported template would be lost; otherwise the update waits for the next visit.

## quality of life

- everything stays on your device: your TOML and imported templates are only kept in memory until you reload the tab, and genanki read stores its progress in the browser.
- genanki web uses a pinned known-good version of the Python `genanki` library to generate Anki decks deterministically.
- genanki web verifies ZIP integrity, SQLite contents, note IDs, fields, tags and card counts before offering the download.
- Russian cards read the word and sentences aloud with Anki's text-to-speech (AnkiDroid 2.17+ with a Russian voice).
- light and dark themes, following your system by default.

## how it works

![Browser compilation, Russian validation, worker packaging, and local download](docs/architecture.png)

The browser validates the TOML and maps it onto Anki fields. Then a Web Worker runs `genanki` through Pyodide and builds the package. More in [Architecture](docs/design.md) and the [third-party notices](docs/third-party-notices.md).

Shout out to Simon Willison, because of him, I knew that Pyodide exists, has a WASM build, and can be used like this in the browser.
_I'll write a blog post about this later. Stay tuned!_

## development

Use Node 24 and pnpm 10.34.9, and run `pnpm install --frozen-lockfile` first. The VS Code workspace recommends extensions for Biome (formatting and linting), Python (desktop tools) and MDX (template docs).

| Command                                                 | Description                                                                                              |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `pnpm dev` / `pnpm start`                               | Run the app at `http://localhost:3000` with live reload                                                  |
| `pnpm build`                                            | Generate schemas, prepare runtime assets, check types, and build `dist/`                                 |
| `pnpm serve`                                            | Preview the built site                                                                                   |
| `pnpm test`                                             | Run unit and Pyodide runtime tests                                                                       |
| `pnpm typecheck`                                        | Check UI and worker types                                                                                |
| `pnpm test:e2e`                                         | Run Chromium and Firefox tests against the running dev server                                            |
| `pnpm format` / `pnpm format:check`                     | Format or check the project with Biome; generated files are excluded                                     |
| `pnpm lint`                                             | Lint the project with Biome                                                                              |
| `pnpm schemas:generate`                                 | Regenerate bundled input schemas and TypeScript contracts                                                |
| `pnpm types:generate`                                   | Regenerate TypeScript types from the schemas                                                             |
| `pnpm runtime:prepare`                                  | Download and verify the pinned Pyodide runtime into `public/runtime/`                                    |
| `pnpm ru-stress:generate [dump.jsonl.gz]`               | Rebuild the Russian stress dictionary                                                                    |
| `pnpm ru-aspect:generate [dump.jsonl.gz]`               | Rebuild the aspect dictionary, TSV, and source metadata                                                  |
| `pnpm ru-data:generate [dump.jsonl.gz]`                 | Rebuild the stress, aspect and lexicon dictionaries in one Wiktionary pass                               |
| `python -m pytest tools/anki-fixups/tests`              | Import packages with the desktop Anki library, after [Python setup](tools/anki-fixups/README.md#install) |
| `uv run --project tools/reader-data reader-data export` | Rebuild the genanki read sentence data in `src/reader/data/` (hours on a first run)                      |

The dictionary commands download the full Wiktionary dump (several GB) from kaikki.org (plus OpenRussian data). To reuse a copy you already downloaded, pass its path, e.g. `pnpm ru-data:generate path/to/raw-wiktextract-data.jsonl.gz`. The script prints which version of each source it used; put that in the commit message. The same build runs on GitHub with **Actions → Rebuild Russian dictionaries → Run workflow** (or `gh workflow run ru-data.yml`), which commits the result when the tests pass.

More in [Development](docs/development.md) (browser setup, deployment) and [Verification](docs/verification.md) (test coverage, measurements, AnkiDroid checks).

## license

genanki-web is licensed under the [GNU General Public License v3.0](LICENSE). Bundled data, icons and the Python runtime keep their own licenses; see [third-party notices](docs/third-party-notices.md).
