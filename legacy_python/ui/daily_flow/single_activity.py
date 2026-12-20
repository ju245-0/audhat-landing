"""활동 하나만 하루 흐름과 같은 화면 흐름으로 실행하는 공통 진입점(*_main.py가 쓴다)."""
import sys

from PyQt5.QtWidgets import QApplication

from speech.service import default_service
from ui.typography import apply_app_default_font, enable_high_dpi


def _arg(name: str, default: str) -> str:
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv and sys.argv.index(name) + 1 < len(sys.argv) else default


def run_single(activity_id: str) -> None:
    from ui.daily_flow.daily_flow_controller import DailyFlowController

    enable_high_dpi()  # QApplication보다 먼저
    app = QApplication(sys.argv)
    apply_app_default_font(app)
    stt = None
    if activity_id == "dictation":
        from daily_main import build_stt

        stt, reason = build_stt()
        if stt is None:
            print(f"[audhat] {reason}", file=sys.stderr)
    speech = default_service()
    window = DailyFlowController(tts=speech.view("system"), stt=stt, speech=speech)
    window.show()
    window.start_single(activity_id, user_id=_arg("--user", "local_user"))
    sys.exit(app.exec_())
