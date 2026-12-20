"""점검 도구(audhat_record_check.html)의 분류기·점수가 audhat_engine.js와 같은 결과를 내는지 확인한다(노래 속 단어, 목소리 반응하기, 점수)."""
import json
import random
import re

import pytest
from PyQt5.QtCore import QCoreApplication
from PyQt5.QtQml import QJSEngine

from core.scoring.engine import SCORING_DIR, load_config

HTML = (SCORING_DIR / "audhat_record_check.html").read_text(encoding="utf-8")
JS = (SCORING_DIR / "audhat_engine.js").read_text(encoding="utf-8")
CFG = load_config()


def _html_engine_source() -> str:
    scripts = re.findall(r"<script>(.*?)</script>", HTML, flags=re.S)
    return scripts[0]  # 첫 스크립트가 엔진 사본(window.AUDHAT를 만든다)


@pytest.fixture(scope="module")
def engines():
    if QCoreApplication.instance() is None:
        pytest.app = QCoreApplication([])
    out = {}
    for name, src in (("js", JS), ("html", _html_engine_source())):
        e = QJSEngine()
        r = e.evaluate("var globalThis = this; var window = this;\n" + src, name)
        assert not r.isError(), r.toString()
        e.globalObject().setProperty("CFG_JSON", json.dumps(CFG, ensure_ascii=False))
        out[name] = e
    return out


def call(e, fn, inp):
    e.globalObject().setProperty("IN_JSON", json.dumps(inp, ensure_ascii=False))
    r = e.evaluate(f"JSON.stringify(AUDHAT.{fn}(JSON.parse(CFG_JSON), JSON.parse(IN_JSON)))")
    assert not r.isError(), r.toString()
    return json.loads(r.toString())


def song_inputs():
    rng = random.Random(7)
    for _ in range(60):
        n = rng.randint(1, 5)
        targets = sorted(rng.sample(range(2000, 60000, 500), n))
        presses = [rng.randint(0, 62000) for _ in range(rng.randint(0, 8))]
        for t in targets[: rng.randint(0, n)]:
            presses.append(t + rng.choice([100, 500, 900, 1300, 1600]))
        yield {"windowMs": 800, "lateTolMs": 700, "marginMs": rng.choice([None, 200]), "durationMs": 64000, "targets": targets,
               "presses": presses, "reported": rng.choice([None, n, n + 1])}


def test_song_word_html_matches_engine_js(engines):
    for inp in song_inputs():
        assert call(engines["html"], "songWord", inp) == call(engines["js"], "songWord", inp), inp


def test_song_word_html_has_no_nontarget_opportunities_and_uses_the_extra_input_rule(engines):
    out = call(engines["html"], "songWord", {"windowMs": 800, "lateTolMs": 700, "marginMs": 200, "durationMs": 20000, "targets": [3000, 10000], "presses": [2000, 3300, 3400, 11000, 15000]})
    assert out["counts"]["HIT"] == 1 and out["counts"]["LAT"] == 1 and out["counts"]["COM"] == 3 and "n_nt" not in out


def test_voice_react_html_matches_engine_js(engines):
    rng = random.Random(3)
    outcomes = set()
    for _ in range(60):
        starts = sorted(rng.sample(range(0, 24000, 900), rng.randint(2, 7)))
        utt = [{"spk": rng.choice(["A", "B"]), "t": s} for s in starts]
        presses = [{"t": rng.randint(0, 26000), "key": rng.choice(["F", "J"])} for _ in range(rng.randint(0, 9))]
        inp = {"windowMs": 800, "lateEndMs": 1300, "marginMs": rng.choice([None, 200]), "refSpeaker": "A", "utterances": utt, "presses": presses}
        got, expected = call(engines["html"], "voiceReact", inp), call(engines["js"], "voiceReact", inp)
        assert got == expected
        outcomes.add(tuple(sorted(k for k, v in got["counts"].items() if v)))
    assert len(outcomes) > 3  # 여러 종류의 판정이 실제로 나왔다(빈 입력으로 우연히 같은 것이 아니다)


def test_rt_scoring_ceiling_is_1300_in_every_copy():
    assert CFG["activities"]["voice_react"]["rt_scoring"]["ceiling_ms"] == 1300
    assert '"ceiling_ms": 1300' in HTML and '"ceiling_ms": 1000' not in HTML
    from docs.audhat_scoring import audhat_score  # noqa: F401  (독립 구현이 같은 config 값을 읽는지)
