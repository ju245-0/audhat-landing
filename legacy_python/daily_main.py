from core.runtime_env import prepare_environment

ENVIRONMENT = prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication

from speech.qwen_stt import QwenSTT
from speech.qwen_streaming_stt import QwenStreamingSTT
from speech.service import default_service
from ui.typography import apply_app_default_font, enable_high_dpi
from ui.daily_flow.daily_flow_controller import DailyFlowController

KEY_HELP = ("QWEN_API_KEY를 찾지 못했습니다. 받아 말하기는 건너뜁니다. 다음 중 하나로 지정하세요: (1) 프로젝트 폴더의 .env 파일에 한 줄 `QWEN_API_KEY=키`, "
            "(2) Windows 사용자 환경변수 QWEN_API_KEY.")


def build_stt():
    """STT를 만든다. 실패하면 (None, 이유) - STT가 필요한 받아 말하기만 건너뛰고 나머지 활동은 그대로 한다."""
    try:
        return QwenStreamingSTT(QwenSTT()), None
    except RuntimeError as error:
        return None, KEY_HELP if "QWEN_API_KEY" in str(error) else str(error)
    except Exception as error:  # noqa: BLE001 - 라이브러리(openai 등) 문제도 이유를 보여준다
        return None, f"STT를 준비하지 못했습니다: {type(error).__name__}: {error}"


def main():
    enable_high_dpi()  # QApplication보다 먼저
    app = QApplication(sys.argv)
    apply_app_default_font(app)  # 글씨 크기는 core/integration/config.py의 UI_FONT에서만 정한다
    stt, reason = build_stt()
    if reason:
        print(f"[audhat] {reason}", file=sys.stderr)
    speech = default_service()  # 모든 음성(시스템 안내 + 활동 자극)이 이 공통 TTS 모듈을 거친다
    window = DailyFlowController(tts=speech.view("system"), stt=stt, speech=speech)
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
