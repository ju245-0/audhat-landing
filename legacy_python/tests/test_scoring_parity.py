"""새 채점 체계: 파이썬 분류기·점수가 audhat_engine.js(QJSEngine으로 실행)와 같은 결과를 내는지, 활동별 예시 입력의 분류 결과."""
import pytest

from core.scoring import classifiers as cl
from core.scoring.engine import APP_TO_CONFIG, config_info, load_config, score_module, validate, window_params
from scoring_js import assert_same, js_engine

import pytest as _pytest_v1w  # noqa: E402

pytestmark = _pytest_v1w.mark.usefixtures("v1_like_weights")  # v2: 실제 가중치는 전부 0이라, 요소 계산을 검증하는 이 파일은 테스트 전용 0이 아닌 fixture를 쓴다

CFG = load_config()
JS = js_engine()
SM = score_module()


def test_config_loads_and_validates_without_errors_and_reports_null_items():
    errors, warns = validate(CFG)
    assert errors == []
    assert "engines.detect_respond.response_window_ms" in warns  # 확정 전(null) 값이 있다
    info = config_info(CFG)
    assert info["version"] == "0.1.0" and info["status"] == "draft" and len(info["sha256_16"]) == 16
    assert set(APP_TO_CONFIG.values()) == set(CFG["activities"])


# ------------------------------------------------------------------ 분류기: 활동별 예시 입력 (기대값은 설계안 규칙에서 손으로 계산)

def test_flag_game_classification_examples():
    lines = [
        "청2 !백 청1 > 청청//청 @640",   # 정답(부정 지시 자리는 비워 두고 Space로 구분)
        "청2 !백 청1 > 청//청 @700",     # SHT(횟수 부족, 지시 1)
        "청2 !백 청1 > 청청//청청",      # INS(횟수 초과, 지시 3)
        "청2 !백 청1 > 청청/백/청",      # NEG(부정 위반, 지시 2)
        "청2 !백 청1 > 청백//청",        # WRG(다른 키, 지시 1)
        "청2 !백 청1 > 백청청//청",      # EXT(맨 앞에 잘못 누른 키) + 자기 수정(정답이 끝까지 이어짐)
        "청2 !백 청1 > ",                # NRS(무응답)
        "청2 !백 청1 > 청청/청",         # TDL(Space 하나 부족)만: 그래도 오답
        "백1 청2 > 백/청청 @590",        # 정답
    ]
    result = cl.flag_game(CFG, [cl.parse_flag_line(line) for line in lines])
    by = {}
    for e in result["errors"]:
        by.setdefault(int(e["detail"].split()[1].rstrip(":")), []).append((e["code"], e.get("c", 1.0)))
    assert 1 not in by and 9 not in by  # 정답 문항에는 오류가 없다
    assert by[2] == [("SHT", 1.0)] and by[3] == [("INS", 1.0)] and by[4] == [("NEG", 1.0)] and by[5] == [("WRG", 1.0)]
    assert by[6] == [("EXT", 1.0)] and by[7] == [("NRS", 3)] and by[8] == [("TDL", 1.0)]  # NRS 크기 = 지시 수
    counts = result["counts"]
    assert counts["시행"] == 9 and counts["정답"] == 2 and counts["자기수정"] == 1 and counts["무응답"] == 1
    assert {k: counts[k] for k in ("SHT", "INS", "NEG", "WRG", "EXT", "TDL")} == {"SHT": 1, "INS": 1, "NEG": 1, "WRG": 1, "EXT": 1, "TDL": 1}
    assert result["items"] == 9 and result["n"] == 3 * 8 + 2  # 기회 수 = 모든 문항의 지시 수(정렬 실패로 빠지는 문항이 없다)
    assert result["rt"] == [640.0, 590.0] and result["aln_rate"] == 0


def test_voice_react_classification_examples():
    params = window_params(CFG)
    assert params == {"windowMs": 800, "lateEndMs": 1300, "marginMs": 200}  # 반응 창은 config에서 읽는다(v2: late 끝 1000 -> 1300, 안전 마진 200ms)
    # 화자 A(기준) B A A B: 전환은 2·3·5번째 발화(0부터 1·2·4)
    utterances = [{"spk": "A", "t": 0}, {"spk": "B", "t": 3000}, {"spk": "A", "t": 6000}, {"spk": "A", "t": 9000}, {"spk": "B", "t": 12000}]
    presses = [
        {"key": "J", "t": 3400},     # 기준이 아닌 목소리로 바뀜 -> J 정답, HIT(400ms)
        {"key": "J", "t": 6900},     # 기준으로 바뀜인데 J -> 800 초과 아님(900)... 늦은 구간이면 WRG 우선
        {"key": "F", "t": 9300},     # 비전환 발화에 입력 -> COM
        {"key": "J", "t": 12000.5},  # 같은 키 1ms 이내 중복이 아님(앞 입력과 간격이 큼) -> 전환 HIT 후보
    ]
    result = cl.voice_react(CFG, {**params, "utterances": utterances, "presses": presses, "refSpeaker": "A"})
    by = {r["발화"]: r["판정"] for r in result["rows"] if isinstance(r["발화"], int)}
    assert by == {1: "정상 거부", 2: "HIT", 3: "WRG", 4: "COM", 5: "HIT"}
    assert result["counts"]["전환"] == 3 and result["counts"]["비전환"] == 2


