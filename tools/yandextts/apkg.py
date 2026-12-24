# /// script
# requires-python = ">=3.11"
# dependencies = ["anki==26.9.4"]
# ///
"""Finds the notes to re-record in an Anki package, and writes a package that updates them.

Both commands read JSON from stdin:
    apkg.py plan <deck.apkg>                 requests in, the sentences to record out
    apkg.py build <deck.apkg> <patch.apkg>   recorded sentences in
"""

import html
import json
import re
import sys
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from anki.collection import Collection, ExportAnkiPackageOptions, ImportAnkiPackageRequest, NoteIdsLimit
from anki.errors import NotFoundError
from anki.import_export_pb2 import ImportAnkiPackageOptions
from anki.notes import Note

AUDIO_PREFIX = "Audio "
PLAIN_PREFIX = "Plain "


@contextmanager
def open_package(package: str) -> Iterator[Collection]:
    """Imports the package into a temporary collection."""
    with tempfile.TemporaryDirectory() as folder:
        collection = Collection(str(Path(folder) / "collection.anki2"))
        options = ImportAnkiPackageOptions(with_scheduling=True)
        collection.import_anki_package(ImportAnkiPackageRequest(package_path=package, options=options))
        try:
            yield collection
        finally:
            collection.close()


def find_note(collection: Collection, number: int) -> Note:
    """Finds a note by its note ID or by its Index field."""
    try:
        return collection.get_note(number)
    except NotFoundError:
        pass

    matches = collection.find_notes(f"Index:{number}")
    if len(matches) != 1:
        sys.exit(f"{len(matches)} notes have the ID or Index {number}.")
    return collection.get_note(matches[0])


def find_fields(note: Note, requested: str | None) -> list[str]:
    """Lists the fields to record: the requested one, or every field with both text and audio."""
    recordable = [name for name in note.keys() if AUDIO_PREFIX + name in note]
    if requested is None:
        return [name for name in recordable if note[name] and note[AUDIO_PREFIX + name]]

    name = f"Sentence {requested}" if requested.isdigit() else requested
    matches = [field for field in recordable if field.lower() == name.lower()]
    if not matches:
        sys.exit(f"Note {note.id} has no field “{name}” with audio. Fields: {', '.join(recordable)}")
    return matches


def strip_html(value: str) -> str:
    return html.unescape(re.sub(r"<[^>]+>", " ", value)).strip()


def plan(package: str) -> None:
    targets = []
    with open_package(package) as collection:
        for request in json.load(sys.stdin):
            note = find_note(collection, request["id"])
            for field in find_fields(note, request.get("field")):
                new_text = request.get("text")
                sentence = new_text or strip_html(note[field])
                if not sentence:
                    sys.exit(f"Note {note.id} has no text in {field}.")
                targets.append({"nid": note.id, "field": field, "sentence": sentence, "newText": bool(new_text)})
    print(json.dumps(targets))


def update_note(collection: Collection, edit: dict) -> None:
    note = collection.get_note(edit["nid"])
    field = edit["field"]
    media_name = collection.media.add_file(edit["audio"])
    note[AUDIO_PREFIX + field] = f"[sound:{media_name}]"

    if edit["newText"]:
        note[field] = html.escape(edit["sentence"], quote=False)
        if PLAIN_PREFIX + field in note:
            note[PLAIN_PREFIX + field] = html.escape(edit["plainText"], quote=False)
    collection.update_note(note)


def build(package: str, patch: str) -> None:
    edits = json.load(sys.stdin)
    with open_package(package) as collection:
        for edit in edits:
            update_note(collection, edit)

        Path(patch).parent.mkdir(parents=True, exist_ok=True)
        collection.export_anki_package(
            out_path=patch,
            options=ExportAnkiPackageOptions(with_scheduling=False, with_media=True, legacy=False),
            limit=NoteIdsLimit(note_ids=list({edit["nid"] for edit in edits})),
        )


if __name__ == "__main__":
    # yandextts.js speaks UTF-8, but Python on Windows would use the system's code page for pipes
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    command, *arguments = sys.argv[1:]
    {"plan": plan, "build": build}[command](*arguments)
