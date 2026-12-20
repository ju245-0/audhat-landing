"""v2 청각 요소 체계: 요소 6개(MAIN 5 + 보조 구인 1), 가중치 행렬 자동 생성(전부 0), "가중치 미설정", 0이 아닌 fixture 확인."""
import copy
import json

import pytest

from core.constructs import elements as el
from core.constructs import matrix as mx
from core.scoring.engine import ELEMENT_KEYS, load_config, score_module, validate
from core.scoring.session import build_record, evaluate
from scoring_js import js_engine

CFG = load_config()
MAIN = ["selective", "sustained", "switching", "inhibition", "working_memory"]
NAMES = {"selective": "청각적 선택적 주의력", "sustained": "청각적 지속적 주의력", "switching": "청각적 전환 주의력",
         "inhibition": "청각 기반 억제력", "working_memory": "청각적 작업기억력", "processing_speed": "정보처리속도"}


def test_six_elements_with_main_and_supporting_tiers_and_categories():
    assert list(ELEMENT_KEYS) == MAIN + ["processing_speed"]
    assert {k: el.name(k) for k in ELEMENT_KEYS} == NAMES
    assert el.main_ids() == MAIN and el.supporting_ids() == ["processing_speed"]
    assert el.category("inhibition") == "주의 통제" and el.category("working_memory") == "주의 속 정보 유지"
    assert [el.category(k) for k in ("selective", "sustained", "switching", "processing_speed")] == [None] * 4
    assert el.element("inhibition")["name"] == "청각 기반 억제력"  # 표시 이름은 요소 이름 그대로(범주는 설명 속성)
    assert {k: CFG["elements"][k]["name"] for k in ELEMENT_KEYS} == NAMES and CFG["elements"]["processing_speed"]["tier"] == "supporting"
    assert not {"SEL", "SUS", "PRO", "MEM", "RT"} & set(CFG["elements"])  # v1 요소는 v2에 없다


def test_working_memory_labels_exist_but_are_not_elements_or_matrix_columns():
    labels = el.wm_labels()
    assert [x["name"] for x in labels] == ["음운 루프", "일화적 완충기", "중앙집행기"]
    assert not {x["id"] for x in labels} & set(ELEMENT_KEYS)
    assert all(set(row) == set(ELEMENT_KEYS) for cells in mx.load_matrix(CFG).values() for row in cells.values())  # 라벨은 행렬 열이 아니다
    assert el.load_constructs()["wm_label_assignments"] == {}  # 지금은 비어 있다


def test_every_indicator_and_error_type_of_every_activity_is_mapped_to_all_six_elements_with_weight_zero():
    matrix = mx.load_matrix(CFG)
    catalog = mx.load_catalog()
    assert set(matrix) == set(catalog["activities"]) and set(CFG["activities"]) <= set(matrix)  # 채점 yaml에 없는 새 활동(Phase 2)도 행렬에 있다
    assert {"cheongbaek_flags", "shape_direction_switch", "listening_in_noise"} <= set(matrix)
    for aid, entry in catalog["activities"].items():
        keys = set(matrix[aid])
        for code in CFG["activities"].get(aid, {}).get("error_types", []) + entry["extra_error_types"] + entry["error_variants"]:
            assert f"error:{code}" in keys, (aid, code)
        for ind in entry["indicators"] + catalog["common_indicators"]:
            assert f"indicator:{ind['id']}" in keys, (aid, ind["id"])
        for key, row in matrix[aid].items():
            assert list(row) == list(ELEMENT_KEYS) and all(v == 0 for v in row.values()), (aid, key)


def test_reaction_time_mean_median_sd_are_indicators_of_every_activity():
    matrix = mx.load_matrix(CFG)
    for aid in CFG["activities"]:
        assert {"indicator:rt_mean", "indicator:rt_median", "indicator:rt_sd"} <= set(matrix[aid]), aid


def test_the_stored_weights_file_has_no_missing_cell_and_real_config_is_all_zero():
    assert mx.missing_cells(CFG) == []  # python -m core.constructs.matrix --sync 가 아무것도 추가하지 않는다
    stored = json.loads(mx.weights_path().read_text(encoding="utf-8"))["weights"]
    assert all(v == 0 for cells in stored.values() for row in cells.values() for v in row.values())
    assert mx.unset_elements(cfg=CFG) == list(ELEMENT_KEYS)  # 전부 0 -> 6개 요소 모두 "가중치 미설정"


def test_a_new_activity_indicator_or_error_type_is_added_automatically_with_zero(tmp_path):
    catalog = copy.deepcopy(mx.load_catalog())
    catalog["activities"]["voice_react"]["indicators"].append({"id": "brand_new", "label": "새 지표", "unit": "count", "direction": "lower_better"})
    catalog["activities"]["voice_react"]["extra_error_types"].append("NEW")
    skeleton = mx.build_skeleton(CFG, catalog)
    assert skeleton["voice_react"]["indicator:brand_new"] == {k: 0 for k in ELEMENT_KEYS}
    assert skeleton["voice_react"]["error:NEW"] == {k: 0 for k in ELEMENT_KEYS}
    path = tmp_path / "w.json"
    path.write_text(json.dumps({"weights": {"voice_react": {"error:OMI": {"selective": 0.5}}}}), encoding="utf-8")
    mx.sync(CFG, path, catalog)
    stored = json.loads(path.read_text(encoding="utf-8"))["weights"]["voice_react"]
    assert stored["error:OMI"]["selective"] == 0.5 and stored["error:OMI"]["sustained"] == 0  # 있는 값은 그대로, 빠진 칸만 0
    assert stored["indicator:brand_new"] == {k: 0 for k in ELEMENT_KEYS}
    assert mx.load_matrix(CFG, path)["voice_react"]["error:OMI"]["selective"] == 0.5


