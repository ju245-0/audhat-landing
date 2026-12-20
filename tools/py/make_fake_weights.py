"""테스트 전용 가짜 가중치 파일을 만든다: tests/fixtures/fake_weights_for_test.json

- 모든 활동(8개) x 모든 칸(오류 53 + 지표 80) x 모든 요소(6)를 채운다. 0이 섞여 있고 값은 규칙적으로 정한 임의 값이다.
- 오류 행은 합이 1.0(v1 규칙과 같은 모양), 지표 행은 0~3의 정수.
- 이 값은 의미가 없다. 파이썬과 JS의 계산이 같은지 확인하는 데만 쓴다. 앱 코드(src/)는 이 파일을 읽지 않는다.
"""
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "legacy_python"))

from core.constructs import elements, matrix  # noqa: E402
from core.scoring import yaml_compat  # noqa: E402
from core.scoring.engine import config_path  # noqa: E402

cfg = yaml_compat.load_file(config_path())
ids = elements.element_ids()
skeleton = matrix.build_skeleton(cfg)

weights: dict = {}
for ai, (aid, cells) in enumerate(skeleton.items()):
    weights[aid] = {}
    for ki, key in enumerate(cells):
        if key.startswith("error:"):
            raw = [(ai * 3 + ki * 5 + ei * 2) % 4 for ei in range(len(ids))]
            if not any(raw):
                raw[(ai + ki) % len(ids)] = 1
            total = sum(raw)
            row = [round(v / total, 4) for v in raw]
        else:
            row = [(ai * 2 + ki * 3 + ei) % 4 for ei in range(len(ids))]
            if not any(row):
                row[(ai + ki) % len(ids)] = 1
        weights[aid][key] = dict(zip(ids, row))

out = {
    "_comment": "테스트 전용 가짜 가중치. 값에 의미가 없다. 파이썬과 JS의 계산이 같은지 비교하는 데만 쓰며, 앱 코드(src/)는 이 파일을 읽지 않고 빌드에도 들어가지 않는다. 실제 가중치는 src/config/construct_weights.json(전부 0). tools/py/make_fake_weights.py로 만든다.",
    "version": 1,
    "elements": ids,
    "weights": weights,
}
dest = ROOT / "tests" / "fixtures" / "fake_weights_for_test.json"
dest.parent.mkdir(parents=True, exist_ok=True)
dest.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
nz = sum(1 for a in weights.values() for r in a.values() for v in r.values() if v)
total = sum(len(r) for a in weights.values() for r in a.values())
print(f"가짜 가중치: 값 {total}개 중 0이 아닌 값 {nz}개 -> {dest.relative_to(ROOT)}")
