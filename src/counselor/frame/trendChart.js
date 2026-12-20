// The counselor trend line chart (inline SVG, no library). Same Okabe-Ito palette as the participant charts, a different DASH pattern per line
// (so colour is never the only cue) and the old legend's markers: filled dot = a session, hollow square = earlier record, ring = partly completed, star = correction applied.
// Points without a value are not drawn and a line only joins points that have one. Every point carries a <title> (the tooltip text).
import { PALETTE } from '../../results/charts.js';

const NS = 'http://www.w3.org/2000/svg';
const ORANGE = '#E69F00';
const DASHES = [null, '6 3', '2 3', '8 3 2 3', '4 4'];
export const dashOf = (i) => DASHES[i % DASHES.length];
export const lineColor = (i) => PALETTE[i % PALETTE.length];

function el(tag, attrs = {}, ...kids) {
  const e = globalThis.document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  for (const c of kids.flat()) if (c !== null && c !== undefined) e.append(c instanceof globalThis.Node ? c : globalThis.document.createTextNode(String(c)));
  return e;
}
const star = (x, y, r) => Array.from({ length: 10 }, (_, k) => { const a = (Math.PI / 5) * k - Math.PI / 2; const rr = k % 2 ? r * 0.45 : r; return `${(x + rr * Math.cos(a)).toFixed(1)},${(y + rr * Math.sin(a)).toFixed(1)}`; }).join(' ');

/** Points of different lines at (almost) the same x and y get a small horizontal offset so each stays visible. Drawing only: the values are not touched. */
export function spreadOverlaps(points, { near = 10, step = 9 } = {}) {
  const byX = new Map();
  for (const q of points) { const k = Math.round(q.x); if (!byX.has(k)) byX.set(k, []); byX.get(k).push(q); }
  for (const list of byX.values()) {
    list.sort((a, b) => a.y - b.y);
    let cluster = [];
    const flush = () => { cluster.forEach((q, i) => { q.x += (i - (cluster.length - 1) / 2) * step; }); cluster = []; };
    for (const q of list) { if (cluster.length && q.y - cluster.at(-1).y >= near) flush(); cluster.push(q); }
    flush();
  }
  return points;
}

/** One point marker by its flags: base = filled dot; earlier = hollow square; partial = hollow dot with an orange ring; corrected = a star above. */
export function pointMarker(x, y, color, flags = {}, tip = '') {
  const g = el('g', { class: 'pt', 'data-earlier': flags.earlier ? '1' : '0', 'data-partial': flags.partial ? '1' : '0', 'data-corrected': flags.corrected ? '1' : '0' }, tip ? el('title', {}, tip) : null);
  if (flags.partial) g.append(el('circle', { cx: x, cy: y, r: 8, fill: 'none', stroke: ORANGE, 'stroke-width': 2 }));
  if (flags.earlier) g.append(el('rect', { x: x - 4, y: y - 4, width: 8, height: 8, fill: '#fff', stroke: color, 'stroke-width': 2 }));
  else g.append(el('circle', { cx: x, cy: y, r: 4.5, fill: flags.partial ? '#fff' : color, stroke: color, 'stroke-width': 2 }));
  if (flags.corrected) g.append(el('polygon', { points: star(x, y - 14, 6), fill: '#000', stroke: '#fff', 'stroke-width': 0.8 }));
  return g;
}

/**
 * @param {{xs: Array<{label, empty}>, series: Array<{id, name, points: Array<{i, value, flags, tip}>}>, yMax?: number, title: string, unit?: string, colorIndex?: Function}} o
 */
export function trendChart({ xs, series, yMax = 100, title, unit = '', colorIndex = (s, i) => i, width = 360 }) {
  const n = xs.length; const slot = 30;
  const L = 44; const R = 34; const T = 22; const rot = n > 20; const B = rot ? 64 : 42;
  const W = Math.max(width, L + R + Math.max(1, n - 1) * slot + 20); const H = 250; // drawn 1:1 (svg width = W px) so the text keeps one size on every screen
  const xOf = (i) => (n <= 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const yOf = (v) => T + (1 - Math.max(0, Math.min(1, v / yMax))) * (H - T - B);
  const label = `${title}: ${series.map((s) => `${s.name} ${s.points.length ? s.points.map((p) => `${xs[p.i].label} ${Math.round(p.value)}${unit}`).join(', ') : '점 없음'}`).join('; ')}`;
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: `chart chart-trend${W > width ? ' chart-wide' : ''}`, width: W, height: H, style: `width:${W}px;max-width:none`, role: 'img', 'aria-label': label, preserveAspectRatio: 'xMinYMin meet' }, el('title', {}, title));
  for (const f of [0, 0.5, 1]) { const y = yOf(f * yMax); svg.append(el('line', { x1: L, x2: W - R, y1: y, y2: y, stroke: '#cfcfcf', 'stroke-width': 1 }), el('text', { x: L - 6, y: y + 4, 'font-size': 14, 'text-anchor': 'end', fill: 'currentColor' }, Math.round(f * yMax))); }
  xs.forEach((x, i) => {
    if (x.empty) svg.append(el('line', { x1: xOf(i), x2: xOf(i), y1: H - B, y2: H - B + 5, stroke: '#9a9a9a', 'stroke-width': 1 }));
    const every = Math.max(1, Math.ceil(n / (rot ? 40 : 10)));
    if (i % every !== 0 && i !== n - 1) return;
    svg.append(el('text', { x: xOf(i), y: H - B + (rot ? 14 : 18), 'font-size': 13, fill: x.empty ? '#777' : 'currentColor', 'text-anchor': rot ? 'end' : 'middle', transform: rot ? `rotate(-60 ${xOf(i)} ${H - B + 14})` : null }, x.label));
  });
  const drawn = series.map((s, si) => ({ ci: colorIndex(s, si), pts: s.points.map((p) => ({ x: xOf(p.i), y: yOf(p.value), p })) }));
  spreadOverlaps(drawn.flatMap((d) => d.pts));
  for (const d of drawn) {
    const color = lineColor(d.ci);
    if (d.pts.length > 1) svg.append(el('polyline', { points: d.pts.map((q) => `${q.x},${q.y}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-dasharray': dashOf(d.ci) }));
    for (const q of d.pts) svg.append(pointMarker(q.x, q.y, color, q.p.flags, q.p.tip));
  }
  return svg;
}

/** The legend of the point markers (HTML-free: returns [{key, symbol, text}] so the screen can draw it with real text). */
export const MARKER_LEGEND = Object.freeze([
  { key: 'session', symbol: '●', text: '세션' }, { key: 'partial', symbol: '◎', text: '일부 완료' },
  { key: 'corrected', symbol: '★', text: '상담가 정정 반영' }, { key: 'earlier', symbol: '□', text: '이전 기록(다른 설정으로 계산)' },
]);