def test_voice_react_late_hit_omission_and_duplicate_input():
    params = window_params(CFG)
    utterances = [{"spk": "A", "t": 0}, {"spk": "B", "t": 3000}, {"spk": "A", "t": 6000}]
    presses = [{"key": "J", "t": 3900}, {"key": "J", "t": 3900.5},      # 늦은 구간(900ms) + 1ms 이내 중복
               {"key": "F", "t": 7400}]                                   # 1300ms 초과 -> OMI
    result = cl.voice_react(CFG, {**params, "utterances": utterances, "presses": presses, "refSpeaker": "A"})
    assert result["counts"]["LAT"] == 1 and result["counts"]["INP"] == 1 and result["counts"]["OMI"] == 1
    assert [e["code"] for e in result["errors"]] == ["LAT", "OMI"]
    assert result["rt"] == [900]  # 구간 밖 입력은 RT에 넣지 않는다


def test_repeat_say_classification_examples():
    rows = [
        {"ref": "나는 오늘 학교에 갔다", "resp": "나는 오늘 학교에 갔다", "conf": 0.95, "rt": 800},
        {"ref": "나는 오늘 학교에 갔다", "resp": "나는 학교에 갔다", "conf": 0.95, "rt": 900},          # DEL 1
        {"ref": "나는 오늘 학교에 갔다", "resp": "나는 오늘 큰 학교에 갔다", "conf": 0.95, "rt": 1000},  # ADD 1
        {"ref": "나는 오늘 학교에 갔다", "resp": "오늘 나는 학교에 갔다", "conf": 0.95, "rt": 700},      # 이동(ORD)
        {"ref": "나는 오늘 학교에 갔다", "resp": "", "conf": 0.95, "rt": None},                          # NRS
        {"ref": "나는 오늘 학교에 갔다", "resp": "나는 오늘 학교에 갔다", "conf": 0.8, "rt": 900},      # 판정 보류
        {"ref": "나는 오늘 학교에 갔다", "resp": "나는 오늘 학교", "conf": 0.5, "rt": 900},             # 제외(재시도)
    ]
    result = cl.repeat_say(CFG, rows)
    assert result["counts"] == {"채점문장": 5, "보류_제외": 2, "DEL": 1, "ADD": 1, "ORD": 1, "NRS": 1}
    assert result["holds"] == [6, 7] and result["rt"] == []  # 발화 지연은 기록만(rt_latency)
    assert result["rt_latency"] == [800, 900, 1000, 700, 900, 900]
    sizes = [(e["code"], round(e["c"], 3)) for e in result["errors"]]
    assert sizes == [("DEL", 0.25), ("ADD", 0.25), ("ORD", 0.25), ("NRS", 1.0)]  # 문장당 1/단어 수
    assert result["metrics"]["문장완전일치율"] == pytest.approx(1 / 5)
    # 상담가가 7번 문장의 판정 보류를 확인(확정)하면 그 문장도 채점된다
    confirmed = cl.repeat_say(CFG, rows, confirmed={5})
    assert confirmed["counts"]["보류_제외"] == 1 and confirmed["counts"]["채점문장"] == 6


def test_memory_answer_classification_examples():
    rows = [
        {"accepted": ["사과"], "resp": "사과", "rt": 900, "qtype": "fact", "review": False},
        {"accepted": ["사과"], "resp": "사과를", "rt": 1000, "qtype": "fact", "review": False},    # 조사 포함 정답
        {"accepted": ["배"], "resp": "배를", "rt": 1000, "qtype": "fact", "review": False},       # 한 글자 허용답: 정확 일치만 -> 오답
        {"accepted": ["사과"], "resp": "사자", "rt": 800, "qtype": "inference", "review": True},   # WRG 추론 + 검토
        {"accepted": ["사과"], "resp": "", "rt": None, "qtype": "fact", "review": False},         # NRS
    ]
    result = cl.memory_answer(CFG, rows)
    assert [r["판정"] for r in result["rows"]] == ["정답", "정답", "WRG", "WRG", "NRS"]
    assert result["rows"][1]["비고"].startswith("조사 등이 붙은 정답")
    assert result["rows"][3]["비고"].startswith("의미 유사") and result["rows"][2]["태그"] == "발음 유사(태그만)"  # 한 글자 허용답은 정확 일치만 인정, 소리가 비슷하면 태그만
    assert [(e["code"], e.get("attr")) for e in result["errors"]] == [("WRG", "fact"), ("WRG", "inference"), ("NRS", None)]
    assert result["rt"] == [] and result["rt_latency"] == [900, 1000, 1000, 800]  # 기록만


