"""지시키 누르기 새 채점: 정답 판정과 오류 분류(순수 함수, Qt·파일 의존 없음).

- 정답 판정: 누른 키 순서(F, J, Space)가 정답 키 순서와 정확히 같을 때만 정답이다. 틀렸다가 고쳐도 오답이다.
- 채터링 제외: 같은 키가 바로 앞 입력과 chatter_ms 이내에 다시 들어오면 버튼 신호 문제로 보고 판정 전에 뺀다.
- 오류 분류: 오답이면 누른 순서와 정답 순서를 편집 거리(삽입·삭제·교체 각 1)로 정렬해 이유를 모두 기록한다.
    SHT 횟수 부족(어떤 지시의 키가 모자람) / INS 횟수 초과(어떤 지시의 키가 남음) / NEG 부정 위반("누르지 마" 자리의 키)
    WRG 다른 키(정답 키 자리에 다른 키) / EXT 추가 입력(어느 지시에도 속하지 않는 입력, 예: 맨 앞에 잘못 누른 키) / NRS 무응답
    TDL 지시 구분(Space) 오류: 점수에 넣지 않는 설명용 표시.
  같은 오류를 지시마다 1건으로 센다(한 지시에서 키가 여러 개 모자라도 SHT 1건).
- 맞추는 방법이 여럿이면 extra_input_policy로 고른다: "leading" = 앞쪽 입력을 추가 입력으로 본다(기본), "trailing" = 뒤쪽 입력을 추가 입력으로 본다.
- 자기 수정(참고 표시): 오답인데 틀린 입력 뒤에 정답 순서가 처음부터 끝까지 이어지면(응답의 끝부분이 정답 전체와 같음) 표시한다. 판정은 그대로 오답이다.
"""
from __future__ import annotations

SPACE = "/"  # 응답 문자열에서 지시 사이 Space를 나타내는 문자(엔진 입력 형식)
POLICIES = ("leading", "trailing")


def target_string(instr: list[dict]) -> str:
    """지시 목록 -> 정답 키 문자열. 지시마다 키를 count번, 부정 지시는 비워 두고, 지시 사이는 Space("/")로 잇는다."""
    return SPACE.join("" if x["type"] == "neg" else x["key"] * x["count"] for x in instr)


def filter_chatter(presses: list[tuple[str, float]], chatter_ms: float | None) -> tuple[list[tuple[str, float]], int]:
    """(키, 시각 ms) 목록에서 같은 키가 바로 앞 같은 키 입력보다 chatter_ms 이내에 다시 들어온 것을 뺀다. (남은 입력, 뺀 개수)."""
    if not chatter_ms or chatter_ms <= 0:
        return list(presses), 0
    kept: list[tuple[str, float]] = []
    last_time: dict[str, float] = {}
    dropped = 0
    for key, t in sorted(presses, key=lambda p: p[1]):
        if key in last_time and t - last_time[key] <= chatter_ms:
            dropped += 1
            last_time[key] = t  # 신호가 계속 떨리면 이어서 뺀다
            continue
        last_time[key] = t
        kept.append((key, t))
    return kept, dropped


def _align(target: str, response: str, policy: str) -> list[tuple]:
    """편집 거리 정렬. 연산 목록: ("match"|"sub", ti, rj), ("del", ti), ("ins", rj). 최소 수정이 여럿이면 policy로 고른다."""
    m, n = len(target), len(response)
    dp = [[0] * (n + 1) for _ in range(m + 1)]  # dp[i][j] = target[i:]와 response[j:]를 맞추는 최소 수정 수
    for i in range(m, -1, -1):
        for j in range(n, -1, -1):
            if i == m:
                dp[i][j] = n - j
            elif j == n:
                dp[i][j] = m - i
            else:
                dp[i][j] = min(dp[i + 1][j + 1] + (0 if target[i] == response[j] else 1), dp[i + 1][j] + 1, dp[i][j + 1] + 1)
    order = ("ins", "diag", "del") if policy == "leading" else ("diag", "del", "ins")
    ops: list[tuple] = []
    i = j = 0
    while i < m or j < n:
        here = dp[i][j]
        choice = None
        for move in order:
            if move == "ins" and j < n and dp[i][j + 1] + 1 == here:
                choice = move
            elif move == "del" and i < m and dp[i + 1][j] + 1 == here:
                choice = move
            elif move == "diag" and i < m and j < n and dp[i + 1][j + 1] + (0 if target[i] == response[j] else 1) == here:
                choice = move
            if choice:
                break
        if choice == "ins":
            ops.append(("ins", j))
            j += 1
        elif choice == "del":
            ops.append(("del", i))
            i += 1
        else:
            ops.append(("match" if target[i] == response[j] else "sub", i, j))
            i += 1
            j += 1
    return ops


