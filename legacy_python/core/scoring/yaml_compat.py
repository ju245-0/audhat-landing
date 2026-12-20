"""YAML 읽기. PyYAML이 있으면 그것을 쓰고, 없으면 audhat_config.yaml이 쓰는 문법만 읽는 작은 대체 파서를 쓴다.

대체 파서가 지원하는 문법(config에서 실제로 쓰는 것): 들여쓰기 블록 매핑, 흐름 매핑 {a: b}, 흐름 리스트 [a, b], 따옴표 문자열,
접힌 블록 스칼라(>), 주석(#), null/true/false/숫자. 흐름 안의 쉼표는 괄호 안이어도 항목을 끊는다(PyYAML과 같은 동작:
`{definition: 가나 (다, 라)}`는 definition="가나 (다"와 키 "라)"=null이 된다).
"""
from __future__ import annotations

import importlib.machinery
import re
import sys
import types
from pathlib import Path
from typing import Any

_INT = re.compile(r"^[-+]?[0-9]+$")
_FLOAT = re.compile(r"^[-+]?(?:[0-9][0-9_]*\.[0-9_]*|\.[0-9][0-9_]*)(?:[eE][-+]?[0-9]+)?$|^[-+]?[0-9][0-9_]*[eE][-+]?[0-9]+$")
_TRUE = {"true", "True", "TRUE", "yes", "Yes", "YES", "on", "On", "ON"}
_FALSE = {"false", "False", "FALSE", "no", "No", "NO", "off", "Off", "OFF"}
_NULL = {"", "~", "null", "Null", "NULL"}


class MiniYamlError(ValueError):
    pass


def _resolve(text: str) -> Any:
    text = text.strip()
    if text in _NULL:
        return None
    if text in _TRUE:
        return True
    if text in _FALSE:
        return False
    if _INT.match(text):
        return int(text)
    if _FLOAT.match(text):
        return float(text.replace("_", ""))
    return text


def _strip_comment(line: str) -> str:
    quote = None
    prev_sig = ""  # 직전의 공백 아닌 문자: 따옴표가 토큰 시작일 때만 따옴표로 본다
    for i, ch in enumerate(line):
        if quote:
            if ch == quote:
                quote = None
            continue
        if ch in "\"'" and (prev_sig in ("", ":", "[", "{", ",", "-")):
            quote = ch
        elif ch == "#" and (i == 0 or line[i - 1] in " \t"):
            return line[:i].rstrip()
        if not ch.isspace():
            prev_sig = ch
    return line.rstrip()


# ---------------------------------------------------------------- 흐름 스타일
class _Flow:
    def __init__(self, text: str):
        self.s, self.i = text, 0

    def skip(self) -> None:
        while self.i < len(self.s) and self.s[self.i].isspace():
            self.i += 1

    def parse(self) -> Any:
        self.skip()
        value = self.value()
        self.skip()
        if self.i != len(self.s):
            raise MiniYamlError(f"unexpected text after flow value: {self.s[self.i:]!r}")
        return value

    def quoted(self) -> str:
        q = self.s[self.i]
        j = self.s.index(q, self.i + 1)
        out = self.s[self.i + 1:j]
        self.i = j + 1
        return out

    def plain(self, stops: str) -> str:
        j = self.i
        while j < len(self.s) and self.s[j] not in stops:
            j += 1
        out = self.s[self.i:j]
        self.i = j
        return out

    def value(self) -> Any:
        self.skip()
        ch = self.s[self.i]
        if ch == "{":
            return self.mapping()
        if ch == "[":
            return self.sequence()
        if ch in "\"'":
            return self.quoted()
        return _resolve(self.plain(",}]"))

    def sequence(self) -> list:
        self.i += 1
        out = []
        while True:
            self.skip()
            if self.s[self.i] == "]":
                self.i += 1
                return out
            out.append(self.value())
            self.skip()
            if self.s[self.i] == ",":
                self.i += 1

    def mapping(self) -> dict:
        self.i += 1
        out: dict = {}
        while True:
            self.skip()
            if self.s[self.i] == "}":
                self.i += 1
                return out
            if self.s[self.i] in "\"'":
                key = self.quoted()
            else:
                j = self.i
                while j < len(self.s) and self.s[j] not in ",}" and not (self.s[j] == ":" and (j + 1 >= len(self.s) or self.s[j + 1] in " ,}")):
                    j += 1
                key = self.s[self.i:j].strip()
                self.i = j
            self.skip()
            if self.i < len(self.s) and self.s[self.i] == ":":
                self.i += 1
                self.skip()
                if self.s[self.i] in ",}":
                    out[key] = None
                else:
                    out[key] = self.value()
            else:
                out[key] = None  # 값 없는 키(PyYAML과 같이 null)
            self.skip()
            if self.i < len(self.s) and self.s[self.i] == ",":
                self.i += 1


