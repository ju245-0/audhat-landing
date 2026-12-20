"""기록 저장(검증) 화면 실행: python scoring_check_main.py --dev  (또는 AUDHAT_DEV=1). 개발 모드가 아니면 열리지 않는다."""
from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from core.scoring.dev_check import is_dev_mode
from ui.typography import enable_high_dpi
from ui.dev.scoring_check_window import DEV_ONLY_TEXT, ScoringCheckWindow


def main():
    enable_high_dpi()
    app = QApplication(sys.argv)
    if not is_dev_mode():
        QMessageBox.information(None, "AUDHAT", DEV_ONLY_TEXT)
        sys.exit(0)
    window = ScoringCheckWindow()
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
