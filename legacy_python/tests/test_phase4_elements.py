"""Phase 4: 정규화, 요소 점수(정규화한 지표의 가중 평균), 가중치 미설정, 가중치 현황 화면, 작업기억 라벨 묶음, 새 활동 상담가 보기, 비영 가중치 fixture 경로.

실제 config의 가중치는 전부 0이다. 0이 아닌 값은 이 테스트 안의 fixture(임시 파일 + 환경변수)에서만 쓴다.
"""
import json
from pathlib import Path

import pytest
from PyQt5.QtWidgets import QApplication

from core.constructs import elements as el
from core.constructs import matrix as mx
from core.constructs import overview as ov
from core.constructs.element_scores import element_scores
from core.constructs.normalize import normalize

_APP = QApplication.instance() or QApplication([])
ROOT = Path(__file__).resolve().parents[1]
ELEMENTS = ["selective", "sustained", "switching", "inhibition", "working_memory", "processing_speed"]


def custom_weights(tmp_path, monkeypatch, cells: dict) -> Path:
    """실제 매핑을 복사해 일부 칸만 0이 아닌 값으로 바꾼 임시 가중치 파일(환경변수로만 적용)."""
    data = json.loads((ROOT / "config" / "construct_weights.json").read_text(encoding="utf-8"))
    for (aid, key), values in cells.items():
        data["weights"][aid][key].update(values)
    path = tmp_path / "weights.json"
    path.write_text(json.dumps(data), encoding="utf-8")
    monkeypatch.setenv("AUDHAT_CONSTRUCT_WEIGHTS", str(path))
    return path


def test_the_real_config_is_all_zero_and_every_element_is_unset():
    matrix = mx.load_matrix()
    assert all(v == 0 for cells in matrix.values() for row in cells.values() for v in row.values())
    result = element_scores({"cheongbaek_flags": {"accuracy": 90}})
    assert {k: v["status"] for k, v in result.items()} == {e: "unset" for e in ELEMENTS}
    assert all(v["score"] is None for v in result.values())  # 0점이 아니라 값 없음


def test_normalization_converts_units_and_directions_to_zero_to_one_hundred():
    pct_hi = {"id": "accuracy", "unit": "percent", "direction": "higher_better"}
    pct_lo = {"id": "omission_rate", "unit": "percent", "direction": "lower_better"}
    ms = {"id": "rt_median", "unit": "ms", "direction": "lower_better"}
    cnt = {"id": "extra_input_count", "unit": "count", "direction": "lower_better"}
    neutral = {"id": "early_rate_among_correct", "unit": "percent", "direction": "neutral"}
    assert normalize("x", pct_hi, 80) == 80 and normalize("x", pct_lo, 20) == 80
    assert normalize("x", ms, 150) == 100 and normalize("x", ms, 1500) == 0 and normalize("x", ms, 825) == pytest.approx(50)  # rt: 150~1500 ms
    assert normalize("x", ms, 5000) == 0  # 범위 밖은 끝값
    assert normalize("x", cnt, 0) == 100 and normalize("x", cnt, 10) == 0 and normalize("x", cnt, 25) == 0
    assert normalize("x", neutral, 50) is None and normalize("x", pct_hi, None) is None  # 방향 없음/값 없음은 요소 점수에 넣지 않는다


