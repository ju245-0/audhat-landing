"""노래 속 단어 찾기 타이밍 그림: 곡마다 정답 시각, hit·late 범위, 실제 누른 시점이 채점 판정대로 그려진다."""
import sys
from pathlib import Path

from PyQt5.QtWidgets import QApplication

sys.path.insert(0, str(Path(__file__).parent))
from test_song_word_scoring import ON_TIME, TARGETS, _eval, _raw  # noqa: E402

from ui.counselor.song_timeline import SongTimeline, data_from_rows, timeline_panel  # noqa: E402

_APP = QApplication.instance() or QApplication([])


def _data():
    ev = _eval(_raw([ON_TIME[0], ON_TIME[1], ON_TIME[2], TARGETS[3] + 1000, 3000, 21000], "5"))
    return data_from_rows("곡 1", ev["rows"], 800, 400)


def test_data_uses_the_scoring_verdicts_without_judging_again():
    data = _data()
    assert [t["result"] for t in data.targets] == ["HIT", "HIT", "HIT", "LAT", "OMI"]
    assert [t["t"] for t in data.targets] == TARGETS and data.targets[4]["press"] is None  # miss는 누른 시점이 없다
    assert len(data.extras) == 2 and (data.hit_ms, data.late_ms) == (800.0, 400.0)


def test_timeline_widget_draws_and_is_wide_enough_for_the_whole_song():
    widget = SongTimeline(_data())
    widget.resize(max(widget.minimumWidth(), 900), 170)
    image = widget.grab().toImage()
    colors = {image.pixelColor(x, y).name() for x in range(0, image.width(), 3) for y in range(0, image.height(), 3)}
    assert {"#cfe8e4", "#f6e3b4"} <= colors  # hit 범위(청록)와 late 범위(노랑) 띠가 서로 다른 색으로 그려진다
    assert any(c in colors for c in ("#2f7d73", "#d98e1f", "#c0504d"))  # hit·late·추가 입력 표시
    assert widget.minimumWidth() >= (TARGETS[-1] / 1000) * 40


def test_one_picture_per_song_in_the_panel():
    panel = timeline_panel([_data(), _data(), _data()])
    assert len(panel.findChildren(SongTimeline)) == 3
    assert len(timeline_panel([]).findChildren(SongTimeline)) == 0
