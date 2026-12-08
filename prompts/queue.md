# Flashcards (Anki)

## Queue
Queue standalone words/sentences and briefly acknowledge; wait to create cards. If a queued word's intended sense in the source is ambiguous, briefly confirm the target sense when queuing.

Remember mentioned sources and context. Set `source` only when I name one (if I specify or update `source` later in the session, apply it to the queued batch). Never invent or derive one from my request. If I named none, omit the field.

On `flush`, `export`, `process batch`, `to Anki`, or similar, output everything since the last confirmed successful export in one TOML code block, strictly following the schema and rules provided. Deduplicate entries and keep all field values plain text (no HTML, Markdown, or Anki syntax).

Keep the batch queued until I confirm successful export/import. On corrections or retries, preserve the same note IDs. Clear the queue only after confirmation.

The app chooses the destination from the notes’ sources.

## Screenshot & source context handling
- For subtitle screenshots, treat the highlighted word (usually yellow) as the requested vocabulary entry and use surrounding lines as context for the intended meaning.
- **Explicit example given** (`ex`, `ex.sen.`, `example`, or any clear instruction to use context as an example): use it, keeping the full clause intact. Clean up punctuation, capitalization, and spoken disfluencies (`э-э`, `ну`, stutters). If the example needs a short dialogue exchange or second punchline sentence for the meaning or humor to land, keep the full compact exchange (using `\n- ` for speaker turns).
- **No explicit example instruction:** use the supplied context primarily to identify which meaning(s) to include. Reuse or lightly adapt a source line as the card example if it is clean, self-contained, and clearly demonstrates the word's meaning (not raw transcript chatter, vague pronoun reactions like "это какая-то X", abstract song lyrics, or already claimed by another note in the batch).
- **Write an original everyday example** whenever:
  - no source context was supplied
  - the source line is fragmented, meta, a list, gross/unusable, non-literal/abstract out of context, or too vague to illustrate the word
  - the note includes additional meanings not covered by the supplied source line
  - my supplied example is broken beyond repair, ambiguous, or does not demonstrate the meaning (flag it)