"""요소 점수 = 정규화한 지표값의 가중 평균. 가중치는 config/construct_weights.json의 '지표 칸'(indicator:<id>)이고 값이 없는 지표는 빠진다.

상태(status):
  unset    그 요소의 모든 칸 가중치가 0 → 점수 대신 "가중치 미설정" (0점도, 0으로 나누기도 아니다)
  no_data  가중치가 있는 칸은 있지만 이번 기간에 값이 있는 칸이 없음 → "자료 부족"
  ok       점수(0~100, 높을수록 좋음)
작업기억 라벨(음운 루프 등)은 점수에 쓰지 않는다. 화면이 지표를 라벨별로 묶어 보여 주는 데만 쓴다.
"""
from __future__ import annotations

from core.constructs import elements as _elements
from core.constructs import matrix as _matrix
from core.constructs.normalize import load_normalization, normalize


def _indicator_meta(catalog: dict, activity_id: str) -> dict[str, dict]:
    entry = catalog["activities"].get(activity_id, {})
    return {i["id"]: i for i in list(entry.get("indicators", [])) + list(catalog.get("common_indicators", []))}


def element_scores(indicators: dict[str, dict], cfg: dict | None = None, matrix: dict | None = None, catalog: dict | None = None,
                   normalization: dict | None = None) -> dict[str, dict]:
    """indicators = {활동 id(카탈로그): {지표 id: 값}}. 반환: {요소 id: {"status", "score", "weight_total", "used": [...]}}."""
    catalog = catalog or _matrix.load_catalog()
    matrix = matrix if matrix is not None else _matrix.load_matrix(cfg)
    normalization = normalization or load_normalization()
    out: dict[str, dict] = {}
    for eid in _elements.element_ids():
        total_all = sum(abs(row.get(eid, 0)) for cells in matrix.values() for row in cells.values())
        if total_all == 0:
            out[eid] = {"status": "unset", "score": None, "weight_total": 0.0, "used": []}
            continue
        num = den = 0.0
        used = []
        for aid, cells in matrix.items():
            meta = _indicator_meta(catalog, aid)
            for key, row in cells.items():
                weight = row.get(eid, 0)
                if not weight or not key.startswith("indicator:"):
                    continue
                ind_id = key.split(":", 1)[1]
                value = (indicators.get(aid) or {}).get(ind_id)
                norm = None if ind_id not in meta else normalize(aid, meta[ind_id], value, normalization)
                if norm is None:
                    continue
                num += weight * norm
                den += weight
                used.append({"activity_id": aid, "indicator": ind_id, "weight": weight, "value": value, "normalized": norm})
        out[eid] = ({"status": "no_data", "score": None, "weight_total": 0.0, "used": []} if den == 0
                    else {"status": "ok", "score": num / den, "weight_total": den, "used": used})
    return out
