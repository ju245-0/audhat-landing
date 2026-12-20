"""'가중치 현황': 요소마다 연결된 모든 (활동, 지표 또는 오류 유형)과 현재 가중치를 모아서 보여 주기 위한 자료. 매핑 파일이 단일 출처다."""
from __future__ import annotations

from core.constructs import elements as _elements
from core.constructs import matrix as _matrix

UNLABELED = "미분류"


def _label_names() -> dict[str, str]:
    return {x["id"]: x["name"] for x in _elements.wm_labels()}


def weights_overview(cfg: dict | None = None, matrix: dict | None = None, catalog: dict | None = None) -> list[dict]:
    """요소 순서대로 [{id, name, tier, tier_label, category, all_zero, cells: [{activity_id, activity_label, kind, id, label, weight, wm_label}]}].
    청각적 작업기억력 칸은 wm_label(음운 루프 등, 라벨이 없으면 '미분류')을 달고 있다. 라벨은 요소가 아니며 점수에 쓰이지 않는다."""
    catalog = catalog or _matrix.load_catalog()
    matrix = matrix if matrix is not None else _matrix.load_matrix(cfg)
    constructs = _elements.load_constructs()
    assignments = constructs.get("wm_label_assignments") or {}
    names = _label_names()
    result = []
    for e in constructs["elements"]:
        eid = e["id"]
        cells = []
        for aid, rows in matrix.items():
            entry = catalog["activities"].get(aid, {})
            label_of = {i["id"]: i["label"] for i in list(entry.get("indicators", [])) + list(catalog.get("common_indicators", []))}
            for key, row in rows.items():
                kind, _, ident = key.partition(":")
                label = names.get(assignments.get(f"{aid}/{key}"), UNLABELED) if eid == "working_memory" else None
                cells.append({"activity_id": aid, "activity_label": entry.get("label", aid), "kind": "지표" if kind == "indicator" else "오류 유형",
                              "id": ident, "label": label_of.get(ident, ident) if kind == "indicator" else ident, "weight": row.get(eid, 0), "wm_label": label})
        result.append({"id": eid, "name": e["name"], "tier": e["tier"], "tier_label": constructs["tier_labels"][e["tier"]], "category": e.get("category"),
                       "all_zero": all(c["weight"] == 0 for c in cells), "cells": cells})
    return result


def group_by_wm_label(cells: list[dict]) -> dict[str, list[dict]]:
    """청각적 작업기억력 세부 보기: 지표를 작업기억 라벨별로 묶는다(라벨이 있는 순서대로, 없는 것은 '미분류')."""
    order = [x["name"] for x in _elements.wm_labels()] + [UNLABELED]
    groups = {name: [] for name in order}
    for c in cells:
        groups[c.get("wm_label") or UNLABELED].append(c)
    return groups
