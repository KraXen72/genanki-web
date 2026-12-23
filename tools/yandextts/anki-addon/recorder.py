"""Records Russian sentences with Yandex Translate. Needs Node and ffmpeg, but not Anki:

    with Recorder() as recorder:
        Path("hello.mp3").write_bytes(recorder.record("Привет!"))
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import subprocess
import threading
from collections.abc import Callable
from pathlib import Path

HERE = Path(__file__).parent
# the installed add-on has its own copy; in the repository the script is one folder up
BROWSER_SCRIPTS = [HERE / "browser.js", HERE.parent / "browser.js"]
# keeps Windows from opening a console window for each command
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)


class RecordingError(Exception):
    """A sentence could not be recorded. The message is meant for the user."""


def find_program(name: str) -> str:
    path = shutil.which(name)
    if path is None:
        raise RecordingError(f"Cannot find {name}. Install it, or set its full path in the add-on's config.")
    return path


class Recorder:
    """Keeps one Brave window open between recordings, so only the first one waits for the page."""

    def __init__(
        self,
        node: str = "node",
        ffmpeg: str = "ffmpeg",
        browser: str = "",
        idle_seconds: float = 180,
        on_message: Callable[[str], None] = print,
    ) -> None:
        self.node = node
        self.ffmpeg = ffmpeg
        self.browser = browser
        self.idle_seconds = idle_seconds
        self.on_message = on_message
        self._process: subprocess.Popen[str] | None = None
        self._idle_timer: threading.Timer | None = None
        # Yandex reads one sentence at a time
        self._lock = threading.Lock()

    def __enter__(self) -> Recorder:
        return self

    def __exit__(self, *_: object) -> None:
        self.close()

    def record(self, sentence: str) -> bytes:
        """Returns the sentence as MP3. Waits for its turn when called from several threads."""
        with self._lock:
            self._stop_idle_timer()
            try:
                return self._to_mp3(self._request(sentence))
            finally:
                self._idle_timer = threading.Timer(self.idle_seconds, self._close_when_idle)
                self._idle_timer.daemon = True
                self._idle_timer.start()

    def close(self) -> None:
        """Closes the Brave window. A recording in progress fails."""
        self._stop_idle_timer()
        process, self._process = self._process, None
        if process and process.stdin:
            # browser.js closes Brave when its input ends
            process.stdin.close()

    def _close_when_idle(self) -> None:
        # a recording that starts just now wins; it sets a new timer when it ends
        if self._lock.acquire(blocking=False):
            try:
                self.close()
            finally:
                self._lock.release()

    def _stop_idle_timer(self) -> None:
        if self._idle_timer:
            self._idle_timer.cancel()
            self._idle_timer = None

    def _start(self) -> subprocess.Popen[str]:
        script = next(path for path in BROWSER_SCRIPTS if path.is_file())
        environment = dict(os.environ)
        if self.browser:
            environment["YANDEXTTS_BROWSER"] = self.browser
        process = subprocess.Popen(
            [find_program(self.node), str(script)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            encoding="utf-8",
            env=environment,
            creationflags=NO_WINDOW,
        )
        threading.Thread(target=self._forward_messages, args=(process,), daemon=True).start()
        return process

    def _forward_messages(self, process: subprocess.Popen[str]) -> None:
        """browser.js writes requests to the user, such as solving a robot check, to stderr."""
        assert process.stderr
        for line in process.stderr:
            self.on_message(line.strip())

    def _request(self, sentence: str) -> bytes:
        if self._process is None or self._process.poll() is not None:
            self._process = self._start()
        process = self._process
        assert process.stdin and process.stdout

        try:
            process.stdin.write(json.dumps({"sentence": sentence}) + "\n")
            process.stdin.flush()
            line = process.stdout.readline()
        except (OSError, ValueError):
            line = ""
        if not line:
            self._process = None
            raise RecordingError("The recording was stopped.")

        reply = json.loads(line)
        if reply.get("fatal"):
            self.close()
        if "error" in reply:
            raise RecordingError(reply["error"])
        return base64.b64decode(reply["audio"])

    def _to_mp3(self, ogg: bytes) -> bytes:
        command = [find_program(self.ffmpeg), "-v", "error", "-i", "pipe:0", "-codec:a", "libmp3lame", "-q:a", "0"]
        result = subprocess.run([*command, "-f", "mp3", "pipe:1"], input=ogg, capture_output=True, creationflags=NO_WINDOW)
        if result.returncode != 0:
            raise RecordingError(f"ffmpeg failed: {result.stderr.decode(errors='replace').strip()}")
        return result.stdout