def classify(instr: list[dict], response: str, policy: str = "leading") -> dict:
    """한 문제를 판정한다.
    반환: correct, reasons([(코드, 지시 번호 0부터 또는 None)] 중복 없이 순서대로), self_corrected, first_ok(첫 입력이 정답의 첫 키와 같은가), target."""
    if policy not in POLICIES:
        raise ValueError(f"extra_input_policy must be one of {POLICIES}")
    target = target_string(instr)
    first_ok = bool(response) and bool(target) and response[0] == target[0]
    if response == target:
        return {"correct": True, "reasons": [], "self_corrected": False, "first_ok": first_ok, "target": target}
    if response == "":
        return {"correct": False, "reasons": [("NRS", None)], "self_corrected": False, "first_ok": False, "target": target}
    segment_of = []  # 정답 문자 위치 -> 그 문자가 속한 지시 번호
    seg = 0
    for ch in target:
        segment_of.append(seg)
        if ch == SPACE:
            seg += 1
    reasons: list[tuple] = []

    def add(code: str, index) -> None:
        if (code, index) not in reasons:
            reasons.append((code, index))

    def extra_key_owner(seg_index: int) -> str:
        return "NEG" if instr[seg_index]["type"] == "neg" else "INS"

    consumed = 0  # 지금까지 지나온 정답 글자 수(삽입이 어느 지시 자리에서 일어났는지 정하는 데 쓴다)
    for op in _align(target, response, policy):
        kind = op[0]
        if kind == "ins":
            if response[op[1]] == SPACE:
                add("TDL", None)  # 남는 Space
            elif consumed == 0:  # 정답의 첫 글자보다 앞에 눌린 입력
                if instr[0]["type"] == "neg":
                    add("NEG", 0)  # 첫 지시가 "누르지 마"이면 그 자리의 키다
                elif response[op[1]] == target[0]:
                    add("INS", 0)  # 첫 지시의 키를 하나 더 누른 것(같은 키)
                else:
                    add("EXT", None)  # 어느 지시에도 속하지 않는 입력(예: 맨 앞에 잘못 누른 키)
            else:
                seg_index = min(sum(1 for ch in target[:consumed] if ch == SPACE), len(instr) - 1)
                add(extra_key_owner(seg_index), seg_index)
            continue
        consumed += 1
        if kind == "match":
            continue
        if kind == "del":
            if target[op[1]] == SPACE:
                add("TDL", None)  # 모자란 Space
            else:
                add("SHT", segment_of[op[1]])
            continue
        t_ch, r_ch = target[op[1]], response[op[2]]  # 교체
        seg_index = segment_of[op[1]]
        if t_ch != SPACE and r_ch != SPACE:
            add("WRG", seg_index)
        elif t_ch != SPACE:  # 키 자리에 Space
            add("SHT", seg_index)
            add("TDL", None)
        else:  # Space 자리에 키
            add(extra_key_owner(seg_index), seg_index)
            add("TDL", None)
    self_corrected = len(response) > len(target) and response.endswith(target)
    return {"correct": False, "reasons": reasons, "self_corrected": self_corrected, "first_ok": first_ok, "target": target}
