// A small time-axis chart (inline SVG, no library) for the counselor's activity views: rows of marks and bands over a time axis in seconds.
// Text is a FIXED size (the svg is drawn 1:1, width given in px, so it never scales with the screen). Colour is never the only cue: marks differ in SHAPE.
import { PALETTE } from '../../results/charts.js';

const NS = 'http://www.w3.org/2000/svg';
export const KIND_STYLE = Object.freeze({
  hit: { shape: 'circle', color: '#009E73' }, late: { shape: 'triangle', color: '#E69F00' }, repeat: { shape: 'diamond', color: '#0072B2' },
  stray: { shape: 'cross', color: '#D55E00' }, other: { shape: 'square', color: '#777777', hollow: true }, key: { shape: 'circle', color: PALETTE[0] },
  right: { shape: 'circle', color: '#009E73' }, wrong: { shape: 'cross', color: '#D55E00' }, response: { shape: 'triangle', color: '#CC79A7' }, target: { shape: 'diamond', color: '#000000' },
  none: { shape: 'square', color: '#777777', hollow: true }, cue: { shape: 'square', color: '#56B4E9' },
});
function el(tag, attrs = {}, ...kids) {
  const e = globalThis.document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  for (const c of kids.flat()) if (c !== null && c !== undefined) e.append(c instanceof globalThis.Node ? c : globalThis.document.createTextNode(String(c)));
  return e;
}
const txt = (x, y, s, a = {}) => el('text', { x, y, 'font-size': 13, fill: 'currentColor', ...a }, s);
function shape(kind, x, y, color, hollow, tip) {
  const r = 6; const f = hollow ? '#fff' : color; const ring = { stroke: color, 'stroke-width': 2 };
  const g = el('g', { class: 'tl-mark', 'data-kind': kind }, tip ? el('title', {}, tip) : null);
  if (kind === 'square') g.append(el('rect', { x: x - r, y: y - r, width: 2 * r, height: 2 * r, fill: f, ...ring }));
  else if (kind === 'triangle') g.append(el('polygon', { points: `${x},${y - r - 1} ${x - r - 1},${y + r} ${x + r + 1},${y + r}`, fill: f, ...ring }));
  else if (kind === 'diamond') g.append(el('polygon', { points: `${x},${y - r - 2} ${x + r + 2},${y} ${x},${y + r + 2} ${x - r - 2},${y}`, fill: f, ...ring }));
  else if (kind === 'cross') g.append(el('path', { d: `M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`, stroke: color, 'stroke-width': 3, fill: 'none' }));
  else g.append(el('circle', { cx: x, cy: y, r, fill: f, ...ring }));
  return g;
}
const nice = (ms, pxPerMs) => [500, 1000, 2000, 5000, 10000, 20000, 30000].find((s) => s * pxPerMs >= 70) ?? 60000;

/**
 * @param {{width: number, title: string, lengthMs: number, rows: string[],
 *   items: Array<{type:'band',row,from,to,fill,label?,tip?}|{type:'mark',row,at,kind,tip?,hollow?,label?}|{type:'vline',at,label?,dash?,tip?}>}} o
 */
