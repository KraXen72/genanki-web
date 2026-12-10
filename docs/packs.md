# Template packs

For a worked authoring guide and an importable starter ZIP, open **Template docs** in the application footer. The guide and ZIP share their source files in `examples/vocabulary-starter/`.

A pack contains `template.toml`, the manifest's JSON input schema, prompt Markdown, card HTML, and CSS. Bundled and ZIP-imported packs use the same loader.

Start with `templates/basic/` or the downloadable starter. Choose a unique stable key and model ID, then define your fields, mappings, instructions, cards, and destination. The [manifest schema](../schemas/manifest.schema.json) defines the available settings.

A ZIP can contain the pack files directly or inside one directory. Every member must stay inside that root. Imported packs remain available until the tab reloads.

## Input schemas

Use JSON Schema draft-07 with these supported keywords:

- Metadata: `$schema`, `title`, `description`, `examples`.
- Structure: `type`, `properties`, `required`, `additionalProperties`, `items`.
- Constraints: `const`, `enum`, `minLength`, `maxLength`, `minItems`, `maxItems`, `minimum`, `maximum`, `dependencies`.
- `pattern` supports only the two expressions in `src/core/banned-text.ts`: sources without `::` or control characters, and plain text without em dashes, HTML, Anki expressions, or audio references.

Supported types are object, array, string, integer, number, and boolean. Each object requires `additionalProperties: false`. Arrays require `maxItems ≤ 2000`, and strings require `maxLength ≤ 4000`.

The schema must require the exact batch header and an array of notes with explicit IDs. The shared envelope checks identity and source constraints for every pack. Use `dependencies` to require related optional fields together, such as sentence/translation.

The loader rejects references, remote schemas, compositions, recursive schemas, custom formats, and arbitrary regexes.

Put illustrative values in schema `examples`. The loader checks that the schema-generated example validates; add examples when a generic placeholder cannot satisfy a constraint.

A copied prompt starts with `prompts/queue.md`, followed by pack instructions, a field reference, and schema-generated TOML. Every pack shares the queue protocol.

For bundled packs, edit `note.schema.json` and run `pnpm schemas:generate` to build the complete input schema from the shared envelope and manifest. Imported ZIPs supply the generated `input.schema.json`.

## Validators

A pack can opt into bundled content checks. Packs that declare none skip this step entirely. Each entry names a validator and the Anki fields it reads. Fields with `format = "list"` cannot be used.

```toml
[[validators]]
name = "ru-stress"
fields = ["Word", "Sentence1"]
```

The validator reads each field's raw input value, before HTML escaping and labels. Validators read the values of their declared fields together for each note. Some rules also compare notes across the batch.

Each finding has one of three severities:

| Severity | Effect                                                                                  |
| -------- | --------------------------------------------------------------------------------------- |
| Error    | Blocks export. The error panel lets you copy the errors for correction in the LLM chat. |
| Review   | Requires **Export anyway** before packaging.                                            |
| Notice   | Informs only, such as which words could not be checked. Export proceeds immediately.    |

The validation output card lists every finding on its own line, prefixed with `[error]` (dark red), `[warning]` (dark yellow, for review findings) or `[notice]` (normal text color). **Copy** copies the lines with their prefixes. Errors stop validation, so the card shows either errors, or warnings and notices.

Before validation, the compiler normalizes every input string except `id` and `source`: Unicode NFC; zero-width spaces, word joiners, byte-order marks and soft hyphens removed; no repeated or outer spaces.

### Bundled validators

