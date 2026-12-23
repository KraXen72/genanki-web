# Yandex TTS

Records Russian sentences as MP3 with the voice of Yandex Translate. It works in a Brave window that opens by itself, muted. If Yandex shows a robot check, solve it in that window and the recording continues.

You need Windows with Brave, Node and ffmpeg. The command line tool also runs from WSL; with `--apkg` it needs uv too.

| Task                                         | Command                                                        |
| -------------------------------------------- | -------------------------------------------------------------- |
| Install or update the Anki add-on            | `node tools/yandextts/install-addon.js`, then restart Anki     |
| Record one sentence                          | `node tools/yandextts/yandextts.js "Привет, мир!"`             |
| Record a list, one sentence per line         | `node tools/yandextts/yandextts.js -i sentences.txt -d folder` |
| Test the add-on in a separate Anki (Windows) | `uv run tools/yandextts/tests/test_addon.py`                   |

## In Anki

**One field:** open a note in the editor and click the microphone next to the field name. A red microphone means that the field has text but no audio. The new recording replaces the old one and plays. To change a sentence, type it with stress marks first, then click; the `Plain` field is updated as well. Undo with Ctrl+Z.

**Everything that is missing:** choose **Tools → Record missing audio with Yandex…**. The window lists all sentences without audio. Untick what you do not want and click **Record**. You can keep using Anki. Double-click a recorded sentence to hear it.

**Several notes again:** select them in the browser, right-click, and choose **Re-record with Yandex…**.

If Yandex misreads a word, Shift+click the microphone and type what it should read. The field keeps its text.

### Other decks

The microphone appears in every note type that names its fields like Russian Core 5000:

| Field                         | Holds                         |
| ----------------------------- | ----------------------------- |
| `Sentence 1`                  | the text                      |
| `Audio Sentence 1`            | its recording                 |
| `Plain Sentence 1` (optional) | the text without stress marks |

In other note types, right-click inside a field and choose **Record with Yandex**. The sound is added after the text in the same field.

## From Python

```python
from recorder import Recorder  # anki-addon/recorder.py, needs no Anki

with Recorder() as recorder:
    mp3 = recorder.record("Привет, мир!")
```

## When Yandex changes its page

An error such as “Yandex Translate has no element matching…” means that a button was renamed. Fix the selector in `browser.js`, which both the add-on and the command line tool use, and install the add-on again.
