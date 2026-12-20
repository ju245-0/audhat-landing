import hashlib
import json
from pathlib import Path
from typing import Optional

from core.data_root import DATA_ROOT

ACCOUNTS_PATH = DATA_ROOT / "accounts.json"


def _hash_password(password: str) -> str:
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def _load_accounts(path: Path = ACCOUNTS_PATH) -> dict[str, str]:
    if not path.exists():
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _save_accounts(accounts: dict[str, str], path: Path = ACCOUNTS_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(accounts, f, ensure_ascii=False, indent=2)


def create_account(user_id: str, password: str, path: Path = ACCOUNTS_PATH) -> bool:
    """계정을 새로 만든다. 이미 존재하는 user_id면 False를 반환한다."""
    accounts = _load_accounts(path)
    if user_id in accounts:
        return False
    accounts[user_id] = _hash_password(password)
    _save_accounts(accounts, path)
    return True


def verify_login(user_id: str, password: str, path: Path = ACCOUNTS_PATH) -> bool:
    accounts = _load_accounts(path)
    stored_hash = accounts.get(user_id)
    if stored_hash is None:
        return False
    return stored_hash == _hash_password(password)


def account_exists(user_id: str, path: Path = ACCOUNTS_PATH) -> bool:
    return user_id in _load_accounts(path)