| Validator    | Reads                                         | Data            | Checks                                                                                                                                                                                                                                                                                                     |
| ------------ | --------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ru-stress`  | Russian words and sentences                   | stress          | Stress marks: missing, doubled, misplaced, on one-syllable words, look-alike characters, marks that differ from the dictionary, and unknown words                                                                                                                                                          |
| `ru-aspect`  | `Word`, `Kind`, `Aspect`, `Partner`, `Motion` | aspect          | Verb aspect, aspect partners, and motion verb directions                                                                                                                                                                                                                                                   |
| `ru-lexicon` | `Word`, `Kind`, sentences                     | lexicon, stress | Kind against part of speech and noun gender, inflected headwords, and missing ё                                                                                                                                                                                                                            |
| `ru-text`    | Meanings, glosses, sentences, translations    | none            | ID format and match with the word, repeated meanings and sentences, straight and mismatched quotes, mixed scripts, stress marks outside Russian, sentence length and translation length, a sentence without its word, Slovak false friends, one-word phrases, punctuation in Word, and English gloss style |
| `ru-style`   | Sentences, second meaning                     | lexicon         | Batch habits: repeated sentence openings, too many imperatives, too many multi-meaning notes                                                                                                                                                                                                               |
| `ru-gloss`   | Slovak meanings, English glosses              | none            | Register or word-kind labels such as `(idiom, colloquial)` or `hovor.` on meaning 1, where they belong in `usage` and `kind`. Russian text in a Slovak meaning, which shows on the front of the Slovak → Russian card; in an English gloss it is a notice. |

The Russian pack enables all six; see `templates/russian-vocabulary/template.toml` for the fields each one reads.

`ru-stress` compares stress-marked words with a dictionary of stressed word forms. A spelling with several valid stresses, such as `за́мок` and `замо́к`, accepts all of them. Words with ё need no mark. A word of two or more syllables without a mark is an error; a mark the dictionary disagrees with needs review. Words missing from the dictionary produce a notice. A mark on a one-syllable word needs review, except in set phrases where the stress moves onto it, such as `не́ было` and `за́ город`; the word after it then needs no mark. Include `Partner` in its fields to check the partner's stress too.

`ru-aspect` blocks dictionary aspect conflicts, missing verb aspects, verb-only fields on other kinds, a partner that is the word itself, and invalid directions for the 14 unprefixed motion pairs. It resolves homographs by stress and checks verb-headed phrases through their first verb. Either aspect of a biaspectual verb is accepted with a notice.

For partners, `ru-aspect` asks for review when the partner differs from the dictionary's partners, when the dictionary lists no partner for the word, when the partner has the same aspect as the word, or when two notes in the batch disagree about being partners. A partner that the dictionary marks as rare, or a missing partner the dictionary knows, produces a notice.

`ru-lexicon` and `ru-style` use a Wiktionary lexicon of parts of speech, noun genders, imperative forms and ё spellings. For example, `kind = "pod.m:m"` on `кни́га` needs review because Wiktionary lists it as feminine.

### Dictionary data and caching

In production, the service worker stores the compressed dictionaries with the rest of the site, so validation also works offline. Development builds fetch them directly. Packs without Russian validators download no dictionary data.

`pnpm ru-data:generate` rebuilds all three dictionaries in one Wiktionary pass; `pnpm ru-aspect:generate` and `pnpm ru-stress:generate` rebuild one. Pass an existing gzip dump path to reuse a download. `data/ru-aspect.tsv` is the uncompressed aspect dictionary for the separate Anki fixup scripts. Source dates and extraction counts are recorded in `data/ru-aspect.sources.json`.

Each dictionary has a supplement file for manual corrections, applied after the sources. Rebuild after editing one:

| File                                       | Corrects                                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------------------- |
| `src/validators/ru-stress/supplement.txt`  | Missing words and valid stress variants                                                 |
| `src/validators/ru-aspect/supplement.tsv`  | Aspects and partners of whole headwords                                                 |
| `src/validators/ru-lexicon/supplement.tsv` | Parts of speech and genders that Wiktionary lists differently from the vocabulary kinds |

### Adding a validator

1. Create a module in `src/validators/<name>/` that exports a `Validator` (`src/validators/types.ts`). It lists the assets it needs and a synchronous `check` that adds findings to the `Report`.
2. Register it by name in the `validators` record in `src/validators/index.ts`.
3. Add its name to the validator `enum` in `schemas/manifest.schema.json`, then run `pnpm schemas:generate`.
4. If it needs new data, add the asset type to `Assets` in `types.ts` and its loader to `assetLoaders` in `index.ts`. Loaders download through `fetchDictionaryAsset` and keep the loaded result for the session; `src/validators/ru-lexicon/lexicon.ts` is an example.

## Field mappings

Each ordered `[[fields]]` definition has `name`, `path`, and `format`:

| Format  | Behavior                                                                                                                          |
| ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `text`  | Read an object/array path, HTML-escape a scalar, and use an empty string for a missing optional value.                            |
| `lines` | Apply text mapping and convert newlines to `<br>`.                                                                                |
| `list`  | Read an array and its `item_path`, creating escaped grid items with the field name as their CSS class and a one-based `grid-row`. |
| `label` | Map a string enum through `[fields.labels]`, then HTML-escape the display label. Missing optional values leave the field empty.   |

Paths such as `meanings.0.sentence` support own object properties and array indices. The schema enforces required content. Card HTML passes unchanged to Anki as `qfmt`/`afmt`; the application keeps card templates and styles outside its DOM. A card front must reference populated fields. An export whose generated card count differs from the manifest is rejected.

A `label` mapping requires a `labels` table with exactly one entry per value in the input property's string enum, up to 64 values. The pack author defines this table in `template.toml`. The LLM writes enum slugs, and the compiler expands them into display labels. Other formats reject a `labels` table.

```toml
[[fields]]
name = "Kind"
path = "kind"
format = "label"
[fields.labels]
slov = "sloveso"
"pod.m:ž" = "podst. meno, ženský rod"
```

## Tags

Each `[[tags]]` maps a raw input string into `<prefix>::<value>`:

```toml
[[tags]]
prefix = "genanki"
path = "kind"
```

For `kind = "pod.m:ž"`, the stored tag is `genanki::pod.m:ž`. Missing optional values produce no tag. Prefixes and values must contain no whitespace; values must be nonempty strings. Anki reimports can replace existing tags, including tags added by hand. Review tags after updating notes.

## Identity and destination

The pack key and explicit note ID determine `genanki.guid_for(pack_key, note_id)`. Keep those values stable across corrections, source changes, and deck changes.

The compiler removes repeated notes with identical IDs, sources, and content. Conflicting source or content under the same ID blocks the batch. Identical content with different IDs produces a warning that does not block export.

`destination.policy` is either `fixed` or `shared-source`. The latter appends the common nonempty source when all accepted notes share one; otherwise it appends `Mix`. Paths are trimmed and normalized to NFC. Each export contains one model and one deck.

Deck IDs use the first 52 bits of SHA-256 over `anki-deck:v1:<normalized full path>`. Zero is remapped to one, giving a positive JavaScript-safe ID.

Keep model IDs stable for CSS/layout changes. Changing field or card names, order, or count requires a migration decision; a new model must receive a distinct ID. The app rejects an imported pack that reuses an already loaded pack key or model ID.

Input contract changes require a new `input_version`. TOML must use that exact `template_version`; other versions receive a version error.

## Bounds

| Resource              | Limit                                        |
| --------------------- | -------------------------------------------- |
| TOML                  | 4 MiB UTF-8, 2,000 notes                     |
| Pack ZIP              | 2 MiB compressed                             |
| Expanded pack         | 8 MiB, 64 members, 512 KiB per file          |
| Input schema          | 64 KiB, 512 nodes, 12 levels, 64 enum values |
| Schema arrays/strings | 2,000 items / 4,000 characters               |
| Compiled Anki field   | 32 KiB UTF-8                                 |

These limits bound input and output sizes. See [Verification](verification.md) for recorded measurements and AnkiDroid device checks.
