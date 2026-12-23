"""Records Russian audio with Yandex Translate from Anki's note editor and browser."""

from __future__ import annotations

import functools
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from anki.collection import Collection, OpChanges
from anki.notes import Note, NoteId
from aqt import gui_hooks, mw
from aqt.browser import Browser
from aqt.operations import CollectionOp
from aqt.qt import QAction, QMenu, QWidget, qconnect
from aqt.sound import av_player
from aqt.utils import getOnlyText, showWarning, tooltip

from . import fields
from .queue_window import QueueWindow, Target
from .recorder import Recorder, RecordingError

EDITOR_SCRIPT = (Path(__file__).parent / "editor.js").read_text(encoding="utf-8")
MESSAGE_PREFIX = "yandextts:"

recorder: Recorder | None = None
# (note ID, field name) of the recordings that wait or run
busy: set[tuple[NoteId, str]] = set()
open_editors: list[Any] = []


# ---------- recording ----------


def show_message(message: str) -> None:
    mw.taskman.run_on_main(lambda: tooltip(message, period=10_000))


def get_recorder() -> Recorder:
    global recorder
    if recorder is None:
        config = mw.addonManager.getConfig(__name__) or {}
        recorder = Recorder(
            node=config["node"],
            ffmpeg=config["ffmpeg"],
            browser=config["browser"],
            idle_seconds=config["close_browser_after_seconds"],
            on_message=show_message,
        )
    return recorder


def close_recorder() -> None:
    global recorder
    if recorder:
        recorder.close()
        recorder = None


def save_recording(col: Collection, note_id: NoteId, field: str, text: str, audio: bytes) -> OpChanges:
    """Stores the audio in the note as it is now, so edits made during the recording are kept."""
    note = col.get_note(note_id)
    media_name = col.media.write_data(fields.name_media(text), audio)
    for name, value in fields.add_recording(dict(note.items()), field, media_name).items():
        note[name] = value
    return col.update_note(note)


def record(
    parent: QWidget, target: Target, text: str, on_success: Callable[[], None], on_failure: Callable[[str], None]
) -> None:
    """Records in the background and saves the result as one undoable change."""
    key = (target.note_id, target.field)
    busy.add(key)
    refresh_buttons()
    active_recorder = get_recorder()

    def finish(report: Callable[[], None]) -> None:
        busy.discard(key)
        refresh_buttons()
        report()

    def on_recorded(future: Any) -> None:
        try:
            audio = future.result()
        except RecordingError as error:
            message = str(error)
            finish(lambda: on_failure(message))
            return
        operation = CollectionOp(parent, lambda col: save_recording(col, target.note_id, target.field, text, audio))
        operation.success(lambda _: finish(on_success))
        operation.failure(lambda error: finish(lambda: on_failure(str(error))))
        operation.run_in_background()

    mw.taskman.run_in_background(lambda: active_recorder.record(text), on_recorded, uses_collection=False)


def play_field(target: Target) -> None:
    note = mw.col.get_note(target.note_id)
    audio_field = fields.AUDIO_PREFIX + target.field
    value = note[audio_field if audio_field in note else target.field]
    names = mw.col.media.files_in_str(note.mid, value)
    if names:
        av_player.play_file(names[-1])


# ---------- note editor ----------


def get_note(editor: Any) -> Note | None:
    """The editor's note. The legacy editor holds it; the new one only knows its ID."""
    if hasattr(editor, "note"):
        return editor.note
    return mw.col.get_note(editor.nid) if editor.nid else None


def show_buttons(editor: Any) -> None:
    if editor not in open_editors:
        open_editors.append(editor)
    note = get_note(editor)
    if note is None or editor.web is None:
        return

    values = dict(note.items())
    names = list(values)
    states = {}
    for name in fields.list_recordable(names):
        state = "missing" if fields.is_missing_audio(values, name) else "recorded"
        states[names.index(name)] = "busy" if (note.id, name) in busy else state
    editor.web.eval(f'{EDITOR_SCRIPT}\nrequire("anki/ui").loaded.then(() => yandexTts.show({json.dumps(states)}));')


