"""매 단계 끝의 FINAL CHECK를 한 번에 돌린다.

  python scripts/final_check.py            # 전부
  python scripts/final_check.py --skip-v1-suite   # v1 자체 테스트(임시 환경 만들기, 오래 걸림)만 건너뜀

 1) v2 전체 테스트(지시키 누르기 = v1 청기백기 동일성 테스트 포함: 임시 복사본을 자동으로 만들고 지운다. 건너뛰지 않는다)
 2) v1 해시 비교: 폴더 바깥의 기준선 목록과 비교해 변경/추가/삭제 0개인지
 3) v1 실행 확인: v1을 임시 폴더로 복사하고 임시 가상환경을 만들어 v1 자체 테스트를 돌린 뒤 둘 다 지운다
v1 폴더 안에서는 아무것도 실행하지 않는다(읽기만 한다). 결과 요약을 마지막에 출력한다.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
V1 = Path(os.environ.get("AUDHAT_V1_DIR") or ROOT.parent / "AUDHAT")
BASELINE = Path(os.environ.get("AUDHAT_V1_HASHES") or ROOT.parent / "AUDHAT_v1_hashes_20261112_after_tag.tsv")
V2_PY = ROOT / ".venv-v2" / "Scripts" / "python.exe"
PYTHON = str(V2_PY) if V2_PY.exists() else sys.executable


def run(cmd, cwd, env_extra=None, timeout=3600):
    env = {**os.environ, "QT_QPA_PLATFORM": "offscreen", "PYTHONDONTWRITEBYTECODE": "1", **(env_extra or {})}
    return subprocess.run(cmd, cwd=str(cwd), env=env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout)


def tail(text: str, n: int = 3) -> str:
    return " | ".join([line for line in text.strip().splitlines() if line.strip()][-n:])


def v2_tests() -> tuple[bool, str]:
    p = run([PYTHON, "-m", "pytest", "-q", "-p", "no:cacheprovider"], ROOT)
    return p.returncode == 0, tail(p.stdout)


def v1_hashes() -> tuple[bool, str]:
    expected = {}
    for line in BASELINE.read_text(encoding="utf-8-sig").splitlines():
        parts = line.split("\t")
        if len(parts) >= 3:
            expected[parts[0]] = parts[2].upper()
    changed = added = 0
    seen = set()
    for path in V1.rglob("*"):
        if path.is_file():
            rel = str(path.relative_to(V1))
            seen.add(rel)
            if rel not in expected:
                added += 1
            elif hashlib.sha256(path.read_bytes()).hexdigest().upper() != expected[rel]:
                changed += 1
    deleted = len(set(expected) - seen)
    return changed == added == deleted == 0, f"변경 {changed} / 추가 {added} / 삭제 {deleted} (파일 {len(seen)}개)"


def v1_suite() -> tuple[bool, str]:
    tmp = Path(tempfile.mkdtemp(prefix="audhat_v1_suite_"))
    try:
        copy = tmp / "v1copy"
        shutil.copytree(V1, copy, ignore=shutil.ignore_patterns(".git", ".venv", "__pycache__", ".pytest_cache"))
        env_dir = tmp / "venv"
        r = run([sys.executable, "-m", "venv", str(env_dir)], tmp)
        if r.returncode:
            return False, "임시 가상환경 생성 실패: " + tail(r.stderr)
        py = env_dir / "Scripts" / "python.exe"
        r = run([str(py), "-m", "pip", "install", "-q", "-r", "requirements.txt", "pytest"], copy)
        if r.returncode:
            return False, "의존성 설치 실패: " + tail(r.stderr)
        p = run([str(py), "-m", "pytest", "-q", "-p", "no:cacheprovider"], copy)
        return p.returncode == 0, "v1 자체 테스트(임시 복사본): " + tail(p.stdout, 1)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-v1-suite", action="store_true")
    args = ap.parse_args()
    steps = [("1) v2 테스트", v2_tests), ("2) v1 해시", v1_hashes)]
    if not args.skip_v1_suite:
        steps.append(("3) v1 실행(임시 복사본·임시 환경)", v1_suite))
    ok_all = True
    for name, fn in steps:
        ok, msg = fn()
        ok_all &= ok
        print(f"[{'OK' if ok else 'FAIL'}] {name}: {msg}", flush=True)
    return 0 if ok_all else 1


if __name__ == "__main__":
    sys.exit(main())