def test_song_word_classification_and_report_example():
    inp = {"windowMs": 1000, "lateTolMs": 500, "targets": [1000, 5000, 9000],
           "presses": [1300, 5900, 3200, 8000, 3200.5, 12000], "reported": 4, "actualCount": 3, "durationMs": 14000}
    result = cl.song_word(CFG, inp)
    assert result["counts"] == {"HIT": 2, "LAT": 0, "OMI": 1, "COM": 3, "INP": 1}  # 추가 입력: 3200, 8000, 12000(어느 정답의 범위에도 속하지 않음)
    assert result["report"]["size"] == pytest.approx(1 / 3) and result["report"]["signed"] == 1
    none = cl.song_word(CFG, {**inp, "reported": None})
    assert none["n_rep"] == 0 and "보고 없음" in none["report"]["status"]


# ------------------------------------------------------------------ 파이썬 포트 == JS 엔진

FLAG_LINES = ["청2 !백 > 청청/ @640", "청2 > 청 @700", "청2 > 백백", "청2 > 백백백", "청2 > ", "!백 > ", "!백 > 백", "!백 > 청", "청1 백1 > 청", "청1 백1 > 청/",
              "청1 !백 청2 > 청/백/청청 @500", "!청 !백 > /", "청3 > 청청청청 @900"]


def test_parse_flag_line_matches_js():
    for line in FLAG_LINES:
        assert_same(cl.parse_flag_line(line), JS.call("parseFlagLine", line), line)


def test_flag_game_matches_js():
    trials = [cl.parse_flag_line(line) for line in FLAG_LINES]
    assert_same(cl.flag_game(CFG, trials), JS.with_cfg("flagGame", trials))
    assert_same(cl.flag_game(CFG, trials[:3]), JS.with_cfg("flagGame", trials[:3]))


def test_voice_react_matches_js():
    params = window_params(CFG)
    utterances = [{"spk": "A", "t": 0}, {"spk": "B", "t": 3000}, {"spk": "A", "t": 6000}, {"spk": "A", "t": 9000}, {"spk": "B", "t": 12000}, {"spk": "C", "t": 15000}]
    presses = [{"key": "J", "t": -50}, {"key": "J", "t": 3400}, {"key": "F", "t": 3500}, {"key": "F", "t": 6900}, {"key": "F", "t": 9300},
               {"key": "J", "t": 12900}, {"key": "J", "t": 12900.4}, {"key": "F", "t": 17000}]
    inp = {**params, "utterances": utterances, "presses": presses, "refSpeaker": "A"}
    assert_same(cl.voice_react(CFG, inp), JS.with_cfg("voiceReact", inp))


def test_repeat_say_matches_js():
    rows = [
        {"ref": "나는 오늘 학교에 갔다", "resp": "나는 학교에 갔다", "conf": 0.95, "rt": 900},
        {"ref": "나는 오늘 학교에 갔다", "resp": "오늘 나는 학교에 갔다", "conf": 0.95, "rt": 700},
        {"ref": "고양이가 창가에서 잤다", "resp": "고양이가 창가에서 자고 있다 오늘", "conf": 0.91, "rt": 1100},
        {"ref": "A b, c!", "resp": "a b c", "conf": 1, "rt": None},
        {"ref": "하나 둘 셋", "resp": "", "conf": 0.99, "rt": None},
        {"ref": "하나 둘 셋", "resp": "하나 둘 셋", "conf": 0.8, "rt": 900},
        {"ref": "하나 둘 셋", "resp": "셋 둘 하나", "conf": None, "rt": 600},
    ]
    python = cl.repeat_say(CFG, rows)
    assert python.pop("holds") == [6]  # 파이썬 포트가 덧붙인 키(JS에는 없음)
    assert_same(python, JS.with_cfg("repeatSay", rows))


def test_memory_answer_matches_js():
    rows = [
        {"accepted": ["사과", "애플"], "resp": "사과를", "rt": 900, "qtype": "fact", "review": False},
        {"accepted": ["배"], "resp": "배를 먹었어요", "rt": 1000, "qtype": "fact", "review": True},
        {"accepted": ["사과"], "resp": "사자", "rt": 800, "qtype": "inference", "review": True},
        {"accepted": ["기차", "열차 "], "resp": "기차", "rt": None, "qtype": "inference", "review": False},
        {"accepted": ["사과"], "resp": "", "rt": None, "qtype": "fact", "review": False},
        {"accepted": ["고양이"], "resp": "고양 이!", "rt": 700, "qtype": "fact", "review": False},
    ]
    assert_same(cl.memory_answer(CFG, rows), JS.with_cfg("memoryAnswer", rows))


