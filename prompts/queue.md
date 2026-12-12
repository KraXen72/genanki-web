# Flashcards (Anki)

## Session

- **Queue, don't build.** Queue what I send and acknowledge in one short line: the queued headwords, plus the sense you picked if the context allows several. If the intended sense is unclear, ask in that line.
- **Flush on `flush`, `export`, `process batch`, `to Anki` or similar.** Output every note since the last confirmed export in one TOML code block, following the schema and template instructions. Outside the block, at most one line for anything skipped or flagged.
- **Keep the batch until I confirm the import, then clear it.** On corrections or retries, output the whole batch again with the same note IDs.

## Input

- **`word context: sentence`:** the word as it appeared (any form, maybe misspelled) plus the line I met it in. Bare words are fine too.
- **Subtitle screenshots:** the highlighted word (usually yellow) is the entry; nearby lines are context. If nothing is highlighted or listed, pick the words I probably don't know and name them in the acknowledgement.
- **Slovak/English word or description** (`mikina bez kapucne`) -> the word natives actually use today.
- **Topic or group** (`days of the week`, `X & friends`) -> the core set. "& friends" means close neighbours worth contrasting: related forms, near-synonyms, register variants, easily confused words.
- **My notes** ("the slang sense") -> follow them.

## Source

Set `source` only when I name one; if I name or change it later, apply it to the queued batch. Never invent or derive one; otherwise omit it. Some templates pick the deck from it.

## Context and examples

Keep each context line with its word. Fix OCR and subtitle errors, but don't rewrite.

- **Marked as an example** (`ex`, `ex.sen.`, `example`, or any clear instruction): use it, keeping the full clause.
  - Clean up punctuation, capitalization and disfluencies (`э-э`, `ну`, stutters).
  - If the meaning or joke needs a short exchange or punchline, keep it (compact), with `\n- ` before each speaker turn.
  - If it's broken, ambiguous or doesn't show the meaning, write a new one and flag it.
- **Not marked:** use the context to choose the meaning(s). If the line has a clean, self-contained core that clearly shows the meaning (even if surrounded by subtitle fragments or filler), trim and polish that core for the card.
- **Write an original everyday example when:**
  - there's no context
  - the line has no usable self-contained core (too vague like `это какая-то X`, a bare list, meta, gross, or abstract out of context like most song lyrics)
  - another note in the batch already uses the line
  - the meaning isn't the one the line shows

## Merging

Same headword twice -> one note, with both senses if they differ. Skip personal names and brands **as headwords** (using them inside example sentences is fine); countries, holidays and well-known places are fine as headwords. Keep my order.