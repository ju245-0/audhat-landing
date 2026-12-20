"""실행 환경 준비: 앱 진입점(daily_main.py 등)이 PyQt5를 쓰기 전에 가장 먼저 부른다.

1. Qt 플랫폼 플러그인 경로 지정 -- 'Could not find the Qt platform plugin "windows" in ""' 오류 방지.
   PyQt5 패키지 안의 Qt5/plugins(없으면 Qt/plugins)에서 qwindows.dll이 있는 폴더를 찾아
   QT_QPA_PLATFORM_PLUGIN_PATH / QT_PLUGIN_PATH에 스스로 지정한다. 이미 올바르게 지정돼 있으면 건드리지 않는다.
2. QWEN_API_KEY 찾기 -- 프로세스 환경변수에 없으면 프로젝트의 .env, 그다음 Windows 사용자 환경변수(레지스트리)에서 읽는다.
   (터미널/IDE를 연 뒤에 환경변수를 등록하면 그 프로세스에는 반영되지 않아서 STT가 "키 없음"으로 실패하던 문제 대응)
키 값은 로그나 화면에 출력하지 않는다.
"""
from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PLATFORM_DLL = "qwindows.dll"
API_KEY_NAME = "QWEN_API_KEY"


def _platform_dirs() -> list[Path]:
    """PyQt5 패키지 안에서 Qt 플랫폼 플러그인(qwindows.dll)이 들어 있는 폴더 후보."""
    spec = importlib.util.find_spec("PyQt5")
    roots = [Path(p) for p in (spec.submodule_search_locations or [])] if spec else []
    roots += [Path(p) / "PyQt5" for p in sys.path if p and (Path(p) / "PyQt5").is_dir()]
    out: list[Path] = []
    for root in roots:
        for sub in ("Qt5", "Qt"):
            candidate = root / sub / "plugins" / "platforms"
            if (candidate / PLATFORM_DLL).is_file() and candidate not in out:
                out.append(candidate)
    return out


def configure_qt_plugins(env=None) -> str | None:
    """QT_QPA_PLATFORM_PLUGIN_PATH를 올바른 폴더로 맞춘다. 지정한 경로(또는 이미 올바른 경로)를 돌려주고, 못 찾으면 None."""
    env = os.environ if env is None else env
    current = env.get("QT_QPA_PLATFORM_PLUGIN_PATH")
    if current and (Path(current) / PLATFORM_DLL).is_file():
        return current  # 이미 올바르게 지정돼 있다
    found = _platform_dirs()
    if not found:
        return None
    platforms = found[0]
    env["QT_QPA_PLATFORM_PLUGIN_PATH"] = str(platforms)
    env["QT_PLUGIN_PATH"] = str(platforms.parent)
    bin_dir = platforms.parent.parent / "bin"
    if bin_dir.is_dir() and hasattr(os, "add_dll_directory"):  # Qt DLL을 못 찾는 경우(Python 3.8+ 윈도우)도 함께 막는다
        try:
            os.add_dll_directory(str(bin_dir))
        except OSError:
            pass
    return str(platforms)


def _read_dotenv(path: Path, name: str) -> str | None:
    if not path.is_file():
        return None
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, _, value = line.partition("=")
            if key.strip() == name:
                return value.strip().strip('"').strip("'") or None
    return None


def _read_windows_user_env(name: str) -> str | None:
    if sys.platform != "win32":
        return None
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as key:
            value, _kind = winreg.QueryValueEx(key, name)
            return str(value) or None
    except (OSError, ImportError):
        return None


def ensure_api_key(env=None, name: str = API_KEY_NAME, dotenv_path: Path | None = None) -> str | None:
    """키가 프로세스 환경변수에 없으면 .env, Windows 사용자 환경변수 순으로 찾아 넣는다. 출처 이름만 돌려준다(값은 돌려주지 않는다)."""
    env = os.environ if env is None else env
    if env.get(name):
        return "process"
    for source, value in ((".env", _read_dotenv(dotenv_path or REPO_ROOT / ".env", name)), ("windows-user", _read_windows_user_env(name))):
        if value:
            env[name] = value
            return source
    return None


def prepare_environment() -> dict:
    """진입점에서 가장 먼저 부른다. 무엇을 했는지(값 제외)를 돌려준다."""
    return {"qt_plugin_path": configure_qt_plugins(), "qwen_key_source": ensure_api_key()}
