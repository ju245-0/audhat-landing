// A small time-axis chart (inline SVG, no library) for the counselor's activity views: rows of marks and bands over a time axis in seconds.
// Text is a FIXED size (the svg is drawn 1:1, width given in px, so it never scales with the screen). Colour is never the only cue: marks differ in SHAPE.
import { PALETTE } from '../../results/charts.js';

const NS = 'http://www.w3.org/2000/svg';
export const KIND_STYLE = Object.freeze({
  hit: { shape: 'circle', color: '#009E73' }, late: { shape: 'triangle', color: '#E69F00' }, repeat: { shape: 'diamond', color: '#0072B2' },
  stray: { shape: 'cross', color: '#D55E00' }, other: { shape: 'square', color: '#777777', hollow: true }, key: { shape: 'circle', color: PALETTE[0] },
  right: { shape: 'circle', color: '#009E73' }, wrong: { shape: 'cross', color: '#D55E00' }, response: { shape: 'triangle', color: '#CC79A7' }, target: { shape: 'diamond', color: '#000000' },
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
 *   items: Array<{type:'band',row,from,to,fill,label?,tip?}|{type:'mark',row,at,kind,tip?,hollow?}|{type:'vline',at,label?,dash?,tip?}>}} o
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
  for (const it of items.filter((i) => i.type === 'mark')) { const st = KIND_STYLE[it.kind] ?? KIND_STYLE.key; svg.append(shape(st.shape, xOf(it.at), yOf(it.row), st.color, it.hollow ?? st.hollow ?? false, it.tip)); }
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
