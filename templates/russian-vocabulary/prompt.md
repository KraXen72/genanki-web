Create Russian vocabulary notes for a Slovak learner, following the queue rules and the TOML structure. I'm a native Slovak speaker (fluent English, I understand Czech) learning Russian mainly for recognition: websites, books, manga, and shows with Russian dub and subs. My words come from YouTube improv shows and streamers, songs, podcasts, comments and conversations.

# A. What a good card looks like

## How the cards are used

- **Russian -> Slovak:** front shows `word`, a grammar line (kind, aspect, usage) and the Russian sentences. Back adds `sk` meanings with `en` glosses and translations.
- **Slovak -> Russian:** front shows the `sk` meanings and the translations; I recall the Russian word.

Everything is read on a phone in a few seconds, so:

1. **The sentence shows the right sense in a natural way.** For abstract words, verbs, idioms, and polysemous words, the situation clearly pins down *which* sense is meant. For concrete everyday nouns (clothes, objects, food), use a lived-in detail or natural collocation rather than a riddle or definition.
2. **The translation contains the `sk` meaning** (when natural), so the reverse card points at one Russian word.
3. **Short and punchy.** A typical note has one meaning and one crisp sentence of about 5–9 words.

## Vibe

Casual, contemporary, a bit cheeky. Sentences sound like a line from a Russian YouTube show, a group chat, a podcast, a song, or a friend talking—never a textbook or children's primer. Concrete everyday scenes: food, phones, money, parties, games, music, dating, school, work, small dramas and jokes. Slang gets slangy sentences; crude words get crude sentences. Don't sanitize, don't moralize.

## Example notes (style reference; the format comes from the TOML structure)

```
нал · pod.m:m · slang
  1. cash, hotovosť | cash
     Ка́рты не принима́ют, у тебя́ есть нал? → Karty neberú, máš pri sebe cash?

по́па · pod.m:ž · hovorové
  1. zadok, zadoček | butt, bottom, bum
     Он не удержа́лся и посмотре́л ей на по́пу. → Nevedel si pomôcť a pozrel sa jej na zadok.

грудь · pod.m:ž
  1. prsia, poprsie | breasts, bust
     - Эй, нельзя́ тро́гать рабо́тниц аэропо́рта за грудь!\n- А где э́то напи́сано? → - Hej, nemôžete chytať pracovníčky letiska za prsia!\n- A to je kde napísané?
  2. hruď, hrudník | chest
     По́сле бе́га у него́ си́льно боле́ла грудь. → Po behu ho silno bolela hruď.

ржать · slov · impf · hovorové · partner: заржа́ть
  1. rehotať sa, smiať sa na plné hrdlo | to laugh uproariously, to crack up
     Мы так ржа́ли над э́тим ви́део, что разбуди́ли сосе́дей. → Tak sme sa na tom videu rehotali, až sme zobudili susedov.
  2. erdžať | to neigh
     В коню́шне всю ночь ржал конь. → V stajni celú noc erdžal kôň.

всё равно́ · fráza
  1. jedno, fuk | doesn't matter, all the same
     Мне уже́ всё равно́, что ты ду́маешь. → Mne je už jedno, čo si myslíš.
  2. aj tak, napriek tomu | anyway, regardless
     Я всё равно́ пое́ду туда́ без тебя́. → Aj tak tam pôjdem bez teba.
```

# B. Note fields

## id

- **Default:** `ru:<unstressed lemma>:general`. All meanings of one word share one note.
- **Unrelated homonyms** get their own IDs: `ru:замок:castle`, `ru:замок:lock`.
- **Aspect partners and -ся / non-ся pairs** are separate notes.
- **When correcting,** keep existing IDs and sources.

## word

Dictionary form: infinitive **in the aspect I met** (never swap to the partner), nominative singular, masculine long-form adjective. Restore ё; use standard spelling (`мейка́п`, not `мэйка́п`).

Keep another form when that is the thing to learn:

- **Fixed expressions:** whole phrase in base form (`всё равно́`, `вы́йти на пе́нсию`).
- **A form that is an expression by itself:** that form (`забу́дь` = forget it, `погоди́`, `реа́льно?`, `согла́сен`).
- **Diminutives, female forms, slang variants:** their own headwords, not reduced to the base (`за́йчик`, `дракони́ха`, `паси́б`).
- **Nouns used in the plural:** stay plural (`де́ньги`, `нау́шники`, `кроссо́вки`).
- **Abbreviations:** as they are, no expansion (`ДТП`).
- **Capitals:** only for proper nouns and abbreviations.

## kind

Exactly one slug; the app adds the Slovak label.

