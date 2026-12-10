"""Imports packages from the web app's package builder with Anki's own importer and default options."""

import time
from datetime import datetime, timezone

from anki.collection import ImportAnkiPackageRequest

from conftest import create_v4_package

NOTE_ID = "ru:фикстура:general"


def import_package(collection, tmp_path, name, **options):
    package = tmp_path / f"{name}.apkg"
    create_v4_package(package, **options)
    collection.import_anki_package(ImportAnkiPackageRequest(package_path=str(package)))


def stored_meaning(collection, note_id=NOTE_ID):
    [anki_id] = collection.find_notes(f'"ID:{note_id}"')
    return collection.get_note(anki_id)["SlovakMeaning1"]


def test_protected_package_keeps_a_note_imported_from_an_earlier_protected_package(collection, tmp_path):
    import_package(collection, tmp_path, "first", meaning="pôvodná veta zo seriálu")
    # Anki compares whole seconds; without protection, the second package would now be newer
    time.sleep(1.1)
    import_package(collection, tmp_path, "second", meaning="nová všeobecná veta")

    assert stored_meaning(collection) == "pôvodná veta zo seriálu"


def test_protected_package_keeps_a_note_imported_before_protection(collection, tmp_path):
    import_package(collection, tmp_path, "first", meaning="pôvodná veta zo seriálu", overwrite_existing=True)
    time.sleep(1.1)
    import_package(collection, tmp_path, "second", meaning="nová všeobecná veta")

    assert stored_meaning(collection) == "pôvodná veta zo seriálu"


def test_overwriting_package_replaces_the_existing_note(collection, tmp_path):
    import_package(collection, tmp_path, "first", meaning="pôvodná veta zo seriálu")
    import_package(collection, tmp_path, "second", meaning="opravená veta", overwrite_existing=True)

    assert stored_meaning(collection) == "opravená veta"


def test_protected_package_adds_new_notes_with_the_real_date_added(collection, tmp_path):
    import_package(collection, tmp_path, "first")
    import_package(collection, tmp_path, "second", note_id="ru:новое:general", meaning="nové slovo")

    [anki_id] = collection.find_notes('"ID:ru:новое:general"')
    added = datetime.fromtimestamp(anki_id / 1000, timezone.utc)
    assert stored_meaning(collection, "ru:новое:general") == "nové slovo"
    assert added.date() == datetime.now(timezone.utc).date()
