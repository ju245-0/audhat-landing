"""가중치 행렬: (활동의 지표·오류 유형) x (요소 6개). 값은 config/construct_weights.json에서만 바꾼다.

- 행렬의 칸은 활동 목록(config/activity_indicators.json + audhat_config.yaml의 오류 유형) x 요소 목록에서 자동으로 만든다.
  새 활동·지표·오류 유형이 생기면 build_skeleton()에 자동으로 들어오고 값은 0이다. sync()가 파일에 빠진 칸만 0으로 채운다(기존 값은 건드리지 않는다).
- 작업기억 라벨(음운 루프 등)은 행렬에 넣지 않는다(지표 라벨, 점수 없음).
- 칸 키: "error:<코드>[:속성]" 또는 "indicator:<id>". 활동 키는 audhat_config.yaml의 활동 id(voice_react, song_word, flag_game ...).
- 전체 가중치가 0인 요소는 점수 대신 "가중치 미설정"으로 표시한다(element_is_unset).
"""
from __future__ import annotations

import json
import os
from pathlib import Path

from core.constructs import elements as _elements

WEIGHTS_ENV = "AUDHAT_CONSTRUCT_WEIGHTS"
ACTIVITY_INDICATORS_ENV = "AUDHAT_ACTIVITY_INDICATORS"


def weights_path() -> Path:
    return Path(os.environ.get(WEIGHTS_ENV) or _elements.CONFIG_DIR / "construct_weights.json")


def indicators_path() -> Path:
    return Path(os.environ.get(ACTIVITY_INDICATORS_ENV) or _elements.CONFIG_DIR / "activity_indicators.json")


def load_catalog(path: str | Path | None = None) -> dict:
    return json.loads(Path(path or indicators_path()).read_text(encoding="utf-8"))


def cell_keys(cfg: dict, activity_id: str, catalog: dict | None = None) -> list[str]:
    """한 활동의 칸 키 목록: 오류 유형(오류 변형 포함) -> 지표(공통 지표 포함)."""
    catalog = catalog or load_catalog()
    act = cfg["activities"].get(activity_id, {})  # 채점 yaml에 아직 없는 새 활동도 지표 목록만으로 칸을 만든다
    entry = catalog["activities"][activity_id]
    codes = list(act.get("error_types", [])) + list(entry.get("extra_error_types", [])) + list(entry.get("error_variants", []))
    keys = [f"error:{code}" for code in codes]
    keys += [f"indicator:{i['id']}" for i in entry["indicators"]] + [f"indicator:{i['id']}" for i in catalog.get("common_indicators", [])]
    seen, out = set(), []
    for key in keys:
        if key not in seen:
            seen.add(key)
            out.append(key)
    return out


def build_skeleton(cfg: dict, catalog: dict | None = None, constructs: dict | None = None) -> dict:
    """모든 칸이 0인 행렬: {활동: {칸 키: {요소 id: 0}}}."""
    catalog = catalog or load_catalog()
    ids = _elements.element_ids(constructs)
    return {aid: {key: {e: 0 for e in ids} for key in cell_keys(cfg, aid, catalog)} for aid in catalog["activities"]}


def _read_stored(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8")).get("weights", {}) if path.exists() else {}


def sync(cfg: dict, path: str | Path | None = None, catalog: dict | None = None) -> dict:
    """파일에 빠진 칸을 0으로 채워 저장한다. 이미 있는 값은 그대로 두고, 목록에서 사라진 칸은 지우지 않는다. 새로 채운 값 수를 돌려준다."""
    p = Path(path or weights_path())
    weights = _read_stored(p)
    added = 0
    for aid, cells in build_skeleton(cfg, catalog).items():
        mine = weights.setdefault(aid, {})
        for key, row in cells.items():
            have = mine.setdefault(key, {})
            for e, v in row.items():
                if e not in have:
                    have[e] = v
                    added += 1
    out = {"_comment": "v2 가중치 행렬. 값은 전부 0(확정 전). 0을 실제 값으로 바꾸는 일은 이 파일만 고치면 된다. 빠진 칸은 python -m core.constructs.matrix --sync 로 0으로 채운다.",
           "version": 1, "elements": _elements.element_ids(), "weights": weights}
    p.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    return {"added": added}


def load_matrix(cfg: dict | None = None, path: str | Path | None = None) -> dict:
    """파일 값 위에 빠진 칸을 0으로 채운 완전한 행렬. cfg가 없으면 파일에 있는 칸만 돌려준다."""
    stored = _read_stored(Path(path or weights_path()))
    ids = _elements.element_ids()
    merged = build_skeleton(cfg) if cfg is not None else {}
    for aid, cells in stored.items():
        for key, row in cells.items():
            target = merged.setdefault(aid, {}).setdefault(key, {e: 0 for e in ids})
            for e in ids:
                if e in row:
                    target[e] = row[e]
    return merged


def missing_cells(cfg: dict, path: str | Path | None = None) -> list[str]:
    """파일에 없는 칸(= 자동 0으로만 존재하는 칸). 비어 있어야 정상."""
    stored = _read_stored(Path(path or weights_path()))
    ids = _elements.element_ids()
    out = []
    for aid, cells in build_skeleton(cfg).items():
        for key in cells:
            row = stored.get(aid, {}).get(key)
            out += [f"{aid}/{key}/{e}" for e in ids if row is None or e not in row]
    return out


def element_total(matrix: dict, element_id: str) -> float:
    return sum(abs(row.get(element_id, 0) or 0) for cells in matrix.values() for row in cells.values())


def element_is_unset(element_id: str, matrix: dict | None = None, cfg: dict | None = None) -> bool:
    """이 요소의 가중치가 전 활동·전 칸에서 0이면 True -> 화면은 점수 대신 "가중치 미설정"을 보인다."""
    matrix = matrix if matrix is not None else load_matrix(cfg)
    return element_total(matrix, element_id) == 0


def unset_elements(matrix: dict | None = None, cfg: dict | None = None) -> list[str]:
    matrix = matrix if matrix is not None else load_matrix(cfg)
    return [e for e in _elements.element_ids() if element_is_unset(e, matrix)]


def error_rows(matrix: dict, activity_id: str) -> dict:
    """엔진용: 활동의 오류 칸만 {코드[:속성]: {요소: 값}}으로 (v1 act["weights"] 모양)."""
    return {key[len("error:"):]: dict(row) for key, row in matrix.get(activity_id, {}).items() if key.startswith("error:")}


def inject(cfg: dict) -> dict:
    """engine.load_config가 부른다: yaml에는 없는 elements와 활동별 weights를 config 파일에서 채운다. cfg를 그대로 돌려준다."""
    constructs = _elements.load_constructs()
    cfg["elements"] = {e["id"]: {"name": e["name"], "weighted": True, "tier": e["tier"], "category": e.get("category")}
                       for e in constructs["elements"]}
    matrix = load_matrix(cfg)
    for aid, act in cfg["activities"].items():
        rows = error_rows(matrix, aid)
        # 엔진이 쓰는 행: 점수에 들어가는 오류 유형만(in_score false는 가중치 행이 필요 없다)
        act["weights"] = {k: v for k, v in rows.items() if cfg["error_types"].get(k.split(":")[0], {}).get("in_score")}
    return cfg


if __name__ == "__main__":
    import sys

    from core.scoring import yaml_compat
    from core.scoring.engine import config_path

    raw = yaml_compat.load_file(config_path())
    if "--sync" in sys.argv:
        print(sync(raw))
    else:
        gaps = missing_cells(raw)
        print("빠진 칸:", len(gaps))
        sys.exit(1 if gaps else 0)