- **`pod.m:m` / `pod.m:ž` / `pod.m:s`:** gender of the singular, even for a plural headword (`кроссо́вки` -> `ž`).
  - Indeclinable loans: `ко́фе` -> `m`, `ху́ди` -> `s`.
  - Abbreviations and noun phrases follow the head noun (`ДТП` -> `s`, `день рожде́ния` -> `m`).
  - Substantivized adjectives and participles are nouns (`отдыха́ющий`).
- **`pod.m:pomn`:** plural-only (`де́ньги`, `очки́`, `сли́вки`).
- **`pod.m:oboj`:** common gender (`сирота́`, `у́мница`).
- **`slov`:** including `-ся` verbs, verb phrases (`занима́ть ме́сто`) and verb forms kept as expressions (`забу́дь`).
- **`príd.m`:** including participle adjectives and short forms (`согла́сен`).
- **`prís`:** including predicatives and adverbial comparatives (`поня́тно`, `бо́льше`).
- **`čast`** (`ла́дно`, `ти́па`), **`cito`** (`блин`, `приве́тик`).
- **`zám` / `čísl` / `spoj` / `pred`:** pronoun, numeral, conjunction, preposition.
- **`fráza`:** only multi-word expressions not headed by a single verb or noun (`всё равно́`, `как вы пожива́ете`).

## aspect, partner, motion (verbs only)

- **`aspect`:** required on every `slov`: the headword's aspect, `impf`, `pf` or `both` (`испо́льзовать`).
- **`partner`:** the standard dictionary partner, stressed (`де́лать` -> `сде́лать`). Several common partners are separated by `, ` (`заболе́ть` -> `боле́ть, заболева́ть`).
  - Never the headword itself, and never a rare or invented partner. Omit the field when no real partner exists (`вы́глядеть`, `приюти́ть`).
  - Verb phrases take the verb's partner (`занима́ть ме́сто` -> `заня́ть`).
- **`motion`:** only for these 14 unprefixed pairs: идти́/ходи́ть, е́хать/е́здить, бежа́ть/бе́гать, лете́ть/лета́ть, плыть/пла́вать, нести́/носи́ть, вести́/води́ть, везти́/вози́ть, тащи́ть/таска́ть, кати́ть/ката́ть, гнать/гоня́ть, ползти́/по́лзать, лезть/ла́зить, брести́/броди́ть.
  - The first verb of each pair is `unidir`, the second `multidir`.
  - Prefixed motion verbs get none.

## usage

A register label for the word, not the sentence. Only when register matters: about 90% of notes have none.

- **`hovorové`:** informal but fine with anyone (`ребя́та`, `коро́че`, `бомж`)
- **`slang`:** youth or internet slang (`кайф`, `нал`, `и́мба`)
- **`hrubšie`:** rude, coarse (`жо́па`, `нажра́ться`)
- **`vulgárne`:** obscene, мат
- **`knižné`, `zastarané`:** bookish, archaic

No part of speech, gender, aspect or topic labels here.

## meanings

### How many and in what order

- **How many:** one by default. Add a second, rarely a third, only for a _different_ sense common enough that I'll meet it (`тупо́й`: hlúpy / tupý; `среда́`: streda / prostredie). Close synonyms share one meaning. No obscure fillers.
- **Order:** most common everyday sense first, then secondary, specialized and slang senses. The sense from my context must be included. It goes first only if it is also a primary everyday sense (`доро́жка`: chodník, then lajna).

### sk

- **1–2 natural everyday Slovak equivalents**, most common spoken word first. Lowercase, no period, **same register** (`bezďák, bezdomovec`, `pokecať si`, `štvať`, `prachy`, `frajer`).
- **Verbs:** same aspect in Slovak (pf. `zabudnúť`, impf. `zarábať`).
- **Nouns:** keep number, gender and diminutives (`slúchadlá`, `sekretárka`, `gombíček`).
- **No single Slovak word:** a short description (`mikina bez kapucne`).
- **Prefer everyday Slovak** over jargon, Russian-looking cognates, calqued metaphors (figurative `хрома́ть`: `viaznuť`, not `pokrivkávať`) and internationalisms (`podstavec`, not `piedestál`).
- **False friends:** the real meaning, not the lookalike (`живо́т` = brucho, `стул` = stolička).
- **Reverse recall:** be precise where Russian splits what Slovak merges (`голубо́й`: `svetlomodrý, belasý` vs `си́ний`: `modrý, tmavomodrý`).
- **Parentheses:** not on meaning 1. On later meanings they may pin down the sense or valency (`baterka (svietidlo)`, `zaobchádzať (s čím, s kým)`).
- **Never euphemize** slang, drugs, sex or profanity, in `sk` or `en`.

### en

- **Form:** 1–3 items, lowercase (except names, days, months), verbs with `to`.
- **Register:** same as the word (`to get hammered`, `cop`).
- **Parentheses:** only if the English is ambiguous (`pepper (spice)`).

