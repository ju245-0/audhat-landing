/* AUDHAT 오류 자동 분류 + 점수 계산 엔진 (config 기반)
 * legacy_python/docs/audhat_scoring/audhat_engine.js 를 ES 모듈로 옮긴 것이다. 규칙 코드는 바꾸지 않았고,
 * 전역 스크립트 감싸기((function (root) {...}))만 export 로 바꿨다. 규칙을 바꿀 때는 파이썬 쪽과 비교 테스트를 함께 고친다.
 * 원본과 다른 곳(웹 변경): scoreActivity 안에서 반응시간을 min_rt_ms 로 거르는 부분(주석 포함 4줄, 표시: "[웹 변경]"). 그 밖의 규칙 줄은 원본과 같다.
 * 분류기: songWord / voiceReact / flagGame / repeatSay / memoryAnswer
 * 점수: scoreActivity / profile (audhat_score.py 와 같은 규칙. 주간 결산 weekly 는 weekly.js)
 */
/* eslint-disable */

  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const pstdev = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const num = (s) => { const v = parseFloat(String(s).replace(/,/g, "")); return Number.isFinite(v) ? v : null; };
  const evt = (code, extra) => Object.assign({ code, c: undefined, attr: undefined, detail: "", orig: code }, extra || {});

  /* ---------------- 점수 ---------------- */
  function weightRow(act, code, attr) {
    const k = attr && act.weights[code + ":" + attr] ? code + ":" + attr : code;
    return act.weights[k];
  }
  function elems(cfg) { return Object.keys(cfg.elements).filter((k) => cfg.elements[k].weighted); }
  // target_nontarget: 기회가 있는 쪽(목표, 비목표, 사후 보고)만 남기고 가중치를 다시 나눔
  function activeSides(act, d) {
    const cnt = { target: d.n || 0, nontarget: d.n_nt || 0, report: d.n_rep || 0 };
    const w = {}; let tot = 0;
    Object.keys(act.score_side_weights).forEach((k) => { if (cnt[k] > 0) { w[k] = act.score_side_weights[k]; tot += w[k]; } });
    const out = {}; Object.keys(w).forEach((k) => (out[k] = { n: cnt[k], w: tot ? w[k] / tot : 0 }));
    return out;
  }
  function nEff(act, d) {
    if (act.score_method === "hit_late_extra") return d.n + d.errors.filter((e) => e.code === "COM").length;   // 정답 수 + 추가 입력 수
    if (act.score_method !== "target_nontarget") return d.n;
    return Object.values(activeSides(act, d)).reduce((s, x) => s + x.n, 0);
  }
  function sideFactor(act, d, code) {
    if (act.score_method !== "target_nontarget") return 1;
    const side = (act.error_sides || {})[code] || "target", sd = activeSides(act, d)[side];
    if (!sd) return 0;
    return sd.w * nEff(act, d) / sd.n;
  }
  function maxBurden(act, d, E) {
    const N = nEff(act, d), X = {};
    if (act.score_method === "hit_late_extra") {   // 점수에 안 들어가는 오류(사후 보고 CNT)는 기회 1개(보고 1회)로 따로 센다
      const outside = act.outside_score_codes || [];
      const main = Object.entries(act.weights).filter(([key]) => !outside.includes(key.split(":")[0])).map(([, r]) => r);
      E.forEach((k) => (X[k] = N * mean(main.map((r) => r[k]))));
      outside.forEach((code) => {
        const rows = Object.entries(act.weights).filter(([key]) => key.split(":")[0] === code).map(([, r]) => r);
        if (rows.length) E.forEach((k) => (X[k] += (d.n_rep || 0) * mean(rows.map((r) => r[k]))));
      });
      return X;
    }
    if (act.score_method !== "target_nontarget") {
      const rows = Object.values(act.weights); E.forEach((k) => (X[k] = N * mean(rows.map((r) => r[k])))); return X;
    }
    E.forEach((k) => (X[k] = 0));
    const sides = activeSides(act, d);
    Object.keys(sides).forEach((side) => {
      const codes = Object.keys(act.error_sides).filter((c) => act.error_sides[c] === side);
      const rows = Object.entries(act.weights).filter(([key]) => codes.includes(key.split(":")[0])).map(([, r]) => r);
      if (rows.length) E.forEach((k) => (X[k] += N * sides[side].w * mean(rows.map((r) => r[k]))));
    });
    return X;
  }

  function scoreActivity(cfg, aid, d) {
    const act = cfg.activities[aid], E = elems(cfg), sev = cfg.scoring.severity;
    const L = {}; E.forEach((k) => (L[k] = 0));
    const rows = [], outside = act.outside_score_codes || []; let Ls = 0;
    d.errors.forEach((e) => {
      const def = cfg.error_types[e.code];
      if (!def || !def.in_score) return;
      if (!act.weights[e.code] && !(e.attr && act.weights[e.code + ":" + e.attr])) return;   // 이 활동에서 쓰지 않는 코드(정정 오입력)
      const base = e.c !== undefined ? e.c : (sev[e.code] !== undefined ? sev[e.code] : sev.default);
      const c = base * sideFactor(act, d, e.code);
      const row = weightRow(act, e.code, e.attr);
      E.forEach((k) => { L[k] += c * row[k]; });
      if (!outside.includes(e.code)) Ls += c;   // v2: 활동 점수(B, S)는 요소 가중치와 무관하다. v1은 행의 합(=1.0)을 곱했으므로 결과가 같다
    });
    const N = nEff(act, d);
    const sc = cfg.scoring.activity_score;
    let B = N ? Ls / N : null;
    let S = B === null ? null : sc.scale * (1 - (sc.clamp ? Math.min(1, B) : B));
    if (act.score_method === "item_accuracy" && d.items) {   // 문항 단위 정답률: 오류(설명용 TDL 포함)가 하나라도 붙은 문항은 오답
      const wrong = new Set(d.errors.filter((e) => e.item !== undefined && e.item !== null).map((e) => e.item)).size;
      S = sc.scale * (d.items - wrong) / d.items;
    }
    const X = maxBurden(act, d, E);
    // 반응 시간
    const rtCfg = act.rt || {};
    const scored = rtCfg.enabled && !rtCfg.record_only;
    // [웹 변경] 파이썬 참조 구현(audhat_score.py)처럼 점수 계산 안에서도 min_rt_ms 미만의 반응시간을 거른다(지시키 누르기 10ms).
    // 분류기가 이미 거른 목록이 들어오면 결과는 같다(두 번 걸러도 같음). 목록을 직접 넣을 때 파이썬과 같아지게 하려는 안전장치.
    const minRtMs = rtCfg.min_rt_ms;
    const rts = (d.rt || []).filter((x) => minRtMs === null || minRtMs === undefined || x >= minRtMs);
    let rt = null;
    if (rts.length) {
      const m = cfg.scoring.rt_metric, minN = rtCfg.min_trials !== undefined && rtCfg.min_trials !== null ? rtCfg.min_trials : m.min_trials;
      rt = { n: rts.length, median: median(rts), min: Math.min(...rts), max: Math.max(...rts), record_only: !!rtCfg.record_only };
      if (!rtCfg.record_only && minN !== null && minN !== undefined && rts.length >= minN) {
        rt[m.statistic] = m.statistic === "cv" ? pstdev(rts) / mean(rts) : pstdev(rts);
      } else if (!rtCfg.record_only) rt.note = "최소 시행 수 미확정 또는 미달: 변동성 미산출";
      else if (rts.length >= 2) rt.cv = pstdev(rts) / mean(rts);
    }
    let rtPen = null, S_err = S;
    const rs = act.rt_scoring;
    if (rs && rs.enabled && rts.length && scored && B !== null && [rs.floor_ms, rs.ceiling_ms, rs.weight].every((v) => v !== null && v !== undefined)) {
      rtPen = clamp01((median(rts) - rs.floor_ms) / (rs.ceiling_ms - rs.floor_ms));
      const Bt = (1 - rs.weight) * Math.min(1, B) + rs.weight * rtPen;
      S = sc.scale * (1 - Bt);
    }
    // 자료 부족 판정
    let insufficient = null;
    if (act.alignment_fail_max !== undefined && d.aln_rate !== undefined && d.aln_rate > act.alignment_fail_max) insufficient = "정렬 실패 비율 " + (d.aln_rate * 100).toFixed(0) + "% > " + (act.alignment_fail_max * 100) + "%";
    if (!N) insufficient = "유효 기회 없음";
    return { L, X, N, B, S, S_err, rt, rtPen, insufficient };
  }

  function profile(cfg, items) {   // items: [{aid, data}]
    const E = elems(cfg), tL = {}, tX = {}; E.forEach((k) => { tL[k] = 0; tX[k] = 0; });
    items.forEach(({ aid, data }) => {
      const r = scoreActivity(cfg, aid, data);
      const m = (cfg.weekly.activity_multiplier || {})[aid] || 1;
      E.forEach((k) => { tL[k] += m * r.L[k]; tX[k] += m * r.X[k]; });
    });
    const minOpp = cfg.weekly.min_valid_opportunities;
    const out = {};
    E.forEach((k) => {
      if (!tX[k] || (minOpp !== null && minOpp !== undefined && tX[k] < minOpp)) out[k] = null;
      else { const r = tL[k] / tX[k]; out[k] = { R: r, index: 100 * (1 - Math.min(1, r)), L: tL[k], X: tX[k] }; }
    });
    return out;
  }

  /* ---------------- 분류기: 버튼 활동 ---------------- */
  function splitSegments(opps, duration) {   // 노래 속 단어 찾기 초반/후반: 목표 기회 {kind:"T", t, res, rt}, 추가 입력 {kind:"E", t, res:"COM"}
    const half = duration / 2, seg = [{ name: "초반", T: 0, hit: 0, omi: 0, com: 0, lat: 0, rt: [] }, { name: "후반", T: 0, hit: 0, omi: 0, com: 0, lat: 0, rt: [] }];
    opps.forEach((o) => {
      const s = seg[o.t < half ? 0 : 1];
      if (o.kind === "T") { s.T++; if (o.res === "HIT") { s.hit++; s.rt.push(o.rt); } else if (o.res === "LAT") { s.lat++; s.rt.push(o.rt); } else s.omi++; }
      else s.com++;
    });
    return seg.map((s) => ({ name: s.name, 목표기회: s.T, HIT율: s.T ? s.hit / s.T : null, 누락률: s.T ? s.omi / s.T : null, 추가입력: s.com, RT중앙값: median(s.rt) }));
  }

  /* 노래 속 단어 찾기: 정답(목표 단어 시각) 하나마다 hit / late / miss + 추가 입력.
     hit = 정답 시각 ~ +hit 범위(windowMs) 안에서 처음 누름, late = 그 뒤 ~ +late 범위(lateTolMs) 안에서 처음 누름(오류 크기 = 1 - late_weight),
     miss(OMI) = 둘 다 안 누름. 추가 입력(COM) = 범위 밖 입력, 이미 처리된 정답에 또 누른 입력, 정답 시각보다 일찍 누른 입력.
     두 정답의 범위가 겹치면 입력은 아직 처리되지 않은 가장 이른 정답에 배정한다. 범위 경계는 포함한다. 비목표 기회·정상 거부는 없다. */
  function songWord(cfg, inp) {
    const W = inp.windowMs || 0, tol = inp.lateTolMs || 0, act = cfg.activities.song_word, implaus = (act.rt || {}).implausible_ms || 150;
    const lateWeight = (act.late_hit || {}).weight !== undefined ? act.late_hit.weight : 0.5;
    const targets = [...inp.targets].sort((a, b) => a - b);
    const notes = [];
    // [v2 안전 규칙] marginMs가 없으면(null/undefined) 끝을 줄이지 않는다(v1 동작). 있으면 어떤 범위의 끝도 (다음 정답 시각 - marginMs)을 넘지 않는다
    const margin = inp.marginMs === undefined || inp.marginMs === null ? null : inp.marginMs;
    const caps = targets.map((t, i) => (margin === null || i + 1 >= targets.length ? Infinity : targets[i + 1] - margin));
    const hitEnd = targets.map((t, i) => Math.min(t + W, caps[i])), lateEnd = targets.map((t, i) => Math.min(t + W + tol, caps[i]));
    for (let i = 0; i < targets.length - 1; i++) if (targets[i + 1] - targets[i] < W + tol) {
      if (margin === null) notes.push("정답 범위 중첩: " + targets[i] + " ms와 " + targets[i + 1] + " ms (입력은 아직 처리되지 않은 가장 이른 정답에 배정)");
      else if (targets[i + 1] - margin < targets[i] + W + tol) notes.push("정답 범위 단축: " + targets[i] + " ms와 " + targets[i + 1] + " ms (범위의 끝은 다음 정답 시각 - " + margin + " ms까지)");
    }
    const judged = targets.map(() => null), extras = [], inpErr = [];
    const presses = [...inp.presses].sort((a, b) => a - b);
    let prev = null;
    presses.forEach((p) => {
      if (prev !== null && p - prev <= 1) { inpErr.push(p); prev = p; return; }
      prev = p;
      let slot = null;
      for (let i = 0; i < targets.length; i++) {
        if (judged[i] !== null) continue;
        const t = targets[i];
        if (p >= t && p <= hitEnd[i]) { slot = [i, "hit"]; break; }
        if (p > hitEnd[i] && p <= lateEnd[i]) { slot = [i, "late"]; break; }
      }
      if (slot) { judged[slot[0]] = { press: p, zone: slot[1] }; return; }
      const again = targets.some((t, i) => judged[i] !== null && p >= t && p <= lateEnd[i]);
      extras.push({ press: p, reason: again ? "이미 처리된 정답에 또 누름" : "어떤 정답의 범위에도 속하지 않음(정답 시각보다 일찍 또는 범위 뒤)" });
    });
    const errors = [], rt = [], rtHit = [], rtLate = [], rows = [], opps = []; let hits = 0, lats = 0;
    targets.forEach((t, i) => {
      const j = judged[i]; let res, note = "", rtv = null;
      if (j === null) { res = "OMI"; errors.push(evt("OMI", { detail: "목표 " + t + " ms" })); }
      else {
        rtv = j.press - t; rt.push(rtv);
        if (j.zone === "hit") { res = "HIT"; hits++; rtHit.push(rtv); }
        else { res = "LAT"; lats++; rtLate.push(rtv); errors.push(evt("LAT", { c: 1 - lateWeight, detail: "목표 " + t + " ms, RT " + rtv + " ms" })); }
        if (rtv < implaus) note = "RT " + implaus + " ms 미만: 예기 반응 의심";
      }
      opps.push({ kind: "T", t, res, rt: rtv });
      rows.push({ 기회: "목표", 시각: t, 입력: j === null ? null : j.press, 판정: res, RT: rtv, 비고: note });
    });
    extras.forEach((e) => {
      errors.push(evt("COM", { detail: "추가 입력 " + e.press + " ms: " + e.reason }));
      opps.push({ kind: "E", t: e.press, res: "COM" });
      rows.push({ 기회: "추가 입력", 시각: e.press, 입력: e.press, 판정: "추가 입력", RT: null, 비고: e.reason });
    });
    inpErr.forEach((p) => rows.push({ 기회: "—", 시각: null, 입력: p, 판정: "INP", RT: null, 비고: "중복 입력(점수 제외)" }));
    const T = targets.length;
    // 사후 보고: 노래 종료 후 보고한 목표 단어 횟수 R vs 실제 횟수 N (실시간 입력과 분리해 기록)
    const pr = act.post_report || { enabled: false };
    let report = null, nRep = 0;
    if (pr.enabled) {
      const Nact = inp.actualCount !== undefined && inp.actualCount !== null ? inp.actualCount : T;
      const Bcnt = presses.length - inpErr.length;
      if (inp.reported === null || inp.reported === undefined || !Number.isFinite(inp.reported)) {
        report = { N: Nact, R: null, B: Bcnt, status: "보고 없음: 보고 쪽을 점수에서 뺌" };
      } else {
        nRep = Nact > 0 ? 1 : 0;
        const R = inp.reported, diff = R - Nact, size = Nact > 0 ? Math.min(pr.size_cap || 1, Math.abs(diff) / Nact) : null;
        report = { N: Nact, R, B: Bcnt, signed: diff, abs: Math.abs(diff), press_minus_report: Bcnt - R, abs_press_minus_report: Math.abs(Bcnt - R), size, status: diff === 0 ? "정확" : (diff > 0 ? "실제보다 많이 보고" : "실제보다 적게 보고") };
        if (size) errors.push(evt("CNT", { c: size, detail: "보고 " + R + "회 / 실제 " + Nact + "회 (" + (diff > 0 ? "+" : "") + diff + ")" }));
        else if (Nact <= 0) notes.push("실제 목표 단어 수가 0이라 사후 보고를 채점하지 않음");
      }
    }
    const dur = inp.durationMs || Math.max(...targets.map((t) => t + W + tol), 1);
    const omi = errors.filter((e) => e.code === "OMI").length;
    return { n: T, n_rep: nRep, report, errors, rt, rt_hit: rtHit, rt_late: rtLate, rows, notes,
      counts: { HIT: hits, LAT: lats, OMI: omi, COM: extras.length, INP: inpErr.length },
      rates: { hit: T ? hits / T : null, lat: T ? lats / T : null, omi: T ? omi / T : null },
      segments: splitSegments(opps, dur) };
  }

  function voiceReact(cfg, inp) {
    const W0 = inp.windowMs, LE0 = inp.lateEndMs, ut = inp.utterances, implaus = (cfg.activities.voice_react.rt || {}).implausible_ms || 150;
    const margin = inp.marginMs === undefined || inp.marginMs === null ? null : inp.marginMs;   // [v2 안전 규칙] 없으면 끝을 줄이지 않는다(v1 동작)
    const per = ut.map((u, i) => ({ i, spk: u.spk, t: u.t, trans: i > 0 && ut[i - 1].spk !== u.spk, presses: [] }));
    const notes = [], inpErr = [];
    const sorted = [...inp.presses].sort((a, b) => a.t - b.t);
    let prev = null;
    sorted.forEach((p) => {
      if (prev !== null && p.t - prev.t <= 1 && p.key === prev.key) { inpErr.push(p); prev = p; return; }
      prev = p;
      let idx = 0; per.forEach((u) => { if (u.t <= p.t) idx = u.i; });
      per[idx].presses.push(p);
    });
    const errors = [], rt = [], rows = []; let hits = 0, lats = 0, oms = 0, coms = 0, wrgs = 0, trans = 0, nont = 0;
    per.forEach((u) => {
      const exp = u.spk === inp.refSpeaker ? "F" : "J";
      const cap = margin === null || u.i + 1 >= ut.length ? Infinity : ut[u.i + 1].t - margin - u.t;
      const W = Math.min(W0, cap), LE = Math.min(LE0, cap);
      const first = u.presses[0], extra = Math.max(0, u.presses.length - 1);
      let res, note = "", rtv = null;
      if (u.trans) {
        trans++;
        if (!first) { res = "OMI"; oms++; errors.push(evt("OMI", { detail: "발화 " + (u.i + 1) + " (" + u.spk + ")" })); }
        else {
          const dt = first.t - u.t; rtv = dt;
          if (dt > LE) { res = "OMI"; oms++; errors.push(evt("OMI", { detail: "발화 " + (u.i + 1) + ": 구간 밖 입력 " + dt + " ms(기록)" })); note = LE + " ms 초과 입력은 OMI + 기록"; rtv = null; }
          else if (first.key !== exp) { res = "WRG"; wrgs++; errors.push(evt("WRG", { detail: "발화 " + (u.i + 1) + ": 정답 " + exp + ", 입력 " + first.key })); }
          else if (dt <= W) { res = "HIT"; hits++; rt.push(dt); }
          else { res = "LAT"; lats++; rt.push(dt); errors.push(evt("LAT", { detail: "발화 " + (u.i + 1) + ": " + dt + " ms" })); }
          if (rtv !== null && rtv < implaus) note += (note ? "; " : "") + "RT " + implaus + " ms 미만: 예기 반응 의심";
        }
      } else {
        nont++;
        if (first) { res = "COM"; coms++; errors.push(evt("COM", { detail: "발화 " + (u.i + 1) + (u.i === 0 ? "(첫 발화)" : "") + ": 전환 없음인데 " + first.key + " 입력" })); }
        else res = "정상 거부";
      }
      rows.push({ 발화: u.i + 1, 화자: u.spk, 시각: u.t, 전환: u.trans ? "전환" : (u.i === 0 ? "첫 발화" : "비전환"), 정답키: u.trans ? exp : "—", 입력: first ? first.key + " @" + first.t : "—", 판정: res, RT: rtv, 비고: (extra ? "추가 입력 " + extra + "회(기록만)" : "") + (note ? (extra ? "; " : "") + note : "") });
    });
    inpErr.forEach((p) => rows.push({ 발화: "—", 화자: "—", 시각: p.t, 전환: "—", 정답키: "—", 입력: p.key, 판정: "INP", RT: null, 비고: "중복 입력(점수 제외)" }));
    return { n: ut.length, errors, rt, rows, notes, counts: { 전환: trans, 비전환: nont, HIT: hits, LAT: lats, OMI: oms, WRG: wrgs, COM: coms, INP: inpErr.length },
      rates: { hit: trans ? hits / trans : null, lat: trans ? lats / trans : null, omi: trans ? oms / trans : null, wrg: trans ? wrgs / trans : null, com: nont ? coms / nont : null } };
  }

  /* ---------------- 분류기: 지시키 누르기 ---------------- */
  function parseFlagLine(line) {
    // 형식: "청2 !백 > 청청/ @640"   (지시 > 응답 @RT)
    let rtv = null, s = line.trim();
    const m = s.match(/@\s*(\d+(?:\.\d+)?)\s*$/); if (m) { rtv = parseFloat(m[1]); s = s.slice(0, m.index).trim(); }
    const parts = s.split(">"); const instrTxt = parts[0].trim(), resp = (parts[1] || "").replace(/\s+/g, "");
    const instr = instrTxt.split(/\s+/).filter(Boolean).map((tok) => {
      const neg = tok.startsWith("!"); const body = neg ? tok.slice(1) : tok;
      const key = body[0], cnt = parseInt(body.slice(1), 10);
      return neg ? { type: "neg", key } : { type: "pos", key, count: Number.isFinite(cnt) ? cnt : 1 };
    });
    return { instr, resp, rt: rtv, text: line.trim() };
  }

  /* 지시키 누르기: 한 문제는 누른 키 순서가 정답 키 순서와 정확히 같을 때만 정답(틀렸다가 고쳐도 오답). 오답이면 편집 거리 정렬로 이유를 모두 기록한다.
     SHT 횟수 부족 / INS 횟수 초과 / NEG 부정 위반 / WRG 다른 키 / EXT 추가 입력(어느 지시에도 속하지 않음) / NRS 무응답 / TDL 지시 구분(Space) 오류(설명용).
     맞추는 방법이 여럿이면 extra_input_policy: leading = 앞쪽 입력을 추가 입력으로 본다, trailing = 뒤쪽 입력을 추가 입력으로 본다.
     (core/scoring/flag_alignment.py와 같은 규칙) */
  function flagTarget(instr) { return instr.map((x) => (x.type === "neg" ? "" : x.key.repeat(x.count))).join("/"); }
  function flagAlign(target, response, policy) {
    const m = target.length, n = response.length, dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m; i >= 0; i--) for (let j = n; j >= 0; j--) {
      if (i === m) dp[i][j] = n - j; else if (j === n) dp[i][j] = m - i;
      else dp[i][j] = Math.min(dp[i + 1][j + 1] + (target[i] === response[j] ? 0 : 1), dp[i + 1][j] + 1, dp[i][j + 1] + 1);
    }
    const order = policy === "leading" ? ["ins", "diag", "del"] : ["diag", "del", "ins"], ops = []; let i = 0, j = 0;
    while (i < m || j < n) {
      const here = dp[i][j]; let choice = null;
      for (const mv of order) {
        if (mv === "ins" && j < n && dp[i][j + 1] + 1 === here) choice = mv;
        else if (mv === "del" && i < m && dp[i + 1][j] + 1 === here) choice = mv;
        else if (mv === "diag" && i < m && j < n && dp[i + 1][j + 1] + (target[i] === response[j] ? 0 : 1) === here) choice = mv;
        if (choice) break;
      }
      if (choice === "ins") { ops.push(["ins", j]); j++; }
      else if (choice === "del") { ops.push(["del", i]); i++; }
      else { ops.push([target[i] === response[j] ? "match" : "sub", i, j]); i++; j++; }
    }
    return ops;
  }
  function flagClassify(instr, response, policy) {
    const target = flagTarget(instr), firstOk = response.length > 0 && target.length > 0 && response[0] === target[0];
    if (response === target) return { correct: true, reasons: [], selfCorrected: false, firstOk, target };
    if (response === "") return { correct: false, reasons: [["NRS", null]], selfCorrected: false, firstOk: false, target };
    const segmentOf = []; let seg = 0;
    for (const ch of target) { segmentOf.push(seg); if (ch === "/") seg++; }
    const reasons = [], add = (code, index) => { if (!reasons.some((r) => r[0] === code && r[1] === index)) reasons.push([code, index]); };
    const owner = (k) => (instr[k].type === "neg" ? "NEG" : "INS");
    let consumed = 0;
    flagAlign(target, response, policy).forEach((op) => {
      const kind = op[0];
      if (kind === "ins") {
        if (response[op[1]] === "/") add("TDL", null);
        else if (consumed === 0) {
          if (instr[0].type === "neg") add("NEG", 0);
          else if (response[op[1]] === target[0]) add("INS", 0);
          else add("EXT", null);
        } else { const k = Math.min([...target.slice(0, consumed)].filter((c) => c === "/").length, instr.length - 1); add(owner(k), k); }
        return;
      }
      consumed++;
      if (kind === "match") return;
      if (kind === "del") { if (target[op[1]] === "/") add("TDL", null); else add("SHT", segmentOf[op[1]]); return; }
      const t = target[op[1]], r = response[op[2]], k = segmentOf[op[1]];
      if (t !== "/" && r !== "/") add("WRG", k);
      else if (t !== "/") { add("SHT", k); add("TDL", null); }
      else { add(owner(k), k); add("TDL", null); }
    });
    const selfCorrected = response.length > target.length && response.endsWith(target);
    return { correct: false, reasons, selfCorrected, firstOk, target };
  }

  function flagGame(cfg, trials) {
    const act = cfg.activities.flag_game, minRt = (act.rt || {}).min_rt_ms, policy = act.extra_input_policy || "leading";
    const errors = [], rt = [], rows = [], names = { SHT: "횟수 부족", INS: "횟수 초과", NEG: "부정 위반", WRG: "다른 키", EXT: "추가 입력", NRS: "무응답", TDL: "지시 구분 오류" };
    let n = 0, nrs = 0, correctItems = 0, firstOk = 0, selfFixed = 0;
    trials.forEach((tr, ti) => {
      const instr = tr.instr, k = instr.length, resp = tr.resp || "";
      n += k;
      const instrTxt = instr.map((x) => (x.type === "neg" ? "!" + x.key : x.key + x.count)).join(" ");
      const res = flagClassify(instr, resp, policy);
      if (res.firstOk) firstOk++;
      if (res.correct) {
        correctItems++;
        if (tr.rt !== null && tr.rt !== undefined && instr.some((x) => x.type === "pos") && resp && (minRt === null || minRt === undefined || tr.rt >= minRt)) rt.push(tr.rt);
        rows.push({ 시행: ti + 1, 지시: instrTxt, 응답: resp || "(없음)", 지시별: "정답", 태그: "정답" });
        return;
      }
      const tags = [];
      res.reasons.forEach(([code, index]) => {
        tags.push(code);
        if (code === "NRS") { nrs++; errors.push(evt("NRS", { c: k, detail: "시행 " + (ti + 1) + ": 무응답(지시 " + k + "개)" })); }
        else if (code === "EXT") errors.push(evt("EXT", { detail: "시행 " + (ti + 1) + ": 추가 입력(어느 지시에도 속하지 않음)" }));
        else if (code === "TDL") errors.push(evt("TDL", { detail: "시행 " + (ti + 1) + ": 지시 구분(Space) 오류" }));
        else { const x = instr[index], label = x.type === "neg" ? "!" + x.key : x.key + x.count; errors.push(evt(code, { detail: "시행 " + (ti + 1) + " 지시 " + (index + 1) + " (" + label + ", " + names[code] + ")" })); }
      });
      if (res.selfCorrected) selfFixed++;
      const why = res.reasons.map(([c, i]) => names[c] + (i === null ? "" : "(지시 " + (i + 1) + ")")).join(", ");
      rows.push({ 시행: ti + 1, 지시: instrTxt, 응답: resp || "(없음)", 지시별: why + (res.selfCorrected ? " · 자기 수정(참고)" : ""), 태그: tags.join(", ") + (res.selfCorrected ? " +자기수정" : "") });
    });
    const cnt = (c) => errors.filter((e) => e.code === c).length;
    return { n, items: trials.length, errors, rt, rows, notes: [], aln_rate: 0,
      counts: { 시행: trials.length, 정답: correctItems, 무응답: nrs, SHT: cnt("SHT"), INS: cnt("INS"), NEG: cnt("NEG"), WRG: cnt("WRG"), EXT: cnt("EXT"), TDL: cnt("TDL"), 자기수정: selfFixed, 첫반응정확: firstOk } };
  }

  /* ---------------- 분류기: 받아 말하기 ---------------- */
  const norm = (s) => s.toLowerCase().replace(/[.,!?'"~…·]/g, " ").trim().split(/\s+/).filter(Boolean);
  function lcsAlign(a, b) {
    const m = a.length, n = b.length, dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const ma = new Array(m).fill(false), mb = new Array(n).fill(false); let i = 0, j = 0;
    while (i < m && j < n) { if (a[i] === b[j]) { ma[i] = mb[j] = true; i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++; }
    return { ma, mb, len: dp[0][0] };
  }
  function repeatSay(cfg, rows) {
    const tiers = cfg.engines.voice_answer.stt.confidence_tiers || { auto_score_min: 0.9, review_min: 0.7 };
    const errors = [], out = [], rtl = [], holds = []; let N = 0, sumK = 0, sumN = 0, matched = 0, exact = 0, werList = [];
    rows.forEach((r, idx) => {
      const ref = norm(r.ref), resp = norm(r.resp), nRef = ref.length;
      const conf = r.conf === null || r.conf === undefined ? 1 : r.conf;
      let status = "자동 채점";
      if (conf < tiers.review_min) status = "제외(재시도)"; else if (conf < tiers.auto_score_min) status = cfg.activities.repeat_say.stt_hold_label || "판정 보류";
      if (r.rt !== null && r.rt !== undefined) rtl.push(r.rt);
      if (status !== "자동 채점") { holds.push(idx + 1); out.push({ 문장: idx + 1, 원문: r.ref, 응답: r.resp, 신뢰도: conf, 상태: status, DEL: "—", ADD: "—", ORD: "—", 크기: "—", 비고: "점수 제외(STT)" }); return; }
      N++;
      if (!resp.length) { errors.push(evt("NRS", { c: cfg.scoring.repeat_say.nrs_size, detail: "문장 " + (idx + 1) + ": 발화 없음" })); out.push({ 문장: idx + 1, 원문: r.ref, 응답: "(없음)", 신뢰도: conf, 상태: status, DEL: "—", ADD: "—", ORD: "—", 크기: cfg.scoring.repeat_say.nrs_size, 비고: "NRS" }); sumN += nRef; sumK += nRef; werList.push(1); return; }
      const al = lcsAlign(ref, resp);
      let del = ref.filter((_, i) => !al.ma[i]), add = resp.filter((_, j) => !al.mb[j]); const ord = [];
      if (cfg.activities.repeat_say.ord_priority) {
        del = del.slice(); add = add.slice();
        [...del].forEach((w) => { const j = add.indexOf(w); if (j >= 0) { ord.push(w); add.splice(j, 1); del.splice(del.indexOf(w), 1); } });
      }
      const k = del.length + add.length + ord.length;
      sumK += k; sumN += nRef; matched += al.len; werList.push(nRef ? k / nRef : 0); if (k === 0) exact++;
      const size = k ? Math.min(1, k / nRef) : 0;
      const each = k ? size / k : 0;
      del.forEach((w) => errors.push(evt("DEL", { c: each, detail: "문장 " + (idx + 1) + ": '" + w + "' 탈락" })));
      add.forEach((w) => errors.push(evt("ADD", { c: each, detail: "문장 " + (idx + 1) + ": '" + w + "' 첨가" })));
      ord.forEach((w) => errors.push(evt("ORD", { c: each, detail: "문장 " + (idx + 1) + ": '" + w + "' 도치" })));
      out.push({ 문장: idx + 1, 원문: r.ref, 응답: r.resp, 신뢰도: conf, 상태: status, DEL: del.join(", ") || "—", ADD: add.join(", ") || "—", ORD: ord.join(", ") || "—", 크기: k ? size.toFixed(2) : 0, 비고: k ? "k=" + k + " ÷ 단어 " + nRef : "일치" });
    });
    return { n: N, errors, rt: [], rt_latency: rtl, rows: out, notes: holds.length ? ["STT 신뢰도로 점수에서 빠진 문장: " + holds.join(", ")] : [],
      counts: { 채점문장: N, 보류_제외: holds.length, DEL: errors.filter((e) => e.code === "DEL").length, ADD: errors.filter((e) => e.code === "ADD").length, ORD: errors.filter((e) => e.code === "ORD").length, NRS: errors.filter((e) => e.code === "NRS").length },
      metrics: { 단어정확도: sumN ? matched / sumN : null, 문장완전일치율: N ? exact / N : null, "WER(합산, 맞춤)": sumN ? sumK / sumN : null, "WER(문장 평균, 맞춤)": werList.length ? mean(werList) : null } };
  }

  /* ---------------- 분류기: 기억하고 답변하기 ---------------- */
  function lev(a, b) { const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array(n).fill(0)]); for (let j = 0; j <= n; j++) d[0][j] = j; for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; }
  function memoryAnswer(cfg, rows) {
    const act = cfg.activities.memory_answer, minLen = act.contains_match_min_len || 2;
    const errors = [], out = [], rtl = []; let ok = 0;
    rows.forEach((r, i) => {
      const acc = r.accepted.map((s) => s.replace(/\s+/g, "")).filter(Boolean), resp = (r.resp || "").replace(/[\s.,!?]/g, "");
      if (r.rt !== null && r.rt !== undefined) rtl.push(r.rt);
      let res, tag = "", note = "";
      if (!resp) { res = "NRS"; errors.push(evt("NRS", { detail: "질문 " + (i + 1) + ": 무응답" })); }
      else if (acc.includes(resp)) { res = "정답"; ok++; }
      else if (acc.some((a) => a.length >= minLen && resp.includes(a))) { res = "정답"; ok++; note = "조사 등이 붙은 정답(포함 판정, 플래그)"; }
      else {
        res = "WRG"; errors.push(evt("WRG", { attr: r.qtype, detail: "질문 " + (i + 1) + ": '" + resp + "' (질문 유형 " + r.qtype + ")" }));
        const sim = Math.max(0, ...acc.map((a) => 1 - lev(a, resp) / Math.max(a.length, resp.length)));
        if (sim >= 0.5) tag = "발음 유사(태그만)";
        if (r.review) note = "의미 유사 → 오답 + 상담가 검토 필요";
      }
      out.push({ 질문: i + 1, 유형: r.qtype, 허용답: r.accepted.join(", "), 응답: r.resp || "(없음)", 판정: res, 태그: tag, 비고: note });
    });
    return { n: rows.length, errors, rt: [], rt_latency: rtl, rows: out, notes: [], counts: { 질문: rows.length, 정답: ok, WRG: errors.filter((e) => e.code === "WRG").length, NRS: errors.filter((e) => e.code === "NRS").length } };
  }

export { scoreActivity, profile, elems, songWord, voiceReact, flagGame, parseFlagLine, repeatSay, memoryAnswer, median, mean, pstdev, num };