def test_config_validates_with_all_zero_rows_and_the_standalone_loader_gives_the_same_weights():
    assert validate(CFG)[0] == []
    standalone = score_module().load(str(__import__("core.scoring.engine", fromlist=["config_path"]).config_path()))
    assert standalone["elements"] == CFG["elements"]
    for aid in CFG["activities"]:
        assert standalone["activities"][aid]["weights"] == CFG["activities"][aid]["weights"], aid


# ------------------------------------------------------------------ 가중치 미설정과 활동 점수의 독립
VOICE_RAW = {"problems": [{"problem_index": 0, "script_id": "s", "reference_speaker": "A", "replays": 0, "windowMs": 800, "lateEndMs": 1300, "marginMs": 200,
                           "utterances_in": [{"spk": "A", "t": 0}, {"spk": "B", "t": 3000}, {"spk": "A", "t": 6000}, {"spk": "B", "t": 9000}],
                           "presses": [{"key": "J", "t": 3400}, {"key": "F", "t": 6900}, {"key": "F", "t": 9500}],
                           "utterances": [], "press_events": []}]}


def _evaluate(cfg):
    record = build_record("voice_response", VOICE_RAW, session_id="S", user_id="u", day_session_id="D", cfg=cfg)
    return evaluate(cfg, record)


def test_all_zero_weights_show_unset_instead_of_a_score_and_never_divide_by_zero():
    ev = _evaluate(CFG)
    assert ev["score"] is not None and ev["elements"]["R"] == {k: None for k in ELEMENT_KEYS}  # 0점이 아니라 값 없음
    assert all(v == 0 for v in ev["elements"]["L"].values()) and all(v == 0 for v in ev["elements"]["X"].values())
    weekly = score_module().weekly(CFG, [{"voice_react": ev["d"]}])
    assert weekly == {k: "가중치 미설정" for k in ELEMENT_KEYS}


def test_activity_score_does_not_depend_on_element_weights(v1_like_weights):
    zero = _evaluate(CFG)["score"]  # 이 CFG는 fixture가 바꾸기 전에 읽은 전부 0인 값
    nonzero_cfg = load_config()  # fixture가 켠 0이 아닌 값
    assert any(nonzero_cfg["activities"]["voice_react"]["weights"]["OMI"].values())
    assert _evaluate(nonzero_cfg)["score"] == zero  # 활동 점수 S는 v1 값과 같고 요소 가중치와 무관하다


def test_a_nonzero_fixture_gives_correct_element_scores_while_the_real_config_stays_zero(v1_like_weights):
    cfg = load_config()
    ev = _evaluate(cfg)
    # 합성 입력: 전환 3개 중 HIT 1, WRG 1(F 대신 J가 아닌 입력), OMI 0 ... 오류 건수에서 손으로 계산한다
    errors = [e["code"] for e in ev["d"]["errors"]]
    sev = {"WRG": 1.0, "LAT": 0.5, "OMI": 1.0, "COM": 1.0}
    row = cfg["activities"]["voice_react"]["weights"]
    expected_L = {k: sum(sev[c] * row[c][k] for c in errors) for k in ELEMENT_KEYS}
    for k in ELEMENT_KEYS:
        assert ev["elements"]["L"][k] == pytest.approx(expected_L[k])
    assert ev["elements"]["L"]["inhibition"] == 0 and ev["elements"]["R"]["inhibition"] is None  # 이 fixture에서도 억제력 가중치는 0
    assert ev["elements"]["R"]["selective"] is not None and 0 <= ev["elements"]["R"]["selective"] <= 1
    js = js_engine().with_cfg("scoreActivity", "voice_react", ev["d"])
    for k in ELEMENT_KEYS:
        assert js["L"][k] == pytest.approx(ev["elements"]["L"][k], abs=1e-9) and js["X"][k] == pytest.approx(ev["elements"]["X"][k], abs=1e-9)


def test_the_real_weights_file_is_untouched_by_the_fixture():
    stored = json.loads(mx.weights_path().read_text(encoding="utf-8"))["weights"]
    assert all(v == 0 for cells in stored.values() for row in cells.values() for v in row.values())
    assert "v1_like" not in str(mx.weights_path())


def test_the_record_check_html_embeds_the_current_v2_config_and_the_same_score_rule():
    import re
    from pathlib import Path

    text = (Path(__file__).resolve().parents[1] / "docs" / "audhat_scoring" / "audhat_record_check.html").read_text(encoding="utf-8")
    embedded = json.loads(re.search(r"^const CFG = (\{.*\});", text, re.M).group(1))
    assert embedded == json.loads(json.dumps(CFG, ensure_ascii=False))  # config가 바뀌면 이 파일의 사본을 다시 만든다
    assert "Ls += c;" in text and "SEL" not in text.split("const CFG =")[0] and "청각적 선택적 주의력" in text.split("const CFG =")[1].split("\n")[0]
