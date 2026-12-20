"""실행 환경 준비: Qt 플랫폼 플러그인 경로 자동 지정과 QWEN_API_KEY 찾기."""
from pathlib import Path

import pytest

from core import runtime_env


def test_qt_plugin_path_is_found_and_set_when_missing_or_wrong():
    env = {}
    found = runtime_env.configure_qt_plugins(env)
    assert found and (Path(found) / "qwindows.dll").is_file()
    assert env["QT_QPA_PLATFORM_PLUGIN_PATH"] == found and Path(env["QT_PLUGIN_PATH"]) == Path(found).parent
    wrong = {"QT_QPA_PLATFORM_PLUGIN_PATH": r"C:\does\not\exist"}
    assert runtime_env.configure_qt_plugins(wrong) == found  # 잘못된 경로는 올바른 경로로 바꾼다
    good = {"QT_QPA_PLATFORM_PLUGIN_PATH": found}
    assert runtime_env.configure_qt_plugins(good) == found and "QT_PLUGIN_PATH" not in good  # 올바르면 건드리지 않는다


def test_api_key_order_is_process_then_dotenv_then_windows_user_env(tmp_path, monkeypatch):
    dotenv = tmp_path / ".env"
    dotenv.write_text('# 주석\nOTHER=1\nQWEN_API_KEY="from-dotenv"\n', encoding="utf-8")
    monkeypatch.setattr(runtime_env, "_read_windows_user_env", lambda name: "from-registry")
    env = {"QWEN_API_KEY": "from-process"}
    assert runtime_env.ensure_api_key(env, dotenv_path=dotenv) == "process" and env["QWEN_API_KEY"] == "from-process"
    env = {}
    assert runtime_env.ensure_api_key(env, dotenv_path=dotenv) == ".env" and env["QWEN_API_KEY"] == "from-dotenv"
    env = {}
    assert runtime_env.ensure_api_key(env, dotenv_path=tmp_path / "none.env") == "windows-user" and env["QWEN_API_KEY"] == "from-registry"
    monkeypatch.setattr(runtime_env, "_read_windows_user_env", lambda name: None)
    env = {}
    assert runtime_env.ensure_api_key(env, dotenv_path=tmp_path / "none.env") is None and "QWEN_API_KEY" not in env


def test_every_entry_script_prepares_the_environment_before_importing_pyqt():
    root = Path(__file__).resolve().parents[1]
    for name in ("daily_main.py", "counselor_main.py", "song_word_main.py", "dictation_main.py", "recall_answer_main.py", "voice_reaction_main.py",
                 "instruction_key_main.py", "scoring_check_main.py"):
        text = (root / name).read_text(encoding="utf-8")
        assert "prepare_environment()" in text or "ENVIRONMENT = prepare_environment()" in text, name
        first_gui_import = min(i for i in (text.find("from PyQt5"), text.find("from ui.")) if i >= 0)
        assert text.index("prepare_environment") < first_gui_import, name  # PyQt5(또는 PyQt5를 쓰는 ui 모듈)를 쓰기 전에 부른다
        compile(text, name, "exec")  # 문법 오류 없음


def test_daily_main_explains_why_stt_is_unavailable(monkeypatch):
    import daily_main

    monkeypatch.setattr(daily_main, "QwenSTT", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("환경 변수 QWEN_API_KEY 가 설정되어 있지 않습니다.")))
    stt, reason = daily_main.build_stt()
    assert stt is None and ".env" in reason and "QWEN_API_KEY" in reason
    monkeypatch.setattr(daily_main, "QwenSTT", lambda *a, **k: (_ for _ in ()).throw(ImportError("openai")))
    stt, reason = daily_main.build_stt()
    assert stt is None and "ImportError" in reason
