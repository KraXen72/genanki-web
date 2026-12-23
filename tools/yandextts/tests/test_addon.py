# /// script
# requires-python = ">=3.13"
# dependencies = ["aqt[qt6]==26.11", "anki_audio"]
# ///
"""Runs the add-on in a real, separate Anki with a stand-in for browser.js, so it needs no Yandex.

    uv run tools/yandextts/tests/test_addon.py          run the tests
    uv run tools/yandextts/tests/test_addon.py shots    show the windows and save screenshots to the folder "shots"
"""

import os
import shutil
import sys
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

HERE = Path(__file__).parent
ADDON = HERE.parent / "anki-addon"
FAKE_BROWSER = """
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
const tone = ["-v", "error", "-f", "lavfi", "-i", "sine=duration=0.2", "-c:a", "libopus", "-f", "ogg", "pipe:1"];
const audio = spawnSync("ffmpeg", tone).stdout.toString("base64");
for await (const line of createInterface({ input: process.stdin })) {
	const { sentence } = JSON.parse(line);
	await new Promise((resolve) => setTimeout(resolve, 400));
	console.log(JSON.stringify(sentence.includes("ошибка") ? { error: "Yandex sent no audio." } : { audio }));
}
"""
FIELDS = ["Word", "Sentence 1", "Sentence 2", "Audio Word", "Audio Sentence 1", "Audio Sentence 2", "Plain Sentence 1"]

READ_STATES = """Object.fromEntries([...document.querySelectorAll(".yandex-tts")]
    .map((button) => [button.closest(".field-container").dataset.index, button.dataset.state]))"""
CLICK = 'document.querySelector(\'.field-container[data-index="%d"] .yandex-tts\').click()'


def prepare_profile(base: Path) -> None:
    """Creates a profile without an AnkiWeb login, and installs the add-on into it."""
    from aqt.profiles import ProfileManager

    addon = base / "addons21" / "yandextts"
    shutil.copytree(ADDON, addon, ignore=shutil.ignore_patterns("__pycache__"))
    (addon / "browser.js").write_text(FAKE_BROWSER, encoding="utf-8")

    profiles = ProfileManager(base)
    profiles.setupMeta()
    profiles.meta["firstRun"] = False
    profiles.meta["defaultLang"] = "en_US"
    profiles.meta["updates"] = False
    profiles.create("Test")
    profiles.load("Test")
    profiles.save()
    profiles.db.close()


def wait_for(condition: Callable[[], object], description: str, timeout: float = 20) -> None:
    from aqt.qt import QApplication

    deadline = time.time() + timeout
    while not condition():
        assert time.time() < deadline, f"Timed out waiting until {description}"
        QApplication.processEvents()
        time.sleep(0.01)


def evaluate(web, script: str):
    replies = []
    web.evalWithCallback(script, replies.append)
    wait_for(lambda: replies, f"the page answers {script}")
    return replies[0]


def add_notes(col) -> list:
    """A note that records well, one whose sentence fails, and one of a type without audio fields."""
    models = col.models
    model = models.new("Core")
    for name in FIELDS:
        models.add_field(model, models.new_field(name))
    template = models.new_template("Card 1")
    template["qfmt"] = "{{Word}}"
    models.add_template(model, template)
    models.add(model)

    notes = []
    for word, sentence in [("пра́во", "Ты <b>пра́в</b> &amp; я"), ("оши́бка", "Э́то оши́бка.")]:
        note = col.new_note(model)
        note["Word"] = word
        note["Audio Word"] = "[sound:old.mp3]"
        note["Sentence 1"] = sentence
        col.add_note(note, 1)
        notes.append(note)

    basic = col.new_note(models.by_name("Basic"))
    basic["Front"] = "Приве́т"
    col.add_note(basic, 1)
    return [*notes, basic]


