"""Which fields can be recorded, and what recording changes in them. Needs neither Anki nor Yandex.

A field "Sentence 1" is recordable when the note also has "Audio Sentence 1". If the note has
"Plain Sentence 1" too, recording updates it with the text without stress marks.
"""

from __future__ import annotations

import html
import re
import unicodedata
from collections.abc import Mapping

AUDIO_PREFIX = "Audio "
PLAIN_PREFIX = "Plain "
STRESS_MARK = "\u0301"
SOUND_TAG = re.compile(r"\s*\[sound:[^\]]*\]")


def list_recordable(field_names: list[str]) -> list[str]:
    return [name for name in field_names if AUDIO_PREFIX + name in field_names]


def remove_stress(text: str) -> str:
    return unicodedata.normalize("NFC", unicodedata.normalize("NFD", text).replace(STRESS_MARK, ""))


def read_text(value: str) -> str:
    """The text of a field to read aloud: no HTML, sound tags or stress marks."""
    without_tags = re.sub(r"<[^>]+>", " ", SOUND_TAG.sub("", value))
    return remove_stress(" ".join(html.unescape(without_tags).split()))


def is_missing_audio(fields: Mapping[str, str], name: str) -> bool:
    return bool(read_text(fields[name])) and not fields[AUDIO_PREFIX + name].strip()


def name_media(text: str) -> str:
    """A readable media name. Anki shortens it, and adds a suffix if another file has the same name."""
    # "&" would need escaping in the sound tag
    cleaned = re.sub(r'[\\/:*?"<>|\[\]^&\x00-\x1f]+', "_", text)
    return f"{cleaned.strip('_. ') or 'recording'}.mp3"


def add_recording(fields: Mapping[str, str], name: str, media_name: str) -> dict[str, str]:
    """The fields that change when a recording of the field "name" is saved."""
    sound = f"[sound:{media_name}]"
    if AUDIO_PREFIX + name not in fields:
        # other note types keep the sound next to the text
        return {name: f"{SOUND_TAG.sub('', fields[name])} {sound}"}

    changes = {AUDIO_PREFIX + name: sound}
    if PLAIN_PREFIX + name in fields:
        changes[PLAIN_PREFIX + name] = html.escape(read_text(fields[name]), quote=False)
    return changes