def test_song_word_matches_js():
    inp = {"windowMs": 1000, "lateTolMs": 500, "targets": [1000, 5000, 9000, 20000], "nontargets": [3000, 7000, 12000],
           "presses": [1300, 5900, 3200, 8000, 3200.5, 12500, 16000, 21700], "reported": 5, "actualCount": 4, "durationMs": 24000}
    assert_same(cl.song_word(CFG, inp), JS.with_cfg("songWord", inp))
    no_report = {**inp, "reported": None}
    assert_same(cl.song_word(CFG, no_report), JS.with_cfg("songWord", no_report))


@pytest.mark.parametrize("aid,data", [
    ("repeat_say", {"n": 10, "errors": [{"code": "DEL", "c": 0.2}, {"code": "ADD", "c": 0.2}, {"code": "STT"}], "rt": []}),
    ("memory_answer", {"n": 8, "errors": [{"code": "WRG", "attr": "inference"}, {"code": "WRG", "attr": "fact"}, {"code": "NRS"}], "rt": []}),
    ("song_word", {"n": 20, "n_nt": 20, "n_rep": 1, "errors": [{"code": "OMI"}, {"code": "LAT"}, {"code": "COM"}, {"code": "CNT", "c": 0.25}, {"code": "UNA"}, {"code": "INP"}], "rt": [520, 610, 700, 580]}),
    ("song_word", {"n": 20, "n_nt": 10, "n_rep": 0, "errors": [{"code": "OMI"}, {"code": "COM"}], "rt": [520, 610]}),
    ("flag_game", {"n": 30, "items": 12, "errors": [{"code": "SHT", "item": "t1"}, {"code": "EXT", "item": "t1"}, {"code": "WRG", "item": "t2"}, {"code": "INS", "item": "t3"},
                                                    {"code": "NEG", "item": "t4"}, {"code": "TDL", "item": "t5"}, {"code": "NRS", "c": 2, "item": "t6"}, {"code": "INP"}], "rt": [650, 700, 820, 610, 740]}),
    ("voice_react", {"n": 12, "errors": [{"code": "OMI"}, {"code": "LAT"}, {"code": "COM"}, {"code": "WRG"}], "rt": [500, 620, 700]}),
])
def test_activity_score_matches_python_reference_and_js(aid, data):
    py = SM.score(CFG, {aid: data})[0][aid]
    js = JS.with_cfg("scoreActivity", aid, data)
    assert js["S"] == pytest.approx(py["S"], abs=0.051)  # 파이썬 참조 구현은 소수 1자리로 반올림한다
    assert js["B"] == pytest.approx(py["B"], abs=0.0006)
    for k in py["L"]:
        assert js["L"][k] == pytest.approx(py["L"][k], abs=1e-9) and js["X"][k] == pytest.approx(py["X"][k], abs=1e-9)
    assert (js["rtPen"] is None) == (py["rt_penalty"] is None)


def test_weekly_profile_matches_python_reference_and_js_and_excludes_test_sessions():
    song = {"n": 20, "n_nt": 20, "n_rep": 1, "errors": [{"code": "OMI"}, {"code": "COM"}, {"code": "CNT", "c": 0.25}], "rt": [500, 600]}
    flag = {"n": 30, "items": 12, "errors": [{"code": "SHT", "item": "t1"}, {"code": "NEG", "item": "t2"}, {"code": "EXT", "item": "t3"}], "rt": [650] * 3}
    rep = {"n": 10, "errors": [{"code": "DEL", "c": 0.2}], "rt": []}
    session = {"song_word": song, "flag_game": flag, "repeat_say": rep}
    weekly = SM.weekly(CFG, [session, session])
    js = JS.with_cfg("profile", [{"aid": a, "data": d} for a, d in list(session.items()) * 2])
    for k, value in weekly.items():
        if isinstance(value, str):  # 가중치가 전부 0인 요소(switching, inhibition)는 점수 대신 문구를 낸다. JS는 값 없음(null)이다
            assert value == "가중치 미설정" and js[k] is None
            continue
        assert js[k]["R"] == pytest.approx(value["R"], abs=0.0006) and js[k]["index"] == pytest.approx(value["index"], abs=0.051)
    test_session = {**session, "_meta": {"test": True}}
    assert SM.weekly(CFG, [session, test_session]) == SM.weekly(CFG, [session])  # 테스트 세션은 주간에서 제외
