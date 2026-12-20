"""상담가 화면 테스트 공용 도우미(테스트 파일 아님): 합성 dictation 세션과 위젯 텍스트 추출."""
from datetime import datetime

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from PyQt5.QtWidgets import QComboBox, QLabel, QProgressBar, QTableWidget, QWidget

from activities.dictation.question_bank import load_question_bank
from activities.dictation.schema import CounselorReview, TrialRecord, WordLevelError
from activities.dictation.scoring import compute_order_accuracy_score, compute_sentence_meaning_score
from report.dictation_report import build_session_summary

SESSION_ID = "SESSION_20261008_100000_abc123"
USER_ID = "u_report"


def _err(error_type, word, **kw):
    return WordLevelError(error_type=error_type, word_id=word, surface_form="x", pos_role="head_noun", **kw)


def make_dictation_trials(session_id: str = SESSION_ID, user_id: str = USER_ID) -> list[TrialRecord]:
    """6문장(2문항 x 3블록): 정답, 누락+추가, 발음유사, 무관 대체, 인접 도치, 무응답(VAD 이상)."""
    sentences = load_question_bank()[:6]
    error_sets = [
        [],
        [_err("omission", "w1", word_position_ratio="early"),
         WordLevelError(error_type="insertion", response_form="아주", pos_role="modifier", word_position_ratio="middle")],
        [_err("substitution", "w2", response_form="b", sub_type="phonetic_similar", word_position_ratio="middle")],
        [_err("substitution", "w1", response_form="b", sub_type="unrelated", is_semantic_similar=None,
              word_position_ratio="early")],
        [_err("transposition", "w1", transposition_type="adjacent", paired_word_id="w2", original_position=1,
              response_position=2)],
        [_err("omission", "w1", word_position_ratio="early"), _err("omission", "w2", word_position_ratio="middle")],
    ]
    delays = [1.2, 1.6, 0.9, 1.4, 2.8, None]
    durations = [8.0, 9.5, 7.0, 8.5, 10.0, 1.0]
    trials = []
    for i, (sentence, errors) in enumerate(zip(sentences, error_sets), start=1):
        stt = sentence.text if not errors else sentence.text.replace(sentence.text.split()[0], "")
        if i == 6:
            stt = ""
        trials.append(TrialRecord(
            session_id=session_id, user_id=user_id, sentence_id=sentence.sentence_id, trial_index=i,
            sentence_word_count=sentence.word_count, sentence_difficulty_level=sentence.difficulty_level,
            block_index=(i + 1) // 2, session_elapsed_time_sec=30.0 * i, trial_duration_sec=durations[i - 1],
            signal_timestamp=datetime(2026, 10, 8, 10, 0, i).isoformat(),
            speech_start_timestamp=None if delays[i - 1] is None else datetime(2026, 10, 8, 10, 0, i).isoformat(),
            response_delay_sec=delays[i - 1], original_text=sentence.text, stt_text=stt, word_level_errors=errors,
            sentence_meaning_score=compute_sentence_meaning_score(sentence.word_count, errors),
            order_accuracy_score=compute_order_accuracy_score(sentence.word_count, errors),
            counselor_review=CounselorReview(),
        ))
    return trials


def make_dictation_summary(trials=None):
    trials = trials or make_dictation_trials()
    return build_session_summary(trials[0].session_id, trials[0].user_id, trials)


def figure_summary(figure) -> list:
    out = []
    for ax in figure.axes:
        entry = {"title": ax.get_title(), "xlabel": ax.get_xlabel(), "ylabel": ax.get_ylabel()}
        entry["lines"] = [[list(map(float, l.get_xdata())) if _numeric(l.get_xdata()) else list(map(str, l.get_xdata())),
                           [round(float(v), 6) for v in l.get_ydata()]] for l in ax.lines]
        entry["bars"] = [round(float(p.get_height()), 6) for p in ax.patches if hasattr(p, "get_height")]
        entry["points"] = [[round(float(v), 6) for pair in c.get_offsets() for v in pair] for c in ax.collections]
        out.append(entry)
    return out


def _numeric(values) -> bool:
    try:
        [float(v) for v in values]
        return True
    except (TypeError, ValueError):
        return False


def widget_texts(widget: QWidget) -> dict:
    """위젯 트리의 표시 텍스트를 구조적으로 추출한다(라벨, 표 셀, 진행 막대, 콤보, 차트 요약)."""
    labels, tables, bars, combos, charts = [], [], [], [], []
    for label in widget.findChildren(QLabel):
        if label.text().strip():
            labels.append(label.text())
    for table in widget.findChildren(QTableWidget):
        header = [table.horizontalHeaderItem(c).text() if table.horizontalHeaderItem(c) else ""
                  for c in range(table.columnCount())]
        rows = [[(table.item(r, c).text() if table.item(r, c) else "") for c in range(table.columnCount())]
                for r in range(table.rowCount())]
        tables.append({"header": header, "rows": rows})
    for bar in widget.findChildren(QProgressBar):
        bars.append([bar.value(), bar.text()])
    for combo in widget.findChildren(QComboBox):
        combos.append([combo.itemText(i) for i in range(combo.count())])
    for canvas in widget.findChildren(FigureCanvasQTAgg):
        charts.append(figure_summary(canvas.figure))
    return {"labels": labels, "tables": tables, "bars": bars, "combos": combos, "charts": charts}
