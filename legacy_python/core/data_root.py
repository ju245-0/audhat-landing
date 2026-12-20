"""사용자 기록이 저장되는 data 폴더 위치(한 곳에서만 정한다).

환경변수 AUDHAT_DATA_DIR이 있으면 그 폴더를 쓴다(자동 테스트가 실제 data/ 폴더를 건드리지 않도록 conftest.py가 임시 폴더로 지정한다).
없으면 프로젝트의 data/ 폴더다. 문제은행·음원·manifest처럼 앱이 읽기만 하는 파일은 이 위치와 무관하게 항상 프로젝트의 data/에서 읽는다.
"""
import os
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
PROJECT_DATA_DIR = REPO_ROOT / "data"
DATA_ROOT = Path(os.environ["AUDHAT_DATA_DIR"]) if os.environ.get("AUDHAT_DATA_DIR") else PROJECT_DATA_DIR
