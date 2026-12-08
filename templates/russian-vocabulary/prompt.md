Create Russian vocabulary notes for a Slovak learner. Follow the supplied queue rules and the TOML structure.

- WORD & STRESS
  - use the dictionary form: infinitive for verbs, nominative singular for nouns, masculine singular for adjectives. Keep fixed expressions and plural-only words intact.
  - for abbreviations and acronyms, include the stressed full expansion in parentheses in `word`, e.g. `ДТП (доро́жно-тра́нспортное происше́ствие)`.
  - use standard dictionary orthography (e.g. `мейка́п`, not `мэйка́п`).
  - mark stress on all Russian words with 2+ syllables across `word`, `partner`, and `sentence`.
  - place a combining acute accent (U+0301) after the stressed Cyrillic vowel.
  - preserve ё: ё already indicates stress; do not accent it.
  - verify stress on all inflected forms in `sentence` (plurals, case endings, verb conjugations, past tense); do not blindly copy lemma stress or guess mobile end-stress (e.g. `стопа́` -> `на стопе́`, `шампу́р` -> `шампу́ры`).
  - examples: кни́га, хорошо́, краси́вый, идёт, за́мок.
  - use ordinary Cyrillic, no transliteration.

- KIND
  - set `kind` to exactly one of the allowed values. Noun gender is part of the kind: `pod.m:m`, `pod.m:ž`, `pod.m:s`, `pod.m:oboj` for common gender like сирота́, `pod.m:pomn` for plural-only like но́жницы.
  - write the enum slug, e.g. `kind = "pod.m:ž"`. The app supplies its Slovak display label.
  - use `slov` for verbs, including reflexive -ся verbs; use `fráza` only for fixed multi-word expressions not headed by a single verb or noun.

- ASPECT (verbs only)
  - every `slov` note has `aspect`: `impf` (nedokonavý), `pf` (dokonavý), or `both` (obojvidový, e.g. испо́льзовать, жени́ться).
  - use the headword's aspect.
  - add `partner` with the stressed aspect partner(s) only when a genuine, standard dictionary partner exists: де́лать -> `partner = "сде́лать"`. For several common partners separate them with ", ". Never invent or guess rare/non-standard partners; omit `partner` when none exists (e.g. `приюти́ть`).
  - for the unprefixed paired verbs of motion (идти́/ходи́ть, е́хать/е́здить, бежа́ть/бе́гать, лете́ть/лета́ть, плыть/пла́вать, нести́/носи́ть, вести́/води́ть, везти́/вози́ть, тащи́ть/таска́ть, кати́ть/ката́ть, гнать/гоня́ть, ползти́/по́лзать, лезть/ла́зить, брести́/броди́ть) also set `motion`: `unidir` for the first verb in each pair, `multidir` for the second. Prefixed motion verbs (прийти́, приходи́ть) get no `motion`.
  - never set `aspect`, `partner`, or `motion` on non-verbs.
  - the app checks aspect against a dictionary. If it reports an error, correct only the flagged fields and keep IDs.

- USAGE
  - optional `usage` in Slovak for register or usage labels: "slang", "hovorové", "hrubšie", "vulgárne", "knižné", "zastarané". Keep part of speech, gender, and aspect in their structured fields. Omit topic labels.

- MEANINGS
  - include 1-3 common, distinct meanings, ordered from most common everyday sense to secondary, specialized, or slang senses (promote a contextual sense to #1 only if it is also a primary everyday meaning).
  - each meaning has a concise Slovak translation (`sk`) and matching English gloss (`en`).
  - keep `sk` to 1-2 natural everyday Slovak equivalents, listing the most common spoken word first. Prefer everyday Slovak words over jargon, Russian cognates, literal calques of Russian metaphors (e.g. `тёлка`: `"teľa, jalovica"`, not just `"jalovica"`; figurative `хрома́ть`: `"viaznuť, zaostávať"`, not `"pokrivkávať"`), or internationalisms (`podstavec, stojan`, not `piedestál`).
  - Prefer not putting parenthetical qualifiers on meaning #1 (`hviezda`, `pohár`); You may use them on secondary meanings to disambiguate (`baterka (svietidlo)`). Keep `en` concise without parentheticals unless needed.
  - do not euphemize or sanitize slang, drugs, sex, or profanity in `sk` or `en` glosses; use the direct, accurate everyday term.
  - group close synonyms in one meaning; separate genuinely different senses into different rows; do not add obscure meanings just to fill all three rows.
  - make Slovak translations precise enough to distinguish the word from similar Russian words during reverse recall, especially where Russian separates what Slovak merges (e.g. голубо́й: `"svetlomodrý, belasý"`; си́ний: `"modrý, tmavomodrý"`).

- EXAMPLES
  - every meaning must have one Russian sentence and its Slovak translation, chosen per the source-handling rules in the queue instructions.
  - **Russian sentence:**
    - aim for 5-11 words in one crisp clause or two tightly linked clauses (up to ~12 for a 2-turn dialogue).
    - ground the target word in a concrete everyday situation, cause-and-effect, or natural collocation so its specific meaning is unmistakable from the sentence alone (e.g. `"Нача́льник свали́л всю вину́ на меня́, э́то подста́ва."` rather than `"Не верь ему́, э́то чи́стая подста́ва."`).
    - write authentic spoken Russian (a reaction, warning, everyday problem, or lived detail). Avoid encyclopedia/textbook descriptions (`"У́тром пасту́х выгоня́ет ста́до на луг."`), generic `"Where is my X?"` fillers, awkward passive constructions, and filler intensifiers (`о́чень`, `совсе́м`) that add nothing.
    - vary structures across a batch (questions, negations, tenses, persons; max 25% imperatives) and never reuse a sentence or frame within a batch.
  - **Slovak translation:**
    - translate the meaning and register into natural, idiomatic spoken Slovak as a native speaker would actually say it—do not mirror Russian syntax, calque Russian metaphors, or mechanically rearrange word order into stiff/bookish phrasing (e.g. avoid stiff 1st-person plural imperatives like `"prekontrolujme"` or awkward fronting like `"za barom balil"`).
    - keep natural Slovak rhythm: drop redundant subject pronouns, keep implied dative pronouns in direct address (`"Hovorím ti..."`), prefer personal phrasing (`"nič nevidím"`) over stiff impersonal forms (`"tu nič nevidno"`), and use everyday spoken vocabulary and connectors (`či`, `proste`, `"obloha"` over `"nebo"`).
    - use Slovak quotation marks (`„...“`), never Russian guillemets (`«...»`).

- IDS
  - use ru:<unstressed Russian lemma>:general by default.
  - keep multiple meanings of the same word in one note.
  - use distinct IDs for unrelated homonyms, e.g. ru:замок:castle and ru:замок:lock.
  - preserve existing IDs and sources when correcting cards.
  - aspect partners are separate notes with their own IDs, e.g. `ru:делать:general` and `ru:сделать:general`.

- OUTPUT
  - field values must be plain text: no HTML, Markdown, Anki syntax, audio references, or em dashes.
  - verify Russian grammar, Slovak naturalness, stress marks, dictionary aspect/orthography, meaning alignment, and valid TOML before output.