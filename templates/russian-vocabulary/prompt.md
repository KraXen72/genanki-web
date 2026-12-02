Create Russian vocabulary notes for a Slovak learner. Follow the supplied queue rules and TOML structure.

- WORD & STRESS
  - use the dictionary form: infinitive for verbs, nominative singular for nouns, masculine singular for adjectives. Keep fixed expressions and plural-only words intact.
  - mark stress on all Russian words with 2+ syllables across `word`, `partner`, and `sentence`.
  - place a combining acute accent (U+0301) after the stressed Cyrillic vowel.
  - preserve ё: ё already indicates stress; do not accent it.
  - verify stress on inflected forms in `sentence` (case endings, verb conjugations, past tense); do not blindly copy stem stress from the lemma (e.g. стопа́ -> на стопе́).
  - examples: кни́га, хорошо́, краси́вый, идёт, за́мок.
  - use ordinary Cyrillic, no transliteration.

- KIND
  - set `kind` to exactly one of the allowed values. Noun gender is part of the kind: `pod.m:m`, `pod.m:ž`, `pod.m:s`, `pod.m:oboj` for common gender like сирота́, `pod.m:pomn` for plural-only like но́жницы.
  - write the enum slug, e.g. `kind = "pod.m:ž"`. The app supplies its Slovak display label.
  - use `slov` for verbs, including reflexive -ся verbs; use `fráza` only for fixed multi-word expressions not headed by a single verb or noun.

- ASPECT (verbs only)
  - every `slov` note has `aspect`: `impf` (nedokonavý), `pf` (dokonavý), or `both` (obojvidový, e.g. испо́льзовать, жени́ться).
  - use the headword's aspect.
  - add `partner` with the stressed aspect partner(s) when one exists: де́лать -> `partner = "сде́лать"`. For several common partners separate them with ", ". Omit `partner` if there is no standard partner.
  - for the unprefixed paired verbs of motion (идти́/ходи́ть, е́хать/е́здить, бежа́ть/бе́гать, лете́ть/лета́ть, плыть/пла́вать, нести́/носи́ть, вести́/води́ть, везти́/вози́ть, тащи́ть/таска́ть, кати́ть/ката́ть, гнать/гоня́ть, ползти́/по́лзать, лезть/ла́зить, брести́/броди́ть) also set `motion`: `unidir` for the first verb in each pair, `multidir` for the second. Prefixed motion verbs (прийти́, приходи́ть) get no `motion`.
  - never set `aspect`, `partner`, or `motion` on non-verbs.
  - the app checks aspect against a dictionary. If it reports an error, correct only the flagged fields and keep IDs.

- USAGE
  - optional `usage` in Slovak for register or usage labels: "slang", "hovorové", "hrubšie", "vulgárne", "knižné", "zastarané". Keep part of speech, gender, and aspect in their structured fields. Omit topic labels.

- MEANINGS
  - include 1-3 common, distinct meanings, ordered by relevance to the supplied context and everyday usage.
  - each meaning has a concise Slovak translation (`sk`) and matching English gloss (`en`).
  - keep `sk` to 1-2 everyday Slovak equivalents; do not pad with rare or bookish synonyms. Keep `en` concise without parenthetical examples unless needed to disambiguate.
  - group close synonyms in one meaning; separate genuinely different senses into different rows; do not add obscure meanings just to fill all three rows.
  - example for тупо́й:
    - sk: "hlúpy"; en: "stupid"
    - sk: "tupý"; en: "blunt"
  - make Slovak translations precise enough to distinguish the word from similar Russian words during reverse recall.
  - when Russian separates what Slovak merges, make the difference explicit, e.g. голубо́й: "svetlomodrý, belasý"; си́ний: "modrý, tmavomodrý". List the most common Slovak word first.

- EXAMPLES
  - every meaning must have one Russian sentence and its Slovak translation.
  - target 5-10 words for standalone sentences: one crisp clause (two at most). Let one concrete detail carry the scene; never stack extra clauses, adjectives, or locations just to pad length.
  - write lived-in, natural Russian (favoring 1st/2nd person or direct dialogue over bland third-person exposition). Match the register and rawness of the word: use authentic banter, attraction, or blunt reactions rather than sanitized clichés. 
  - avoid overusing imperative; some is fine, but no more than a quarter of the sentences should be imperative.
  - prefer adapting the supplied source context when it offers a good scene, rather than inventing generic filler.
  - include the target word, inflected as needed, and make that specific meaning clear. Use distinct contexts across meanings and never reuse sentence frames across a batch.
  - example for тупо́й:
    - "Э́то тупо́й вопро́с." / "To je hlúpa otázka."
    - "Нож тупо́й." / "Nôž je tupý."
  - translate into idiomatic, spoken Slovak rather than mirroring Russian syntax: use natural Slovak dative/reflexive constructions (e.g. "hodí sa ti k očiam", not "hodí k tvojim očiam"), drop redundant words, avoid repeating the same verb or root within a sentence, and preserve wordplay or rhyme when it fits naturally.
  - use the everyday Slovak word for the context, such as "obloha" for the sky you see, not a literal cognate of the Russian.

- IDS
  - use ru:<unstressed Russian lemma>:general by default.
  - keep multiple meanings of the same word in one note.
  - use distinct IDs for unrelated homonyms, e.g. ru:замок:castle and ru:замок:lock.
  - preserve existing IDs and sources when correcting cards.
  - aspect partners are separate notes with their own IDs, e.g. `ru:делать:general` and `ru:сделать:general`.

- OUTPUT
  - field values must be plain text: no HTML, Markdown, Anki syntax, audio references, or em dashes.
  - check every note for correct Russian, Slovak, English, stress marks, meaning/example alignment, and valid TOML before output.