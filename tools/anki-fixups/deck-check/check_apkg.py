"""Validates the Russian vocabulary notes of an APKG and writes an APKG with the fixes.

Usage, from the repository root, with the anki-fixups virtual environment:
    python tools/anki-fixups/deck-check/check_apkg.py <deck.apkg> <output-dir> [edits.json]

The script applies the edits the validator step proposes (ё spellings, unambiguous stress marks)
and the hand-written edits in edits.json: `[{ "nid", "field", "find", "replace", "reason" }]`,
where `find` is a whole word or phrase. It then validates again. The output folder gets
report.md (the edits, findings before and after, words left to resolve) and fixed.apkg, which holds
only the changed notes. Changed notes get a tag per reason, such as `genanki-check::stress`.
"""

import json
import re
import subprocess
import sys
import tempfile
from collections import Counter
from html import unescape
from pathlib import Path

from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest, NoteIdsLimit
from anki.import_export_pb2 import ImportAnkiPackageOptions

ROOT = Path(__file__).resolve().parents[3]
CORE_SENTENCES = [f"Sentence {number}" for number in range(1, 5)]
# note types the script can check, by model ID
# - fields: the fields to validate; None runs the whole Russian vocabulary pack
# - plain: unstressed copies of fields, which get the same ё and look-alike letter fixes
NOTE_TYPES = {
    1401682072: {"name": "Russian vocabulary v4", "fields": None, "plain": {}},
    1702894622102: {
        "name": "Russian Core 5000",
        "fields": ["Word", *CORE_SENTENCES],
        "plain": {field: f"Plain {field}" for field in ["Word", *CORE_SENTENCES]},
    },
}
TAG_PREFIX = "genanki-check::"


def plain(value: str) -> str:
    return unescape(re.sub(r"<br\s*/?>", "\n", value, flags=re.I))


def export_notes(collection: Collection, model_id: int) -> list[dict]:
    notes = []
    for nid in collection.find_notes(f"mid:{model_id}"):
        note = collection.get_note(nid)
        deck = collection.decks.name(note.cards()[0].did)
        notes.append({"nid": nid, "deck": deck, "fields": {name: plain(value) for name, value in note.items()}})
    return notes


def replace_word(text: str, find: str, replace: str) -> str:
    """Replaces whole Cyrillic words only, so `еще` does not match inside `ещени`."""
    pattern = rf"(?<![\ẃ]){re.escape(find)}(?![\ẃ])"
    return re.sub(pattern, replace, text)


def validate(collection: Collection, model_id: int, output: Path, name: str) -> dict:
    notes_file = output / f"{name}-notes.json"
    result_file = output / f"{name}-findings.json"
    notes_file.write_text(json.dumps(export_notes(collection, model_id), ensure_ascii=False))
    command = ["node", "tools/anki-fixups/deck-check/run.mjs", notes_file, result_file]
    if NOTE_TYPES[model_id]["fields"]:
        command.append(",".join(NOTE_TYPES[model_id]["fields"]))
    subprocess.run(command, cwd=ROOT, check=True)
    return json.loads(result_file.read_text())


def with_plain_copies(edits: list[dict], plain: dict[str, str]) -> list[dict]:
    """Adds ё and look-alike letter fixes, without stress marks, to each edited field's unstressed copy."""
    result = list(edits)
    for edit in edits:
        if edit["reason"] not in ("yo", "lookalike") or edit["field"] not in plain:
            continue
        unstressed = {key: edit[key].replace("\u0301", "") for key in ("find", "replace")}
        result.append({**edit, **unstressed, "field": plain[edit["field"]]})
    return result


def apply_edits(collection: Collection, edits: list[dict]) -> tuple[list[str], list[str]]:
    """Applies the edits and returns report lines for the applied and the unmatched ones."""
    lines = []
    unmatched = []
    seen = set()
    for edit in edits:
        # one edit replaces every occurrence of the word in its field
        key = (edit["nid"], edit["field"], edit["find"])
        if key in seen:
            continue
        seen.add(key)
        note = collection.get_note(edit["nid"])
        field = edit["field"]
        before = note[field]
        note[field] = replace_word(before, edit["find"], edit["replace"])
        if note[field] == before:
            # such as a word with a Latin look-alike letter, which is not a whole Cyrillic word
            unmatched.append(f"- {edit['nid']} {field}: {edit['find']} → {edit['replace']}")
            continue
        note.add_tag(TAG_PREFIX + edit["reason"])
        collection.update_note(note)
        lines.append(f"- {edit['reason']} · {note['Word']} · {field}: {edit['find']} → {edit['replace']}")
    return lines, unmatched


def summarize(findings: list[dict]) -> str:
    counts = Counter(f"{finding['severity']} {finding['rule']}" for finding in findings)
    return "\n".join(f"- {rule}: {count}" for rule, count in sorted(counts.items()))


def blocking(findings: list[dict]) -> list[str]:
    return [
        f"- {finding['deck']} · {finding['text']}"
        for finding in findings
        if finding["severity"] in ("error", "review")
    ]  # fmt: off


def main(package: Path, output: Path, manual_edits: Path | None) -> None:
    output.mkdir(parents=True, exist_ok=True)
    collection = Collection(str(Path(tempfile.mkdtemp()) / "collection.anki2"))
    options = ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=True)
    collection.import_anki_package(ImportAnkiPackageRequest(package_path=str(package), options=options))

    model_id = next(model_id for model_id in NOTE_TYPES if collection.find_notes(f"mid:{model_id}"))
    print(f"Checking {NOTE_TYPES[model_id]['name']} notes")
    before = validate(collection, model_id, output, "before")
    edits = before["edits"] + (json.loads(manual_edits.read_text()) if manual_edits else [])
    applied, unmatched = apply_edits(collection, with_plain_copies(edits, NOTE_TYPES[model_id]["plain"]))
    after = validate(collection, model_id, output, "after")

    changed = collection.find_notes(f"tag:{TAG_PREFIX}*")
    if changed:
        collection.export_anki_package(
            out_path=str(output / "fixed.apkg"),
            options=ExportAnkiPackageOptions(with_scheduling=False, with_media=False, legacy=False),
            limit=NoteIdsLimit(note_ids=list(changed)),
        )
    unresolved = [f"- {item['nid']} {item['field']}: {item['word']} {item['forms']}" for item in before["unresolved"]]
    sections = {
        "Findings before": summarize(before["findings"]),
        "Findings after": summarize(after["findings"]),
        "Edits": "\n".join(applied),
        "Edits that did not match a whole word": "\n".join(unmatched),
        "Unmarked words without one dictionary stress": "\n".join(unresolved),
        "Errors and review warnings after": "\n".join(blocking(after["findings"])),
    }
    report = "# Deck check\n\n" + "\n\n".join(f"## {title}\n\n{body}" for title, body in sections.items()) + "\n"
    (output / "report.md").write_text(report)
    print(f"{len(applied)} edits in {len(changed)} notes. Report: {output / 'report.md'}")


if __name__ == "__main__":
    manual_edits = Path(sys.argv[3]).resolve() if len(sys.argv) > 3 else None
    main(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), manual_edits)