def test_element_score_is_the_weighted_mean_of_normalized_values_with_fixture_weights(tmp_path, monkeypatch):
    custom_weights(tmp_path, monkeypatch, {
        ("cheongbaek_flags", "indicator:accuracy_pure_neg"): {"inhibition": 2},
        ("cheongbaek_flags", "indicator:negation_violation_rate"): {"inhibition": 1},
        ("cheongbaek_flags", "indicator:rt_median"): {"processing_speed": 1},
        ("shape_direction_switch", "indicator:switch_failure_rate"): {"switching": 1},
        ("listening_in_noise", "indicator:accuracy"): {"selective": 1, "working_memory": 1},
    })
    values = {"cheongbaek_flags": {"accuracy_pure_neg": 90, "negation_violation_rate": 40, "rt_median": 825},
              "shape_direction_switch": {"switch_failure_rate": 25}, "listening_in_noise": {"accuracy": 60}}
    r = element_scores(values)
    assert r["inhibition"]["status"] == "ok" and r["inhibition"]["score"] == pytest.approx((2 * 90 + 1 * 60) / 3)  # 위반률 40은 낮을수록 좋아 60
    assert r["processing_speed"]["score"] == pytest.approx(50) and r["switching"]["score"] == pytest.approx(75)
    assert r["selective"]["score"] == 60 and r["working_memory"]["score"] == 60
    assert r["sustained"]["status"] == "unset"  # 이 fixture에서도 가중치가 없는 요소는 미설정
    assert element_scores({"listening_in_noise": {}})["selective"]["status"] == "no_data"  # 가중치는 있는데 값이 없다


def test_weights_overview_lists_every_mapped_cell_for_all_six_elements_with_zero_weights():
    data = ov.weights_overview()
    assert [e["id"] for e in data] == ELEMENTS and data[-1]["tier"] == "supporting"
    catalog = mx.load_catalog()
    cells_per_element = sum(len(rows) for rows in mx.load_matrix().values())
    for e in data:
        assert len(e["cells"]) == cells_per_element and e["all_zero"] is True and all(c["weight"] == 0 for c in e["cells"])
    assert {c["activity_id"] for c in data[0]["cells"]} == set(catalog["activities"])
    cats = {e["id"]: e["category"] for e in data}
    assert cats["inhibition"] == "주의 통제" and cats["working_memory"] == "주의 속 정보 유지"


def test_working_memory_indicators_are_grouped_by_label_with_unlabeled_under_misbunryu():
    wm = next(e for e in ov.weights_overview() if e["id"] == "working_memory")
    groups = ov.group_by_wm_label(wm["cells"])
    assert list(groups) == ["음운 루프", "일화적 완충기", "중앙집행기", "미분류"]
    assert len(groups["미분류"]) == len(wm["cells"]) and not groups["음운 루프"]  # 배정이 비어 있어 전부 미분류
    wm["cells"][0]["wm_label"] = "음운 루프"
    assert len(ov.group_by_wm_label(wm["cells"])["음운 루프"]) == 1


def test_weights_screen_shows_six_elements_captions_unset_labels_and_the_supporting_group():
    from ui.counselor.screen_weights import WeightsScreen

    screen = WeightsScreen()
    titles = {k: g.title() for k, g in screen.groups.items()}
    assert list(titles) == ELEMENTS and all("가중치 미설정" in t for t in titles.values())  # 값은 전부 0
    assert "모든 가중치가 0" in screen.summary.text()
    assert len(screen.tables["working_memory"]) == 4  # 라벨 3개 + 미분류
    assert len(screen.tables["inhibition"]) == 1
    table = screen.tables["selective"][0]
    assert [table.horizontalHeaderItem(i).text() for i in range(4)] == ["활동", "종류", "지표 / 오류 유형", "가중치"]
    assert {table.item(r, 3).text() for r in range(table.rowCount())} == {"0"}


def test_weights_screen_reflects_fixture_weights(tmp_path, monkeypatch):
    from ui.counselor.screen_weights import WeightsScreen

    custom_weights(tmp_path, monkeypatch, {("listening_in_noise", "indicator:accuracy"): {"selective": 1.5}})
    screen = WeightsScreen()
    assert "가중치 미설정" not in screen.groups["selective"].title() and "가중치 미설정" in screen.groups["sustained"].title()
    table = screen.tables["selective"][0]
    shown = [table.item(r, 3).text() for r in range(table.rowCount())]
    assert shown.count("1.5") == 1 and "모든 가중치가 0" not in screen.summary.text()