export function timelineChart({ width, title, lengthMs, rows, items }) {
  const L = 100; const R = 24; const T = 30; const rowH = 40; const axisH = 30;
  const W = Math.max(width, 640); const H = T + rows.length * rowH + axisH;
  const pxPerMs = (W - L - R) / Math.max(1, lengthMs);
  const xOf = (ms) => L + ms * pxPerMs; const yOf = (row) => T + row * rowH + rowH / 2;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart chart-timeline', style: `width:${W}px;max-width:none`, role: 'img',
    'aria-label': `${title}: ${items.filter((i) => i.tip).map((i) => i.tip).join('; ')}`.slice(0, 600) }, el('title', {}, title));
  rows.forEach((r, i) => svg.append(el('rect', { x: L, y: T + i * rowH, width: W - L - R, height: rowH, fill: i % 2 ? '#f4f4f4' : '#fafafa' }), txt(L - 8, yOf(i) + 4, r, { 'text-anchor': 'end' })));
  const step = nice(lengthMs, pxPerMs);
  for (let t = 0; t <= lengthMs; t += step) svg.append(el('line', { x1: xOf(t), x2: xOf(t), y1: T, y2: T + rows.length * rowH + 4, stroke: '#d8d8d8', 'stroke-width': 1 }), txt(xOf(t), H - 8, `${t / 1000}초`, { 'text-anchor': 'middle', fill: '#555' }));
  for (const it of items.filter((i) => i.type === 'band')) {
    const w = Math.max(2, (it.to - it.from) * pxPerMs);
    const place = it.label && w > 26 ? labelPlace(it.label, xOf(it.from), w, items.filter((m) => m.type === 'mark' && m.row === it.row).map((m) => xOf(m.at))) : null;
    svg.append(el('g', { class: 'tl-band' }, it.tip ? el('title', {}, it.tip) : null, el('rect', { x: xOf(it.from), y: T + it.row * rowH + 6, width: w, height: rowH - 12, fill: it.fill, stroke: it.stroke ?? 'none' }),
      place ? txt(place.x, yOf(it.row) + 4, place.text, { fill: '#222', 'text-anchor': place.anchor }) : null));
  }
  for (const it of items.filter((i) => i.type === 'vline')) {
    svg.append(el('line', { x1: xOf(it.at), x2: xOf(it.at), y1: T - 4, y2: T + rows.length * rowH, stroke: '#333', 'stroke-width': 1.5, 'stroke-dasharray': it.dash ?? '5 3' }, it.tip ? el('title', {}, it.tip) : null),
      it.label ? txt(xOf(it.at), T - 8, it.label, { 'text-anchor': 'middle' }) : null);
  }
  for (const it of items.filter((i) => i.type === 'mark')) {
    const st = KIND_STYLE[it.kind] ?? KIND_STYLE.key;
    svg.append(shape(st.shape, xOf(it.at), yOf(it.row), st.color, it.hollow ?? st.hollow ?? false, it.tip), it.label ? txt(xOf(it.at), yOf(it.row) - 11, it.label, { 'text-anchor': 'middle', 'font-size': 11 }) : null); // label = the key name above the mark
  }
  return svg;
}

const CHAR_PX = 8.5; const MARK_HALF = 9;
/** Where a band label goes so it never sits under a mark of the same row: the left end or the right end, whichever is farther from the marks; if both touch, only the first word. */
export function labelPlace(label, x0, w, markXs) {
  const fit = (text) => {
    const tw = text.length * CHAR_PX;
    const spans = { start: [x0 + 4, x0 + 4 + tw], end: [x0 + w - 4 - tw, x0 + w - 4] };
    const clear = (sp) => markXs.reduce((m, x) => Math.min(m, Math.max(sp[0] - (x + MARK_HALF), (x - MARK_HALF) - sp[1])), Infinity);
    const cs = clear(spans.start); const ce = clear(spans.end);
    return ce > cs ? { anchor: 'end', x: x0 + w - 4, text, clear: ce, tw } : { anchor: 'start', x: x0 + 4, text, clear: cs, tw };
  };
  const full = fit(label);
  if (full.clear >= 0 || label.indexOf(' ') < 0) return full;
  return fit(label.split(' ')[0]);
}

