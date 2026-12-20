from dataclasses import dataclass

from activities.voice_reaction.config import IMPLAUSIBLE_MS, NEXT_TARGET_MARGIN_MS, NORMAL_MS, WINDOW_MS
from activities.voice_reaction.schema import AdditionalError, Press, Problem, UtteranceEvent


@dataclass
class _UtteranceWindow:
    index: int
    onset_ts: float
    offset_ts: float
    window_end_ts: float  # 다음 발화 onset, 마지막 발화는 +inf


class ProblemAttributor:
    """실시간 키입력을 발화에 귀속시키고(record_press), 문제 종료 후 분류를 계산한다(finalize)."""

    def __init__(self, session_id: str, problem_index: int, problem: Problem, onsets_ts: list[float]):
        """onsets_ts: 각 발화의 실제 재생 시작 시각(오디오 클록 기준 perf_counter)."""
        self.session_id = session_id
        self.problem_index = problem_index
        self.problem = problem
        self._presses: list[Press] = []

        self._windows: list[_UtteranceWindow] = []
        for i, u in enumerate(problem.utterances):
            onset = onsets_ts[i]
            offset = onset + u.duration_ms / 1000
            window_end = onsets_ts[i + 1] if i + 1 < len(onsets_ts) else float("inf")
            self._windows.append(_UtteranceWindow(i, onset, offset, window_end))

        self._t0 = onsets_ts[0]

    def record_press(
        self, key: str, press_ts: float, event_type: str = "KeyPress", is_autorepeat: bool = False
    ) -> Press:
        utt_idx, in_gap, pre_onset = self._attribute(press_ts)
        onset = self._windows[utt_idx].onset_ts
        rt_ms = (press_ts - onset) * 1000
        t_ms = (press_ts - self._t0) * 1000

        press = Press(
            session_id=self.session_id,
            problem_index=self.problem_index,
            utterance_index=utt_idx,
            key=key,
            t_ms=t_ms,
            rt_ms=rt_ms,
            in_gap=in_gap,
            pre_onset=pre_onset,
            rt_implausible=rt_ms < IMPLAUSIBLE_MS,
            t_abs_ms=press_ts * 1000,
            utt_onset_abs_ms=onset * 1000,
            event_type=event_type,
            is_autorepeat=is_autorepeat,
        )
        self._presses.append(press)
        return press

    def _attribute(self, press_ts: float) -> tuple[int, bool, bool]:
        first = self._windows[0]
        if press_ts < first.onset_ts:
            return 0, False, True

        for w in self._windows:
            if w.onset_ts <= press_ts < w.window_end_ts:
                return w.index, press_ts >= w.offset_ts, False

        return self._windows[-1].index, True, False

    def presses(self) -> list[Press]:
        return list(self._presses)

    def finalize(self) -> list[UtteranceEvent]:
        events = []
        for w in self._windows:
            u = self.problem.utterances[w.index]
            utt_presses = sorted((p for p in self._presses if p.utterance_index == w.index), key=lambda p: p.t_ms)

            event = UtteranceEvent(
                session_id=self.session_id,
                problem_index=self.problem_index,
                script_id=self.problem.script_id,
                script_speaker=u.script_speaker,
                tts_voice_id=u.tts_voice_id,
                is_reference=u.is_reference,
                prev_speaker=u.prev_speaker,
                is_first=u.is_first,
                is_transition=u.is_transition,
                correct_key=u.correct_key,
                primary_outcome=None,
                first_rt_ms=None,
                file=u.file,
                duration_ms=u.duration_ms,
            )

            if u.is_transition:
                self._classify_transition(event, u, utt_presses, w)
            else:
                self._classify_non_transition(event, utt_presses)

            events.append(event)
        return events

    def _classify_transition(self, event: UtteranceEvent, u, utt_presses: list[Press], w: _UtteranceWindow | None = None) -> None:
        if not utt_presses:
            event.primary_outcome = "Miss"
            return

        primary = utt_presses[0]
        rt = primary.rt_ms
        event.first_rt_ms = rt

        # [v2 안전 규칙] 창의 끝은 (다음 발화 시작 - 마진)을 넘지 않는다. 마지막 발화는 제한 없음.
        cap = float("inf")
        if w is not None and NEXT_TARGET_MARGIN_MS is not None and w.window_end_ts != float("inf"):
            cap = (w.window_end_ts - w.onset_ts) * 1000 - NEXT_TARGET_MARGIN_MS
        normal_end, window_end = min(NORMAL_MS, cap), min(WINDOW_MS, cap)
        if rt <= normal_end:
            event.primary_outcome = "Correct" if primary.key == u.correct_key else "Incorrect"
        elif rt <= window_end:
            event.primary_outcome = "Late_Correct" if primary.key == u.correct_key else "Late_Incorrect"
        else:
            event.primary_outcome = "Out_of_window_Incorrect"

        for p in utt_presses[1:]:
            relation = "same_key" if p.key == primary.key else "other_key"
            event.additional_errors.append(AdditionalError(context="post_primary", key=p.key, key_relation=relation))

    def _classify_non_transition(self, event: UtteranceEvent, utt_presses: list[Press]) -> None:
        context = "first_utterance" if event.is_first else "non_transition"
        if not utt_presses:
            event.correct_rejection = True
            return
        for p in utt_presses:
            event.additional_errors.append(AdditionalError(context=context, key=p.key))