def check_editor(mw, notes: list, screenshot: Callable) -> None:
    import aqt
    import yandextts

    core, failing, basic = (note.id for note in notes)
    browser = aqt.dialogs.open("Browser", mw)
    browser.resize(1200, 800)
    browser.search_for(f"nid:{core}")
    web = browser.editor.web

    # a button for each field that has an audio field, marked when the audio is missing
    expected = {"0": "recorded", "1": "missing", "2": "recorded"}
    wait_for(lambda: evaluate(web, READ_STATES) == expected, "the buttons are shown")
    screenshot(browser, "editor")

    evaluate(web, CLICK % 1)
    wait_for(lambda: evaluate(web, READ_STATES)["1"] == "busy", "the button shows progress")
    wait_for(lambda: mw.col.get_note(core)["Audio Sentence 1"], "the recording is saved")
    note = mw.col.get_note(core)
    # the letter case must match too, because Android tells "Ты" and "ты" apart; Anki may change it
    media_files = [file.name for file in Path(mw.col.media.dir()).iterdir()]
    assert note["Audio Sentence 1"] in [f"[sound:{name}]" for name in media_files]
    assert note["Audio Sentence 1"].lower() == "[sound:ты прав _ я.mp3]"
    assert note["Plain Sentence 1"] == "Ты прав &amp; я"
    assert note["Sentence 1"] == "Ты <b>пра́в</b> &amp; я"
    wait_for(lambda: evaluate(web, READ_STATES)["1"] == "recorded", "the button returns to normal")

    # re-recording replaces the old sound, and one undo brings it back
    evaluate(web, CLICK % 0)
    wait_for(lambda: mw.col.get_note(core)["Audio Word"] == "[sound:право.mp3]", "the word is re-recorded")
    wait_for(lambda: not yandextts.busy, "the recording ends")
    mw.col.undo()
    assert mw.col.get_note(core)["Audio Word"] == "[sound:old.mp3]"

    # moving to another note while recording still saves to the first one
    evaluate(web, CLICK % 0)
    wait_for(lambda: yandextts.busy, "the recording starts")
    browser.search_for(f"nid:{basic}")
    wait_for(lambda: mw.col.get_note(core)["Audio Word"].startswith("[sound:право"), "the first note gets its audio")

    # note types without audio fields have no buttons; the menu keeps the sound in the field itself
    wait_for(lambda: evaluate(web, READ_STATES) == {}, "Basic shows no buttons")
    yandextts.record_from_editor(browser.editor, 0, False)
    wait_for(lambda: mw.col.get_note(basic)["Front"].lower() == "приве́т [sound:привет.mp3]", "the field gets its sound")

    warnings = []
    yandextts.showWarning = warnings.append
    browser.search_for(f"nid:{failing}")
    wait_for(lambda: evaluate(web, READ_STATES).get("1") == "missing", "the failing note is shown")
    evaluate(web, CLICK % 1)
    wait_for(lambda: warnings, "the error is reported")
    assert warnings == ["Yandex sent no audio."]
    assert mw.col.get_note(failing)["Audio Sentence 1"] == ""
    wait_for(lambda: evaluate(web, READ_STATES)["1"] == "missing", "the button can be used again")


def check_queue(mw, notes: list, screenshot: Callable) -> None:
    import yandextts

    core, failing = notes[0].id, notes[1].id
    note = mw.col.get_note(core)
    note["Sentence 2"] = "Втора́я фра́за."
    mw.col.update_note(note)

    targets = yandextts.find_missing()
    assert {(target.note_id, target.field) for target in targets} == {(core, "Sentence 2"), (failing, "Sentence 1")}

    window = yandextts.QueueWindow(mw, targets, yandextts.record, yandextts.play_field)
    window.show()
    window.button.click()
    wait_for(lambda: not window.running, "the queue ends")
    assert mw.col.get_note(core)["Audio Sentence 2"].lower() == "[sound:вторая фраза.mp3]"
    # the failed sentence stays checked for another try
    assert [targets[row].note_id for row in window.list_checked()] == [failing]
    screenshot(window, "queue")
    window.close()
    assert [target.note_id for target in yandextts.find_missing()] == [failing]


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    shots = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else None
    base = Path(tempfile.mkdtemp(prefix="yandextts-anki-"))
    # without its own key, this start would be handed to an Anki that is already running
    os.environ["ANKI_SINGLE_INSTANCE_KEY"] = f"yandextts-test-{os.getpid()}"
    os.environ["QTWEBENGINE_CHROMIUM_FLAGS"] = "--disable-gpu"
    if not shots:
        os.environ["QT_QPA_PLATFORM"] = "offscreen"
    prepare_profile(base)

    import aqt

    assert aqt._run(["anki", "-b", str(base), "-p", "Test"], exec=False)
    wait_for(lambda: aqt.mw and aqt.mw.col, "the profile opens")

    def screenshot(window, name: str) -> None:
        if not shots:
            return
        shots.mkdir(parents=True, exist_ok=True)
        ready = time.time() + 1.5
        wait_for(lambda: time.time() > ready, "the window is painted")
        window.grab().save(str(shots / f"{name}.png"))

    notes = add_notes(aqt.mw.col)
    check_editor(aqt.mw, notes, screenshot)
    check_queue(aqt.mw, notes, screenshot)

    import yandextts

    yandextts.close_recorder()
    print("All add-on checks passed.", flush=True)
    # skip Qt's shutdown, which is not under test
    os._exit(0)


if __name__ == "__main__":
    main()