/** Items for each view (pure data -> chart items). */
export function songItems(t) {
  const items = [];
  t.targets.forEach((x, i) => {
    items.push({ type: 'band', row: 0, from: x.atMs + (x.hitEndMs ?? 0), to: x.atMs + (x.lateEndMs ?? 0), fill: '#fbe3b0', tip: `${i + 1}번째 단어 늦은 구간` },
      { type: 'band', row: 0, from: x.atMs, to: x.atMs + (x.hitEndMs ?? 0), fill: '#bfe6d8', tip: `${i + 1}번째 단어 제때 구간` },
      { type: 'vline', at: x.atMs, label: t.targetWord || `${i + 1}`, tip: `${t.targetWord} ${(x.atMs / 1000).toFixed(2)}초` });
  });
  for (const p of t.presses) items.push({ type: 'mark', row: 1, at: p.atMs, kind: p.kind, tip: `${(p.atMs / 1000).toFixed(2)}초 · ${p.kind}` });
  return { rows: ['찾을 단어', '누름'], items };
}
export function voiceItems(t) {
  const items = [];
  for (const u of t.utterances) {
    items.push({ type: 'band', row: 0, from: u.atMs, to: u.atMs + (u.durationMs ?? 0), fill: u.isTransition ? '#d8e6f7' : '#ececec', stroke: '#999', labelEnd: true, label: `${u.index + 1}${u.correctAnswer ? ` ${u.correctAnswer}` : ''}`, tip: `발화 ${u.index + 1}${u.isTransition ? '(화자 바뀜)' : ''} 정답 ${u.correctAnswer ?? '-'}` });
    if (u.respondedAtMs !== null) items.push({ type: 'mark', row: 0, at: u.respondedAtMs, kind: 'response', tip: `반응 ${u.rtMs}ms` });
  }
  for (const p of t.presses) items.push({ type: 'mark', row: p.key === 't' ? 1 : (p.key === 's' ? 2 : 1), at: p.atMs, kind: 'key', hollow: p.answer === null, tip: `${(p.atMs / 1000).toFixed(2)}초 · ${p.answer ?? p.key}` });
  return { rows: ['발화(정답)', '세모(O)', '네모(X)'], items };
}
export function instructionItems(t) {
  const items = [{ type: 'band', row: 0, from: 0, to: t.endMs, fill: '#ececec', label: '시행', tip: '지시 시작부터 시행 끝' }];
  t.clauseEndMs.forEach((c, i) => items.push({ type: 'vline', at: c, label: `${i + 1}끝`, tip: `지시 ${i + 1} 끝` }));
  items.push({ type: 'vline', at: t.endMs, label: '끝', dash: '2 2', tip: '시행 끝' });
  const rowOf = { t: 1, s: 2, space: 3 };
  for (const p of t.presses) items.push({ type: 'mark', row: rowOf[p.key], at: p.atMs, kind: 'key', hollow: !p.inTrial, tip: `${(p.atMs / 1000).toFixed(2)}초 · ${p.name}${p.inTrial ? '' : ' (시행 밖)'}` });
  return { rows: ['지시', '세모', '네모', '스페이스'], items };
}

// ---------------------------------------------------------------- the 세션 기록 drawings (pure data -> chart items; the models are in visuals.js)
export const OUTCOME_FILL = Object.freeze({ right: '#bfe6d8', wrong: '#f7d1c4', late: '#fbe3b0', none: '#e6e6e6' });
export const OUTCOME_LABEL = Object.freeze({ right: '맞음', wrong: '틀림', late: '늦음', none: '누르지 못함' });
/** The speakers of a problem get a colour each (fill + outline, from the same palette as the other charts); the letter is also written on the segment. */
export const SPEAKER_FILL = Object.freeze(['#cde4f5', '#fbe3b0', '#cdeee0', '#f3d6e8', '#f5c9b8']);
const trunc = (s, n = 8) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));
const secs2 = (ms) => `${(ms / 1000).toFixed(2)}초`;

/** A legend of marks: the same SHAPE and COLOUR as in the chart (entries: [{ kind, label }], kind = a KIND_STYLE key). */
export function markLegend(entries) {
  const ul = globalThis.document.createElement('ul'); ul.className = 'marker-legend visual-legend'; ul.setAttribute('aria-label', '표식 설명');
  for (const e of entries) {
    const st = KIND_STYLE[e.kind] ?? KIND_STYLE.key;
    const svg = el('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' }, shape(st.shape, 8, 8, st.color, st.hollow ?? false, null));
    const li = globalThis.document.createElement('li'); li.append(svg, ` ${e.label}`); ul.append(li);
  }
  return ul;
}

