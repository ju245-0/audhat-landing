from datetime import datetime

from PyQt5.QtWidgets import (
    QGridLayout,
    QHBoxLayout,
    QLabel,
    QPushButton,
    QScrollArea,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

from core.integration.notes import CounselorNote, load_all_notes_for_user, save_note
from core.integration.report import ReportContext
from ui.typography import css
from ui.counselor_design_tokens import COLOR_ACCENT, COLOR_CAPTION_TEXT, COLOR_CARD_BACKGROUND
from ui.counselor.widgets_common import SectionTitle

QUICK_TAGS = ["집중 저하 경향", "발음 관련 이슈", "긴 문장에서 어려움", "재확인 필요", "향상된 패턴", "추가 관찰 필요"]


class _TagChip(QPushButton):
    def __init__(self, label: str, parent=None):
        super().__init__(label, parent)
        self.setCheckable(True)
        self.setStyleSheet(
            f"""
            QPushButton {{ border-radius: 12px; padding: 6px 12px; background: #EFEAE2; color: #6B6459; }}
            QPushButton:checked {{ background: {COLOR_ACCENT}; color: white; }}
            """
        )


class NotesScreen(QWidget):
    """3-11. 상담가 메모."""

    def __init__(self, ctx: ReportContext, parent=None):
        super().__init__(parent)
        self.ctx = ctx
        self.user_id = ctx.user_id
        self.session_id = ctx.session_id

        outer = QVBoxLayout(self)
        outer.addWidget(SectionTitle("상담가 메모"))

        self.text_edit = QTextEdit()
        self.text_edit.setPlaceholderText("관찰 내용을 자유롭게 기록하세요...")
        outer.addWidget(self.text_edit)

        tags_row = QGridLayout()  # 한 줄에 다 늘어놓으면 창 최소 너비가 너무 커져서 3칸씩 줄바꿈한다
        self.tag_chips = [_TagChip(label) for label in QUICK_TAGS]
        for number, chip in enumerate(self.tag_chips):
            tags_row.addWidget(chip, number // 3, number % 3)
        outer.addLayout(tags_row)

        save_button = QPushButton("메모 저장")
        save_button.setStyleSheet(f"background-color: {COLOR_ACCENT}; color: white; border-radius: 8px; padding: 10px 20px;")
        save_button.clicked.connect(self._on_save_clicked)
        outer.addWidget(save_button)

        outer.addWidget(SectionTitle("이전 메모 이력"))
        history_scroll = QScrollArea()
        history_scroll.setWidgetResizable(True)
        outer.addWidget(history_scroll, stretch=1)

        self.history_container = QWidget()
        self.history_layout = QVBoxLayout(self.history_container)
        history_scroll.setWidget(self.history_container)

        self.refresh()

    def _on_save_clicked(self) -> None:
        text = self.text_edit.toPlainText().strip()
        if not text:
            return

        selected_tags = [chip.text() for chip in self.tag_chips if chip.isChecked()]
        note = CounselorNote(
            session_id=self.session_id,
            user_id=self.user_id,
            timestamp=datetime.now().isoformat(),
            text=text,
            tags=selected_tags,
        )
        save_note(note)

        self.text_edit.clear()
        for chip in self.tag_chips:
            chip.setChecked(False)
        self.refresh()

    def refresh(self) -> None:
        while self.history_layout.count():
            item = self.history_layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        notes = load_all_notes_for_user(self.user_id)
        if not notes:
            self.history_layout.addWidget(QLabel("아직 저장된 메모가 없습니다."))
        for note in notes:
            self.history_layout.addWidget(self._build_note_card(note))
        self.history_layout.addStretch(1)

    def _build_note_card(self, note: CounselorNote) -> QWidget:
        card = QWidget()
        card.setStyleSheet(f"background-color: {COLOR_CARD_BACKGROUND}; border-radius: 8px;")
        layout = QVBoxLayout(card)

        header = QLabel(f"{note.timestamp} · 세션 {note.session_id}")
        header.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; {css('small')} background: transparent;")
        layout.addWidget(header)

        body = QLabel(note.text)
        body.setWordWrap(True)
        layout.addWidget(body)

        if note.tags:
            tags_label = QLabel(" · ".join(note.tags))
            tags_label.setStyleSheet(f"color: {COLOR_ACCENT}; {css('small')} background: transparent;")
            layout.addWidget(tags_label)

        return card
