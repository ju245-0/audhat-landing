"""pytest 공통 설정: 프로젝트 루트와 tests/를 import 경로에 둔다. PyQt5는 슬롯 안의 처리되지 않은 예외가 있으면 프로세스를 바로
종료(qFatal)시키므로, 테스트 중에는 예외를 출력만 하고 계속해서 어디서 실패했는지 보이게 한다."""
import atexit
import os
import shutil
import sys
import tempfile
import traceback

# 테스트가 만드는 계정·세션·일일 기록은 실제 data/가 아니라 임시 폴더에 쓴다(core 모듈이 import되기 전에 지정해야 한다).
_TEST_DATA_DIR = tempfile.mkdtemp(prefix="audhat_test_data_")
os.environ["AUDHAT_DATA_DIR"] = _TEST_DATA_DIR
atexit.register(shutil.rmtree, _TEST_DATA_DIR, ignore_errors=True)

sys.excepthook = lambda kind, value, tb: traceback.print_exception(kind, value, tb)



import pytest  # noqa: E402

V1_LIKE_WEIGHTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tests", "fixtures", "v1_like_construct_weights.json")


@pytest.fixture
def v1_like_weights(monkeypatch, request):
    """테스트 전용: v1의 요소 가중치를 v2 요소 id로 옮긴 0이 아닌 값을 쓴다. 실제 config/construct_weights.json은 전부 0이고 이 fixture는 환경변수로만 바꾼다.
    테스트 파일이 import 때 만든 모듈 변수 CFG가 있으면 이 가중치로 다시 읽어 바꿔 준다(테스트가 끝나면 원래대로)."""
    monkeypatch.setenv("AUDHAT_CONSTRUCT_WEIGHTS", V1_LIKE_WEIGHTS)
    module = getattr(request, "module", None)
    if module is not None and isinstance(getattr(module, "CFG", None), dict):
        from core.scoring.engine import load_config

        monkeypatch.setattr(module, "CFG", load_config())
    if module is not None and hasattr(module, "JS"):
        from core.scoring.js_engine import js_engine

        monkeypatch.setattr(module, "JS", js_engine())
    return V1_LIKE_WEIGHTS