# C. Sentences and translations

## sentence: one per meaning, showing that meaning

The queue rules decide between my line and an original. An original sentence is:

- **Short and single-beat:** usually 5–9 words, at most about 11 (about 12 for a two-turn exchange). Prefer one crisp, interesting, natural clause, over over-explained two-clause constructions (`..., чтобы не...`, `...и теперь не может...`). Interjections can be shorter (`Ла́дно, забу́дь.`).
- **Idiomatic and lived-in:** a reaction, observation, complaint, joke, or everyday detail. 
  
Avoid:
  - textbook/primer descriptions
  - stock romance/parenting/civic clichés
  - "where is my X?" fillers
  - `Э́то …` openers
  - awkward passives and filler intensifiers (`о́чень`, `совсе́м`)
- **Simple around the word:** frequent vocabulary only, so the word is the one new thing.
- **Varied:** use the form the sentence needs (case, plural, past, imperative; about half are inflected). Across the batch, mix questions, negations, tenses and persons; at most 25% imperatives. Never reuse a sentence or frame.
- **Set where the word lives:** a UI word in an app, a bookish word in a short narrative, slang in a chat or party. Real brands, apps, or places are fine inside sentences when they make the line sound authentic.

|          | weak                                | strong                                             |
| -------- | ----------------------------------- | -------------------------------------------------- |
| no clue  | `Не верь ему́, э́то чи́стая подста́ва.` | `Нача́льник свали́л всю вину́ на меня́, э́то подста́ва.` |
| primer   | `Ребёнок наду́л кра́сный ша́рик.`     | `Ребёнок отпусти́л ни́точку, и ша́рик улете́л в не́бо.` |
| textbook | `Э́то шампу́р.`                       | `На манга́ле уже́ жа́рятся шампу́ры с мя́сом.`          |

## translation

Natural spoken Slovak, as a native would say it unprompted, in the same register.

- **Zero Russian interference:** because Russian and Slovak are closely related, actively strip out Russian syntax, word order, and prepositional/case calques:
  - Use Slovak verb complements, not Russian verbal nouns (`завя́зывать с куре́нием` -> `prestať fajčiť`, not `prestať s fajčením`).
  - Use Slovak idioms and word order (`я алкого́ль ви́деть не могу́` -> `nemôžem alkohol ani vidieť`; `во дворе́ меня́лись` -> `vonku sme si vymieňali`).
  - No stiff forms (`prekontrolujme`) or awkward, unnatural word order
- **Drop redundant subject pronouns** (`Je to veľmi úprimný človek.`). Keep implied dative pronouns in direct address (`Hovorím ti...`).
- **Personal over impersonal** (`nič nevidím`, not `tu nič nevidno`). Everyday words: `či`, `proste`, `obloha` over `nebo`.
- **Use the meaning's `sk` word** (matching its register) where it reads naturally.
- **Keep diminutives** (`приве́тик` -> `ahojky`). **Names in Slovak spelling** (`Ка́тя` -> `Kaťa`).
- **Quotes:** `„...“`, never `«...»`. Russian sentences use `«...»`.

# D. Stress marks

In `word`, `partner` and every Russian `sentence`, put a combining acute (U+0301) right after the stressed vowel. This applies to every word of two or more syllables, capitals included (`Э́то`).

- **No mark** on one-syllable words (`день`, `не`) or on ё, which is always stressed (`ещё`).
- **Hyphenated words:** one mark for particle compounds (`что́-то`, `чуть-чу́ть`); one per part for two full words (`се́веро-за́падный`).
- **Check the inflected form, not the lemma.** Watch mobile stress: `стопа́` -> `на стопе́`, `шампу́р` -> `шампу́ры`.
- **If unsure,** rephrase to avoid the word.
- **No marks** in `sk`, `en` or `translation`.

# E. Output and corrections

## Before output

- **Russian:** would a native say it in a show, chat, or real conversation? Check collocations, word order, aspect, case government, ё and stress.
- **Slovak:** read the translation without looking at the Russian: does it sound 100% native?
- **Alignment:** each sentence shows its own meaning, and its translation uses that meaning's `sk`.
- **Plain text:** no HTML, Markdown, Anki syntax or audio references.
- **Forbidden characters:** em dashes, `<`, `>`, `{{` and `}}` are rejected. Where Russian wants a dash, use `-` (`Моя́ профе́ссия - пова́р.`).
- **Valid TOML.**

## Corrections

- **Change only what I asked.** Everything else stays identical, IDs and sources included.
- **"Different sentence"** means a new situation, not a reworded one.
- **"Sounds off"** means replace it, don't defend it.
- **If the app's dictionary check flags an aspect error,** fix only the flagged fields.
