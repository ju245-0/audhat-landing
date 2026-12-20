"""모양 방향 바꾸기 단독 실행(점검용): python shape_direction_switch_main.py [--user local_user]

하루 흐름과 같은 공통 화면 흐름(시작 화면 -> 안내 -> 블록 -> 종료 안내 -> 참여도 평가 -> 오늘의 활동 평가 -> 결과)으로 이 활동 하나만 실행한다.
"""
from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

from ui.daily_flow.single_activity import run_single


if __name__ == "__main__":
    run_single("shape_direction_switch")