# ---------------------------------------------------------------- 블록 스타일
_KEY = re.compile(r"""^(?P<k>"[^"]*"|'[^']*'|[^:\s][^:]*?)\s*:(?:\s+(?P<v>.*))?$""")


def _inline(rest: str) -> Any:
    rest = rest.strip()
    if rest[:1] in "{[":
        return _Flow(rest).parse()
    if rest[:1] in "\"'" and rest[-1:] == rest[:1] and len(rest) >= 2:
        return rest[1:-1]
    return _resolve(rest)


def _parse_block(lines: list[tuple[int, str]], i: int, indent: int):
    out: dict = {}
    while i < len(lines) and lines[i][0] == indent:
        text = lines[i][1]
        m = _KEY.match(text)
        if not m:
            raise MiniYamlError(f"cannot parse line: {text!r}")
        key = m.group("k")
        if key[:1] in "\"'":
            key = key[1:-1]
        rest = (m.group("v") or "").strip()
        i += 1
        if rest in (">", "|", ">-", "|-"):
            parts = []
            while i < len(lines) and lines[i][0] > indent:
                parts.append(lines[i][1].strip())
                i += 1
            joined = (" " if rest.startswith(">") else "\n").join(parts)
            out[key] = joined if rest.endswith("-") else joined + "\n"
        elif rest == "":
            if i < len(lines) and lines[i][0] > indent:
                out[key], i = _parse_block(lines, i, lines[i][0])
            else:
                out[key] = None
        else:
            out[key] = _inline(rest)
    return out, i


def mini_load(text: str) -> Any:
    lines: list[tuple[int, str]] = []
    for raw in text.splitlines():
        stripped = _strip_comment(raw.replace("\t", "    "))
        if not stripped.strip():
            continue
        if stripped.lstrip().startswith("- "):
            raise MiniYamlError("block sequences are not supported by the fallback parser")
        lines.append((len(stripped) - len(stripped.lstrip()), stripped.strip()))
    if not lines:
        return None
    data, i = _parse_block(lines, 0, lines[0][0])
    if i != len(lines):
        raise MiniYamlError(f"unparsed content near line {i}")
    return data


def safe_load(stream) -> Any:
    text = stream.read() if hasattr(stream, "read") else str(stream)
    try:
        import yaml  # type: ignore

        if getattr(yaml, "__shim__", False):  # 대체 모듈이 등록된 경우 다시 자기 자신을 부르지 않는다
            return mini_load(text)
        return yaml.safe_load(text)
    except ImportError:
        return mini_load(text)


def load_file(path: str | Path) -> Any:
    return safe_load(Path(path).read_text(encoding="utf-8"))


def ensure_yaml_module() -> None:
    """audhat_score.py는 `import yaml`을 모듈 맨 위에서 한다. PyYAML이 없으면 같은 이름의 얇은 대체 모듈을 등록한다."""
    if "yaml" in sys.modules:
        return
    try:
        import yaml  # noqa: F401
    except ImportError:
        shim = types.ModuleType("yaml")
        shim.safe_load = safe_load  # type: ignore[attr-defined]
        shim.__shim__ = True  # type: ignore[attr-defined]
        shim.__spec__ = importlib.machinery.ModuleSpec("yaml", None)  # find_spec("yaml")이 ValueError를 내지 않게 한다
        sys.modules["yaml"] = shim
