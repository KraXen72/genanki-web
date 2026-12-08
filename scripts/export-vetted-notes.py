"""Exports the Russian vocabulary v4 notes of an Anki collection as validator test input.

Usage: python3 scripts/export-vetted-notes.py <collection.anki2> [output.json]

The output holds notes in the russian-vocabulary input shape, oldest first, and is written to
tests/fixtures/private/vetted-notes.json by default. That folder is gitignored because the notes
are personal content. Copy the collection file before reading it if Anki is running.
"""

import json
import re
import sqlite3
import sys
import tomllib
from html import unescape
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "templates/russian-vocabulary/template.toml"
DECK = "Ruština\x1fVocabulary"


def plain(value: str) -> str:
    """Undoes the compiler's HTML escaping and turns Anki line breaks back into newlines."""
    return unescape(re.sub(r"<br\s*/?>", "\n", value, flags=re.I))


def label_slugs(manifest: dict) -> dict[str, dict[str, str]]:
    """Maps each label field's display text back to the slug the input uses."""
    return {
        field["name"]: {label: slug for slug, label in field["labels"].items()}
        for field in manifest["fields"]
        if field["format"] == "label"
    }  # fmt: off


def to_input(values: dict[str, str], source: str, slugs: dict[str, dict[str, str]]) -> dict:
    note = {"id": values["ID"], "source": source}
    for field, path in [("Kind", "kind"), ("Aspect", "aspect"), ("Partner", "partner"),
                        ("Motion", "motion"), ("Usage", "usage"), ("Word", "word")]:
        value = values[field]
        if not value:
            continue
        note[path] = slugs[field].get(value, value) if field in slugs else value

    meanings = []
    for number in (1, 2, 3):
        meaning = {
            "sk": values[f"SlovakMeaning{number}"],
            "en": values[f"EnglishGloss{number}"],
            "sentence": values[f"Sentence{number}"],
            "translation": values[f"Translation{number}"],
        }
        meaning = {
            key: value
            for key, value in meaning.items()
            if value
        }  # fmt: off
        if meaning:
            meanings.append(meaning)
    note["meanings"] = meanings
    return note


def main() -> None:
    collection = sys.argv[1]
    output = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "tests/fixtures/private/vetted-notes.json"
    manifest = tomllib.loads(TEMPLATE.read_text(encoding="utf-8"))
    field_names = [field["name"] for field in manifest["fields"]]
    slugs = label_slugs(manifest)

    connection = sqlite3.connect(f"file:{collection}?mode=ro", uri=True)
    decks = dict(connection.execute("SELECT id, name FROM decks"))
    # a card in a filtered deck (custom study) keeps its home deck in odid
    rows = connection.execute(
        "SELECT n.flds, (SELECT CASE WHEN odid THEN odid ELSE did END FROM cards"
        " WHERE nid = n.id ORDER BY ord LIMIT 1) FROM notes n WHERE n.mid = ? ORDER BY n.id",
        (manifest["model"]["id"],),
    )

    notes = []
    for fields, deck_id in rows:
        # a note without cards belongs to no deck
        deck = decks.get(deck_id, "")
        if not deck.startswith(DECK):
            continue
        values = dict(zip(field_names, (plain(value) for value in fields.split("\x1f"))))
        source = deck.removeprefix(DECK).lstrip("\x1f")
        notes.append(to_input(values, source, slugs))

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(notes, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"Wrote {len(notes)} notes to {output}")


if __name__ == "__main__":
    main()
