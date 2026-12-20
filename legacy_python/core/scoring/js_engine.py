"""audhat_engine.js를 PyQt5의 QJSEngine으로 실행한다(Node가 없는 PC에서도 파이썬 결과와 비교할 수 있게).
테스트와 개발용 검증 화면에서만 쓴다. 앱의 채점 경로는 이 모듈을 쓰지 않는다."""
from __future__ import annotations

import json
import math
from functools import lru_cache

from PyQt5.QtCore import QCoreApplication
from PyQt5.QtQml import QJSEngine

from core.scoring.engine import SCORING_DIR, load_config


class JsEngine:
    def __init__(self, cfg: dict | None = None):
        if QCoreApplication.instance() is None:  # QJSEngine은 Qt 애플리케이션 객체가 필요하다
            self._app = QCoreApplication([])
        self.cfg = cfg if cfg is not None else load_config()
        self.engine = QJSEngine()
        source = (SCORING_DIR / "audhat_engine.js").read_text(encoding="utf-8")
        result = self.engine.evaluate("var globalThis = this;\n" + source, "audhat_engine.js")
        if result.isError():
            raise RuntimeError(result.toString())
        self.engine.globalObject().setProperty("CFG_JSON", json.dumps(self.cfg, ensure_ascii=False))

    def _run(self, function: str, args: tuple, with_cfg: bool):
        glob = self.engine.globalObject()
        names = ["JSON.parse(CFG_JSON)"] if with_cfg else []
        for i, arg in enumerate(args):
            glob.setProperty(f"ARG{i}_JSON", json.dumps(arg, ensure_ascii=False))
            names.append(f"JSON.parse(ARG{i}_JSON)")
        result = self.engine.evaluate(f"JSON.stringify(AUDHAT.{function}({', '.join(names)}))", "call")
        if result.isError():
            raise RuntimeError(f"{function}: {result.toString()}")
        text = result.toString()
        return None if text == "undefined" else json.loads(text)

    def call(self, function: str, *args):
        return self._run(function, args, False)

    def with_cfg(self, function: str, *args):
        """첫 인자로 config를 넣어 부르는 함수(분류기·점수)."""
        return self._run(function, args, True)


_ENGINES: dict = {}


def js_engine() -> JsEngine:
    """config(요소 가중치 파일 포함)가 같으면 같은 엔진을 돌려준다. 테스트가 가중치 파일을 바꾸면(AUDHAT_CONSTRUCT_WEIGHTS) 새 엔진을 만든다."""
    import os

    key = os.environ.get("AUDHAT_CONSTRUCT_WEIGHTS")
    if key not in _ENGINES:
        _ENGINES[key] = JsEngine()
    return _ENGINES[key]


def normalize(value):
    """파이썬 결과를 JSON 왕복으로 JS 결과와 같은 모양(undefined 키 없음, 정수형 실수는 정수)으로 만든다."""
    return json.loads(json.dumps(value, ensure_ascii=False))


def diff(python_value, js_value, path="$", rel=1e-9) -> list[str]:
    """두 결과가 다른 위치 목록(같으면 빈 목록)."""
    out: list[str] = []
    _diff(normalize(python_value), js_value, path, rel, out)
    return out


def _diff(a, b, path, rel, out):
    if isinstance(a, dict) and isinstance(b, dict):
        for key in sorted(set(a) | set(b)):
            if key not in a or key not in b:
                out.append(f"{path}.{key}: 한쪽에만 있음")
            else:
                _diff(a[key], b[key], f"{path}.{key}", rel, out)
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            out.append(f"{path}: 길이 {len(a)} != {len(b)}")
            return
        for i, (x, y) in enumerate(zip(a, b)):
            _diff(x, y, f"{path}[{i}]", rel, out)
    elif isinstance(a, (int, float)) and isinstance(b, (int, float)) and not isinstance(a, bool) and not isinstance(b, bool):
        if not math.isclose(a, b, rel_tol=rel, abs_tol=1e-9):
            out.append(f"{path}: {a} != {b}")
    elif a != b:
        out.append(f"{path}: {a!r} != {b!r}")


def compare_classifier(cfg: dict, config_aid: str, raw: dict) -> list[str]:
    """같은 원자료를 파이썬 분류기와 JS 엔진에 넣어 결과가 다른 곳을 돌려준다(없으면 같음)."""
    from core.scoring import classifiers as cl

    engine = js_engine() if cfg == js_engine().cfg else JsEngine(cfg)
    if config_aid == "voice_react":
        p = raw["problems"][0]
        inp = {"windowMs": p["windowMs"], "lateEndMs": p["lateEndMs"], "marginMs": p.get("marginMs"), "utterances": p["utterances_in"], "presses": p["presses"], "refSpeaker": p["reference_speaker"]}
        return diff(cl.voice_react(cfg, inp), engine.with_cfg("voiceReact", inp))
    if config_aid == "flag_game":
        trials = [{"instr": t["instr"], "resp": t["resp"], "rt": t["rt"]} for t in raw["trials"]]
        return diff(cl.flag_game(cfg, trials), engine.with_cfg("flagGame", trials))
    if config_aid == "repeat_say":
        python = cl.repeat_say(cfg, raw["rows"])
        python.pop("holds", None)
        return diff(python, engine.with_cfg("repeatSay", raw["rows"]))
    if config_aid == "memory_answer":
        return diff(cl.memory_answer(cfg, raw["rows"]), engine.with_cfg("memoryAnswer", raw["rows"]))
    if config_aid == "song_word":
        return diff(cl.song_word(cfg, raw["input"]), engine.with_cfg("songWord", raw["input"]))
    raise KeyError(config_aid)
