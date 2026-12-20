from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication

from ui.counselor.account_browser import CounselorHome
from ui.scaled_window import scaled
from ui.typography import apply_app_default_font, enable_high_dpi


def main():
    """상담가 모드(일반 기록 + 테스트 기록 + 시연 기록 탭). 시작하면 전체 계정 ID 목록부터 보여 준다."""
    enable_high_dpi()  # QApplication보다 먼저
    app = QApplication(sys.argv)
    apply_app_default_font(app)
    window = scaled(CounselorHome(), "counselor")  # 창 전체를 config.SCREEN_SCALE["counselor"] 비율로(1.0이면 그대로)
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