/** 노래 속 단어 찾기: ONE chart, one row per song (row label = the target word). Bands = the answer windows, ◆ = the target word's time, marks = the presses. */
export function songRowItems(trials) {
  const items = [];
  trials.forEach((t, row) => {
    t.targets.forEach((x, i) => {
      items.push({ type: 'band', row, from: x.atMs + (x.hitEndMs ?? 0), to: x.atMs + (x.lateEndMs ?? 0), fill: '#fbe3b0', tip: `${i + 1}번째 제시어 늦은 구간` },
        { type: 'band', row, from: x.atMs, to: x.atMs + (x.hitEndMs ?? 0), fill: '#bfe6d8', tip: `${i + 1}번째 제시어 제때 구간` });
      const got = (x.tags ?? []).some((g) => g === 'HIT' || g === 'LAT');
      items.push({ type: 'mark', row, at: x.atMs, kind: got ? 'target' : 'none', tip: `${t.targetWord} ${secs2(x.atMs)}${got ? '' : ' · 누르지 못함'}` });
    });
    for (const p of t.presses) items.push({ type: 'mark', row, at: p.atMs, kind: p.kind, tip: `${secs2(p.atMs)} · ${p.kind}` });
  });
  return { rows: trials.map((t) => `제시어 ${trunc(t.targetWord, 5)}`), items, lengthMs: Math.max(1, ...trials.map((t) => t.lengthMs)) };
}

/** 목소리 반응하기, one problem: speaker segments (coloured, letter on them), the correct windows at the speaker changes (with the right key), the O / X presses. */
export function voiceProblemItems(t) {
  const speakers = [...new Set(t.utterances.map((u) => u.speaker ?? '?'))];
  const items = []; const scored = new Map();
  for (const u of t.utterances) {
    const si = speakers.indexOf(u.speaker ?? '?');
    items.push({ type: 'band', row: 0, from: u.atMs, to: u.atMs + (u.durationMs ?? 0), fill: SPEAKER_FILL[si % SPEAKER_FILL.length], stroke: PALETTE[si % PALETTE.length], label: `${u.speaker ?? '?'}`, tip: `화자 ${u.speaker ?? '?'} · ${u.index + 1}번째${u.isTransition ? ' · 화자 바뀜' : ''}` });
    if (!u.isTransition || !Number.isFinite(u.hitEndMs)) continue;
    items.push({ type: 'band', row: 1, from: u.atMs + u.hitEndMs, to: u.atMs + (u.lateEndMs ?? u.hitEndMs), fill: OUTCOME_FILL.late, tip: `${u.index + 1}번째 늦은 구간` },
      { type: 'band', row: 1, from: u.atMs, to: u.atMs + u.hitEndMs, fill: OUTCOME_FILL.right, label: u.correctAnswer ?? '', tip: `${u.index + 1}번째 정답 ${u.correctAnswer ?? '-'} · 제때 구간` });
    const tags = u.tags ?? [];
    if (u.respondedAtMs !== null && u.respondedAtMs !== undefined) scored.set(u.respondedAtMs, tags.includes('LAT') ? 'late' : (tags.includes('HIT') ? 'right' : 'wrong'));
    else if (tags.includes('OMI')) items.push({ type: 'mark', row: 1, at: u.atMs, kind: 'none', tip: `${u.index + 1}번째 · 누르지 못함` });
  }
  for (const p of t.presses) {
    if (p.key !== 't' && p.key !== 's') continue; // other pad keys are no answers (kept in the raw data only)
    items.push({ type: 'mark', row: p.key === 't' ? 2 : 3, at: p.atMs, kind: scored.get(p.atMs) ?? 'other', label: p.answer ?? '', tip: `${secs2(p.atMs)} · ${p.answer ?? p.key}` });
  }
  return { rows: ['화자', '정답 구간', 'O 누름(세모)', 'X 누름(네모)'], items, speakers };
}

