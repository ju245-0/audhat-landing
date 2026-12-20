"""audhat_engine.js를 QJSEngine으로 실행하는 테스트 도우미. 구현은 core.scoring.js_engine에 있다."""
from core.scoring.js_engine import JsEngine, diff, js_engine, normalize  # noqa: F401


def assert_same(python_value, js_value, path="$", rel=1e-9):
    differences = diff(python_value, js_value, path, rel)
    assert not differences, "; ".join(differences[:5])