# ------------------------------------------------------------------ 새 활동 시행 기록 -> 지표 -> 요소 추이
def make_trials(activity_id, results):
    from core.integration.schema import CommonTrial

    out = []
    for i, (result, rt, extra) in enumerate(results, start=1):
        detail = {"result": result, "rt_ms": rt, "early": False, "extra_inputs": 0, "practice": False, "kind": "single", "forbidden": [], "expected": ["bu"],
                  "stream_extra": [], "sub": None, **extra}
        out.append(CommonTrial(user_id="u", session_id="S", day_session_id="D", activity_id=activity_id, trial_index=i, block_index=1, score=100.0 if result == "COR" else 0.0,
                               outcome_label=result, difficulty_level=1, detail=detail, condition={"practice": False}))
    return out


def test_indicators_come_from_trial_level_records_and_practice_is_excluded():
    from core.constructs import indicators

    trials = make_trials("cheongbaek_flags", [("COR", 600, {}), ("COR", 700, {}), ("OMI", None, {}), ("COR", 800, {})])
    practice = make_trials("cheongbaek_flags", [("OMI", None, {"practice": True})] * 5)
    for t in practice:
        t.invalid, t.invalid_reason = True, "연습"
    got = indicators.from_trials("cheongbaek_flags", trials + practice)
    assert got["accuracy"] == 75.0 and got["omission_rate"] == 25.0 and got["rt_median"] == 700 and got["rt_mean"] == pytest.approx(700)


def test_counselor_adapter_shows_level_and_marks_practice_rows_while_excluding_them_from_metrics():
    from core.integration.contracts import QualitySummary
    from core.integration.report import ReportContext
    from ui.counselor.adapters.new_activities import NewActivityReportAdapter

    trials = make_trials("cheongbaek_flags", [("COR", 600, {"text": "청기 올려"}), ("NEGV", 300, {"text": "백기 내리지 마", "sub": "hasty", "forbidden": ["wd"]})])
    trials[0].detail["text"] = "청기 올려"
    practice = make_trials("cheongbaek_flags", [("COR", 500, {"practice": True, "text": "연습 지시"})])[0]
    practice.trial_index, practice.invalid, practice.invalid_reason = -1, True, "연습"
    adapter = NewActivityReportAdapter("cheongbaek_flags")
    ctx = ReportContext("u", "cheongbaek_flags", "S", None, adapter, [practice] + trials, None, None)
    headers, rows, _styles = adapter.trial_table(ctx)
    assert "난이도" in headers and rows[0][0] == "연습 1" and rows[0][3] == "연습" and rows[1][2] == "레벨 1"
    assert any("부정 위반 (성급)" in r[3] for r in rows)
    dist = {name: n for name, n, _c in adapter.error_distribution(ctx)}
    assert dist == {"정반응": 1, "부정 위반": 1} or dist.get("부정 위반 (성급)") == 1  # 연습은 분포에 없다
    assert "연습" not in dist and sum(dist.values()) == 2
    accuracy = adapter.metrics[0].compute(ctx)
    assert accuracy.text == "50%" and accuracy.n == 2


def test_trend_session_elements_use_new_activity_trials_with_fixture_weights(tmp_path, monkeypatch):
    from core.scoring import trend

    custom_weights(tmp_path, monkeypatch, {("cheongbaek_flags", "indicator:accuracy"): {"inhibition": 1}})
    point = trend.SessionPoint("k", "S", "2026-11-12", 1, "flow", "")
    point.activities["cheongbaek_flags"] = trend.ActivityPoint("cheongbaek_flags", 80.0, indicators={"accuracy": 80.0}, level="레벨 1")
    from core.scoring.engine import load_config

    elements = point.elements(load_config())
    assert elements["inhibition"]["score"] == 80.0 and elements["inhibition"]["index"] == 80.0
    assert all(elements[k] is None for k in ELEMENTS if k != "inhibition")  # 가중치 미설정 요소는 점을 찍지 않는다
    assert point.activities["cheongbaek_flags"].level == "레벨 1"
