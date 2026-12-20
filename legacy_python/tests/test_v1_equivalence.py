"""지시키 누르기(v2)와 v1 청기백기의 채점이 같은 입력에서 완전히 같은지 확인한다. 이 테스트는 건너뛰지 않는다.

v1 폴더는 직접 돌리지 않는다. 테스트가 v1을 임시 폴더로 복사(읽기만 함)해 거기서 비교용 탐침을 돌리고, 끝나면 임시 복사본을 지운다.
 - v1 위치: 환경변수 AUDHAT_V1_DIR, 없으면 v2 폴더의 형제 폴더 'AUDHAT'.
 - 이미 만들어 둔 임시 복사본을 쓰려면 AUDHAT_V1_TEMP_COPY(이때는 지우지 않는다).
v1 폴더를 찾지 못하면 건너뛰지 않고 실패한다(FINAL CHECK에서 반드시 돌아야 한다).
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PROBE = ROOT / "tests" / "v1_equivalence_probe.py"
_IGNORE = shutil.ignore_patterns(".git", ".venv", ".venv-v2", "__pycache__", ".pytest_cache", "*.pyc")


def v1_dir() -> Path:
    return Path(os.environ.get("AUDHAT_V1_DIR") or ROOT.parent / "AUDHAT")


@pytest.fixture(scope="module")
def v1_copy():
    given = os.environ.get("AUDHAT_V1_TEMP_COPY")
    if given:
        yield Path(given)
        return
    src = v1_dir()
    assert src.is_dir() and src.resolve() != ROOT, f"v1 폴더를 찾지 못했다: {src} (AUDHAT_V1_DIR로 알려 주세요)"
    tmp = Path(tempfile.mkdtemp(prefix="audhat_v1_equiv_"))
    dest = tmp / "v1copy"
    try:
        shutil.copytree(src, dest, ignore=_IGNORE)
        yield dest
    finally:
        shutil.rmtree(tmp, ignore_errors=True)  # 임시 복사본은 항상 지운다


def _run(cwd: Path, logical: bool = False) -> dict:
    env = {**os.environ, **({"PROBE_LOGICAL_KEYS": "1"} if logical else {}), "QT_QPA_PLATFORM": "offscreen", "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1"}
    env.pop("AUDHAT_V1_TEMP_COPY", None)
    for key in ("AUDHAT_CONSTRUCT_WEIGHTS", "AUDHAT_CONFIG_DIR"):
        env.pop(key, None)
    proc = subprocess.run([sys.executable, "-I", str(PROBE)], cwd=str(cwd), env=env, capture_output=True, text=True, encoding="utf-8", timeout=300)
    assert proc.returncode == 0, proc.stderr[-2000:]
    return json.loads(proc.stdout)


def _rename(value):
    """v1 출력 속 활동 이름만 v2 이름으로 바꿔 비교한다(이름 바꾸기 외의 차이는 그대로 드러난다)."""
    return json.loads(json.dumps(value, ensure_ascii=False).replace("청기백기", "지시키 누르기"))


def test_the_probe_runs_in_v2_and_covers_many_inputs():
    result = _run(ROOT)
    assert result["pool_size"] > 100 and len(result["score_trial"]) == 180 and len(result["classify"]) == 360
    assert result["session"]["S"] is not None


def test_flag_key_scoring_is_identical_to_v1_flag_flag_scoring_for_the_same_inputs(v1_copy):
    v1 = _rename(_run(v1_copy))
    v2 = _run(ROOT)
    assert v1_copy.resolve() != ROOT and "AUDHAT_v2" not in str(v1_copy)  # 임시 복사본이어야 하고 v2 자신이 아니다
    assert v1["pool_size"] == v2["pool_size"]
    assert v1["score_trial"] == v2["score_trial"]
    assert v1["classify"] == v2["classify"]
    assert v1["session"]["S"] == v2["session"]["S"] and v1["session"]["B"] == v2["session"]["B"]
    assert v1["session"]["classifier"] == v2["session"]["classifier"]


def test_v2_with_pad_mapped_inputs_f_to_t_and_j_to_s_matches_v1_with_f_and_j_inputs(v1_copy):
    """[v2 승인된 변경] 입력 키 정체성만 바뀌었다: v1에 F/J를 넣은 결과 = v2에 t/s(F → t, J → s)를 넣은 결과(채점·정렬·분류 동일)."""
    v1 = _rename(_run(v1_copy))
    v2 = _run(ROOT, logical=True)
    assert v1["score_trial"] == v2["score_trial"] and v1["classify"] == v2["classify"]
    assert v1["session"]["S"] == v2["session"]["S"] and v1["session"]["classifier"] == v2["session"]["classifier"]