def refresh_buttons() -> None:
    # an editor drops its web view when its window closes
    open_editors[:] = [editor for editor in open_editors if editor.web is not None]
    for editor in open_editors:
        show_buttons(editor)


def record_from_editor(editor: Any, index: int, ask: bool) -> None:
    """Runs after the editor has handed over what was typed."""
    note = get_note(editor)
    if note is None or not note.id:
        tooltip("Add the note first, then record it.")
        return
    field = list(note.keys())[index]
    if (note.id, field) in busy:
        return
    text = fields.read_text(note[field])
    if ask:
        text = " ".join(getOnlyText("Read this text (the field stays as it is):", default=text).split())
        if not text:
            return
    if not text:
        tooltip(f"{field} is empty.")
        return

    target = Target(note.id, field, text)
    record(editor.parentWindow, target, text, lambda: play_field(target), showWarning)


def on_js_message(handled: tuple[bool, Any], message: str, context: Any) -> tuple[bool, Any]:
    if not message.startswith(MESSAGE_PREFIX):
        return handled
    index, mode = message.removeprefix(MESSAGE_PREFIX).split(":")
    context.call_after_note_saved(lambda: record_from_editor(context, int(index), mode == "ask"), keepFocus=True)
    return (True, None)


def add_editor_menu(web: Any, menu: QMenu) -> None:
    """Right-click works in every note type, also in those without separate audio fields."""
    editor = web.editor
    index = editor.currentField
    if index is None:
        return
    action = menu.addAction("Record with Yandex")
    start = functools.partial(record_from_editor, editor, index, False)
    qconnect(action.triggered, lambda: editor.call_after_note_saved(start, keepFocus=True))


# ---------- queue ----------


def list_targets(note_ids: list[NoteId], only_missing: bool) -> list[Target]:
    targets = []
    for note_id in note_ids:
        values = dict(mw.col.get_note(note_id).items())
        for name in fields.list_recordable(list(values)):
            text = fields.read_text(values[name])
            if text and (fields.is_missing_audio(values, name) or not only_missing):
                targets.append(Target(note_id, name, text))
    return targets


def find_missing() -> list[Target]:
    note_ids: list[NoteId] = []
    for entry in mw.col.models.all_names_and_ids():
        names = mw.col.models.field_names(mw.col.models.get(entry.id))
        searches = [f'("{name}:_*" "{fields.AUDIO_PREFIX}{name}:")' for name in fields.list_recordable(names)]
        if searches:
            note_ids += mw.col.find_notes(f"mid:{entry.id} ({' OR '.join(searches)})")
    return list_targets(note_ids, only_missing=True)


def open_queue(targets: list[Target], parent: QWidget) -> None:
    if not targets:
        tooltip("There is nothing to record.")
        return
    QueueWindow(parent, targets, record, play_field).show()


def add_browser_menu(browser: Browser, menu: QMenu) -> None:
    action = menu.addAction("Re-record with Yandex…")
    qconnect(action.triggered, lambda: open_queue(list_targets(list(browser.selected_notes()), False), browser))


# ---------- setup ----------


def set_up() -> None:
    action = QAction("Record missing audio with Yandex…", mw)
    qconnect(action.triggered, lambda: open_queue(find_missing(), mw))
    mw.form.menuTools.addAction(action)

    gui_hooks.editor_did_load_note.append(show_buttons)
    gui_hooks.webview_did_receive_js_message.append(on_js_message)
    gui_hooks.editor_will_show_context_menu.append(add_editor_menu)
    gui_hooks.browser_will_show_context_menu.append(add_browser_menu)
    gui_hooks.profile_will_close.append(close_recorder)
    # a changed setting applies to the next recording
    mw.addonManager.setConfigUpdatedAction(__name__, lambda _: close_recorder())


set_up()
