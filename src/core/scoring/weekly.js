// 주간 요소별 결산. 파이썬 audhat_score.py 의 weekly() 와 같은 규칙.
// 엔진(engine.js)의 profile()은 값이 없으면 null을 돌려주지만, 이 함수는 화면에 보일 문구("가중치 미설정", "자료 부족")를 돌려준다.
// 반올림은 하지 않는다(파이썬은 R을 소수 3자리, index를 소수 1자리로 반올림해서 내보낸다. 비교 테스트가 같은 반올림을 적용한다).
import { elems, scoreActivity } from './engine.js';

/**
 * sessions: [{ 활동id: 입력, _meta?: { test: true } }, ...]
 * 반환: { 요소id: { R, index } | "가중치 미설정" | "자료 부족" }
 */
export function weekly(cfg, sessions) {
  const E = elems(cfg);
  const w = cfg.weekly;
  const L = {};
  const X = {};
  E.forEach((k) => { L[k] = 0; X[k] = 0; });
  for (const ev of sessions) {
    if (ev._meta?.test && cfg.test_mode.exclude_session_from_weekly) continue; // 테스트 세션은 주간 결산에서 제외
    for (const [aid, data] of Object.entries(ev)) {
      if (aid === '_meta') continue;
      const r = scoreActivity(cfg, aid, data);
      const m = w.activity_multiplier[aid] ?? 1.0;
      E.forEach((k) => { L[k] += m * r.L[k]; X[k] += m * r.X[k]; });
    }
  }
  const anyWeight = (k) =>
    Object.values(cfg.activities).some((a) => Object.values(a.weights).some((row) => Math.abs(row[k]) > 0));
  const out = {};
  for (const k of E) {
    if (!X[k] && !anyWeight(k)) {
      out[k] = cfg.report.unset_weight_label; // 요소의 가중치가 전부 0이면 점수 대신 이 문구 (0점이 아니다)
    } else if (!X[k] || (w.min_valid_opportunities !== null && w.min_valid_opportunities !== undefined && X[k] < w.min_valid_opportunities)) {
      out[k] = cfg.report.insufficient_data_label;
    } else {
      const r = L[k] / X[k];
      out[k] = { R: r, index: 100 * (1 - Math.min(1, r)) };
    }
  }
  return out;
}
