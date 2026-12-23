"""A window that records many sentences one after another."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from anki.notes import NoteId
from aqt.qt import (
    QCloseEvent,
    QHBoxLayout,
    QLabel,
    QListWidget,
    QListWidgetItem,
    QPushButton,
    Qt,
    QVBoxLayout,
    QWidget,
    qconnect,
)


@dataclass(frozen=True)
class Target:
    """One field to record."""

    note_id: NoteId
    field: str
    text: str


Record = Callable[[QWidget, Target, str, Callable[[], None], Callable[[str], None]], None]


class QueueWindow(QWidget):
    def __init__(self, parent: QWidget, targets: list[Target], record: Record, play: Callable[[Target], None]) -> None:
        super().__init__(parent, Qt.WindowType.Window)
        self.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose)
        self.setWindowTitle("Record with Yandex")
        self.resize(760, 560)
        self.targets = targets
        self.record = record
        self.play = play
        self.running = False
        self.closed = False
        self.waiting: list[int] = []

        self.list = QListWidget()
        for target in targets:
            item = QListWidgetItem(target.text)
            item.setToolTip(target.field)
            item.setFlags(item.flags() | Qt.ItemFlag.ItemIsUserCheckable)
            item.setCheckState(Qt.CheckState.Checked)
            self.list.addItem(item)
        qconnect(self.list.itemDoubleClicked, lambda item: self.play(self.targets[self.list.row(item)]))

        self.status = QLabel("Double-click a sentence to hear it.")
        self.button = QPushButton()
        qconnect(self.button.clicked, self.toggle)
        qconnect(self.list.itemChanged, lambda _: self.update_button())

        bottom = QHBoxLayout()
        bottom.addWidget(self.status, 1)
        bottom.addWidget(self.button)
        layout = QVBoxLayout(self)
        layout.addWidget(self.list)
        layout.addLayout(bottom)
        self.update_button()

    def list_checked(self) -> list[int]:
        return [row for row in range(self.list.count()) if self.list.item(row).checkState() == Qt.CheckState.Checked]

    def update_button(self) -> None:
        count = len(self.list_checked())
        self.button.setText("Stop after this one" if self.running else f"Record {count}")
        self.button.setEnabled(self.running or count > 0)

    def toggle(self) -> None:
        if self.running:
            self.waiting.clear()
            self.button.setEnabled(False)
            return
        self.running = True
        self.waiting = self.list_checked()
        self.update_button()
        self.record_next()

    def record_next(self) -> None:
        if not self.waiting:
            self.running = False
            self.update_button()
            left = len(self.list_checked())
            self.status.setText(f"{left} left." if left else "Done. Double-click a sentence to hear it.")
            return

        row = self.waiting.pop(0)
        target = self.targets[row]
        self.list.setCurrentRow(row)
        self.status.setText(f"Recording, {len(self.waiting)} waiting…")
        self.record(
            self.parentWidget(),
            target,
            target.text,
            lambda: self.finish(row, None),
            lambda message: self.finish(row, message),
        )

    def finish(self, row: int, error: str | None) -> None:
        if self.closed:
            return
        item = self.list.item(row)
        if error is None:
            item.setText(f"✓ {self.targets[row].text}")
            item.setCheckState(Qt.CheckState.Unchecked)
        else:
            # the sentence stays checked, so the next run tries it again
            item.setText(f"✗ {self.targets[row].text}\n     {error}")
        self.record_next()

    def closeEvent(self, event: QCloseEvent) -> None:
        self.closed = True
        self.waiting.clear()
        super().closeEvent(event)
