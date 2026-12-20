"""계정(ID만). 비밀번호는 아직 쓰지 않는다.

data/accounts.json 형식:
  {"version": 2, "accounts": {"<id>": {"created_at": "...", "password_hash": null}}}
- password_hash 자리는 나중에 비밀번호 기능을 붙일 때 쓴다(지금은 항상 null이고 읽지도 않는다).
- 예전 형식({"<id>": "<sha256>"})이면 ID만 살리고 해시는 버린다(다음에 저장할 때 새 형식으로 바뀐다).
- 계정 목록 = accounts.json의 ID + 계정 기록 폴더(data/<id>/)가 이미 있는 ID(예: local_user).
  계정 기록 폴더 = plans/, flow/ 또는 날짜 폴더(YYYY-MM-DD)가 들어 있는 폴더. 문제은행·음원·활동 폴더처럼 계정이 아닌 폴더는
  폴더 이름으로 추측하지 않고 이 기준으로 걸러내며, accounts.json에 잘못 들어간 그런 이름도 목록에서 뺀다.
"""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from core.integration.storage import DATA_DIR, RESERVED_USER_IDS, StorageError, _DATE, _SAFE, _write_json

ACCOUNTS_FILE = "accounts.json"
NON_USER_FOLDERS = RESERVED_USER_IDS | {"test_mode", "demo_mode", "__pycache__", "daily", "question_bank.d", "audio_packs"}
_RECORD_MARKERS = ("plans", "flow")  # 계정 폴더 안에만 있는 하위 폴더(날짜 폴더 YYYY-MM-DD도 같은 표지)


class AccountError(ValueError):
    pass


class AccountRepository:
    def __init__(self, data_dir: Path = DATA_DIR):
        self.data_dir = Path(data_dir)
        self.path = self.data_dir / ACCOUNTS_FILE

    # --- 읽기
    def _read(self) -> dict:
        if not self.path.exists():
            return {}
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}
        if isinstance(raw, dict) and isinstance(raw.get("accounts"), dict):
            return {str(k): (v if isinstance(v, dict) else {}) for k, v in raw["accounts"].items()}
        if isinstance(raw, dict):  # 예전 형식: {id: sha256}. ID만 살린다.
            return {str(k): {} for k in raw}
        return {}

    def _folder_ids(self) -> list[str]:
        if not self.data_dir.is_dir():
            return []
        ids = []
        for child in self.data_dir.iterdir():
            if (child.is_dir() and child.name not in NON_USER_FOLDERS and not child.name.startswith((".", "_"))
                    and _SAFE.fullmatch(child.name) and self._is_record_folder(child)):
                ids.append(child.name)
        return ids

    @staticmethod
    def _is_record_folder(folder: Path) -> bool:
        try:
            return any((sub.is_dir() and (sub.name in _RECORD_MARKERS or _DATE.fullmatch(sub.name))) for sub in folder.iterdir())
        except OSError:
            return False

    def list_ids(self) -> list[str]:
        registered = {i for i in self._read() if i not in NON_USER_FOLDERS and _SAFE.fullmatch(i)}
        return sorted(registered | set(self._folder_ids()))

    def exists(self, user_id: str) -> bool:
        return user_id in self.list_ids()

    # --- 쓰기
    @staticmethod
    def validate_id(user_id: str) -> str:
        user_id = (user_id or "").strip()
        if not user_id:
            raise AccountError("ID를 입력해 주세요.")
        if not _SAFE.fullmatch(user_id) or user_id in (".", "..") or user_id in NON_USER_FOLDERS:
            raise AccountError("ID에는 한글, 영문, 숫자, _ . - 만 쓸 수 있어요.")
        return user_id

    def create(self, user_id: str) -> bool:
        """새 ID를 만든다. 이미 있으면 False. 형식이 잘못되면 AccountError."""
        user_id = self.validate_id(user_id)
        if self.exists(user_id):
            return False
        accounts = self._read()
        # 폴더로만 있던 ID도 목록에 남도록 함께 기록한다
        for existing in self._folder_ids():
            accounts.setdefault(existing, {})
        accounts[user_id] = {"created_at": datetime.now().isoformat(timespec="seconds"), "password_hash": None}
        try:
            _write_json(self.path, {"version": 2, "accounts": accounts})
        except StorageError as error:
            raise AccountError(str(error)) from error
        return True
