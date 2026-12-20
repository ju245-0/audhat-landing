from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QComboBox, QHBoxLayout, QLabel, QLineEdit, QPushButton, QVBoxLayout, QWidget

from core.integration import config as integration_config
from ui.screen_scale import rescale_screen
from core.store.accounts import AccountError, AccountRepository
from ui.typography import css, set_font
from ui.typography import css, set_font
from ui.typography import css, set_font
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_ACCENT_SPEAK, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT, pill_button_style

DUPLICATE_ID_TEXT = "이미 있는 ID입니다"
WRONG_PASSWORD_TEXT = "비밀번호가 올바르지 않습니다"


class LoginScreen(QWidget):
    """로그인. 비밀번호 없이 ID만 쓴다.
    - 새 ID 만들기: ID를 입력해 만든다(이미 있으면 "이미 있는 ID입니다").
    - 기존 ID로 시작하기: 목록에서 골라서 시작한다(직접 입력하지 않아 오타로 계정이 생기지 않는다).
    - 테스트 모드: 비밀번호(core/integration/config.py의 TEST_MODE_PASSWORD)가 맞으면 테스트 모드로 들어간다.
    - 시연 모드: 같은 비밀번호 칸에 DEMO_MODE_PASSWORD(기본 "0001")를 넣으면 시연 모드(테스트 모드의 모든 기능 + 시연용 문제은행)로 들어간다."""

    login_succeeded = pyqtSignal(str)  # user_id
    test_mode_requested = pyqtSignal()
    demo_mode_requested = pyqtSignal()

    def __init__(self, accounts: AccountRepository | None = None, parent=None):
        super().__init__(parent)
        self.accounts = accounts or AccountRepository()

        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(12)

        title = QLabel("AUDHAT")
        title.setAlignment(Qt.AlignHCenter)
        set_font(title, "title", True)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)

        outer.addWidget(self._caption("기존 ID로 시작하기"))
        self.id_combo = QComboBox()
        self.id_combo.setFixedWidth(260)
        outer.addWidget(self.id_combo, alignment=Qt.AlignHCenter)
        self.existing_button = QPushButton("기존 ID로 시작하기")
        self.existing_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.existing_button.setCursor(Qt.PointingHandCursor)
        self.existing_button.clicked.connect(self._on_existing_clicked)
        outer.addWidget(self.existing_button, alignment=Qt.AlignHCenter)

        outer.addWidget(self._caption("새 ID 만들기"))
        self.new_id_input = QLineEdit()
        self.new_id_input.setPlaceholderText("새 ID")
        self.new_id_input.setFixedWidth(260)
        self.new_id_input.setAlignment(Qt.AlignCenter)
        self.new_id_input.returnPressed.connect(self._on_create_clicked)
        outer.addWidget(self.new_id_input, alignment=Qt.AlignHCenter)
        self.create_button = QPushButton("새 ID 만들기")
        self.create_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.create_button.setCursor(Qt.PointingHandCursor)
        self.create_button.clicked.connect(self._on_create_clicked)
        outer.addWidget(self.create_button, alignment=Qt.AlignHCenter)

        self.error_label = QLabel("")
        self.error_label.setAlignment(Qt.AlignHCenter)
        self.error_label.setStyleSheet(f"color: {COLOR_ACCENT_SPEAK}; background: transparent; {css('caption')}")
        outer.addWidget(self.error_label)

        self.test_mode_button = QPushButton("테스트 모드")
        self.test_mode_button.setFlat(True)
        self.test_mode_button.setCursor(Qt.PointingHandCursor)
        self.test_mode_button.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; border: none; {css('caption')}")
        self.test_mode_button.clicked.connect(self._on_test_mode_clicked)
        outer.addWidget(self.test_mode_button, alignment=Qt.AlignHCenter)

        self.password_row = QWidget()
        row = QHBoxLayout(self.password_row)
        self.password_input = QLineEdit()
        self.password_input.setEchoMode(QLineEdit.Password)
        self.password_input.setPlaceholderText("테스트 모드 비밀번호")
        self.password_input.setFixedWidth(180)
        self.password_input.returnPressed.connect(self._on_password_submitted)
        self.password_ok_button = QPushButton("확인")
        self.password_ok_button.clicked.connect(self._on_password_submitted)
        row.addStretch(1)
        row.addWidget(self.password_input)
        row.addWidget(self.password_ok_button)
        row.addStretch(1)
        self.password_row.setVisible(False)
        outer.addWidget(self.password_row)

        self.password_error_label = QLabel("")
        self.password_error_label.setAlignment(Qt.AlignHCenter)
        self.password_error_label.setStyleSheet(f"color: {COLOR_ACCENT_SPEAK}; background: transparent; {css('caption')}")
        outer.addWidget(self.password_error_label)

        self.refresh()
        rescale_screen(self, "login")  # config.SCREEN_SCALE["login"]

    @staticmethod
    def _caption(text: str) -> QLabel:
        label = QLabel(text)
        label.setAlignment(Qt.AlignHCenter)
        label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; {css('caption')}")
        return label

    def refresh(self) -> None:
        """ID 목록을 다시 읽고, 화면을 처음 상태로 돌린다."""
        self.id_combo.clear()
        self.id_combo.addItems(self.accounts.list_ids())
        self.existing_button.setEnabled(self.id_combo.count() > 0)
        self.error_label.setText("")
        self.password_error_label.setText("")
        self.password_input.clear()
        self.password_row.setVisible(False)
        self.new_id_input.clear()

    def _on_existing_clicked(self) -> None:
        user_id = self.id_combo.currentText()
        if user_id:
            self.error_label.setText("")
            self.login_succeeded.emit(user_id)

    def _on_create_clicked(self) -> None:
        try:
            created = self.accounts.create(self.new_id_input.text())
        except AccountError as error:
            self.error_label.setText(str(error))
            return
        if not created:
            self.error_label.setText(DUPLICATE_ID_TEXT)
            return
        user_id = self.new_id_input.text().strip()
        self.error_label.setText("")
        self.login_succeeded.emit(user_id)

    def _on_test_mode_clicked(self) -> None:
        self.password_row.setVisible(True)
        self.password_error_label.setText("")
        self.password_input.setFocus()

    def _on_password_submitted(self) -> None:
        if self.password_input.text() == str(integration_config.TEST_MODE_PASSWORD):
            self.password_error_label.setText("")
            self.password_input.clear()
            self.password_row.setVisible(False)
            self.test_mode_requested.emit()
        elif self.password_input.text() == str(integration_config.DEMO_MODE_PASSWORD):
            self.password_error_label.setText("")
            self.password_input.clear()
            self.password_row.setVisible(False)
            self.demo_mode_requested.emit()
        else:
            self.password_error_label.setText(WRONG_PASSWORD_TEXT)
            self.password_input.clear()