/** 청기백기, one block: a row per instruction. Band = its answer window (colour by result, expected key written on it), marks = the presses of that instruction. */
export function flagsItems(t, outcomeOf, nameOfKey) {
  const items = []; const rows = [];
  t.items.forEach((it, i) => {
    const o = outcomeOf(it.tags);
    rows.push(`${i + 1}번 ${o ? OUTCOME_LABEL[o] : ''}`.trim());
    items.push({ type: 'band', row: i, from: it.atMs, to: it.windowEndMs, fill: o ? OUTCOME_FILL[o] : '#f1f1f1', stroke: '#999', label: it.expected.length ? it.expected.map(nameOfKey).join(' → ') : '누르지 않기', tip: `${it.text}${it.rtMs === null ? '' : ` · 반응 ${it.rtMs}ms`}` });
  });
  const seen = new Set();
  for (const p of t.presses) {
    const row = p.itemIndex ?? 0; const o = p.itemIndex === null ? null : outcomeOf(t.items[p.itemIndex].tags);
    const first = !seen.has(row); seen.add(row);
    items.push({ type: 'mark', row, at: p.atMs, kind: first && o ? o : 'other', label: p.name, tip: `${secs2(p.atMs)} · ${p.name}` });
  }
  return { rows, items };
}

/** 모양 방향 바꾸기, one block: a row per item. Pale band = its window, coloured band = the answer window, ■ = cue, ◆ = shown stimulus, marks = the presses. */
export function shapeItems(t, outcomeOf, nameOfKey) {
  const items = []; const rows = []; const RULE = { shape: '모양', direction: '방향' };
  t.items.forEach((it, i) => {
    const o = outcomeOf(it.tags);
    rows.push(`${i + 1}번 ${RULE[it.rule] ?? ''}`.trim());
    items.push({ type: 'band', row: i, from: it.windowStartMs, to: it.windowEndMs, fill: '#f4f4f4', stroke: '#ddd', tip: `${i + 1}번 시간 칸` },
      { type: 'band', row: i, from: it.responseFromMs, to: it.responseToMs, fill: o ? OUTCOME_FILL[o] : '#e8eef5', stroke: '#999', label: it.correctKey ? nameOfKey(it.correctKey) : '', tip: `정답 키 ${it.correctKey ? nameOfKey(it.correctKey) : '-'}${it.rtMs === null ? '' : ` · 반응 ${it.rtMs}ms`}` });
    if (it.cueAtMs !== null) items.push({ type: 'mark', row: i, at: it.cueAtMs, kind: 'cue', tip: `${RULE[it.cueRule] ?? ''} 단서 ${secs2(it.cueAtMs)}` });
    items.push({ type: 'mark', row: i, at: it.stimAtMs, kind: 'target', label: it.stimulus, tip: `자극 ${it.stimulus} ${secs2(it.stimAtMs)}` });
  });
  const firstOf = new Set();
  for (const p of t.presses) {
    const row = t.items.findIndex((it) => p.atMs >= it.windowStartMs && p.atMs < it.windowEndMs);
    const i = row < 0 ? 0 : row; const o = row < 0 ? null : outcomeOf(t.items[i].tags);
    const answer = ['t', 's', 'wu', 'wd'].includes(p.key); const first = answer && !firstOf.has(i); if (first) firstOf.add(i);
    items.push({ type: 'mark', row: i, at: p.atMs, kind: first && o && o !== 'none' ? o : 'other', label: nameOfKey(p.key), tip: `${secs2(p.atMs)} · ${nameOfKey(p.key)}` });
  }
  return { rows, items };
}

