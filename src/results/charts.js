// Inline SVG charts (no library). Colorblind-safe: the Okabe-Ito palette plus a different MARKER SHAPE per series, direct value labels, and every chart is
// meant to be shown with a table fallback (see screens.js). Text only: no sound, nothing is stored.
const NS = 'http://www.w3.org/2000/svg';
export const PALETTE = Object.freeze(['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#D55E00', '#56B4E9', '#000000']);
const MARKERS = ['circle', 'square', 'triangle', 'diamond', 'cross'];

function el(tag, attrs = {}, ...children) {
  const e = globalThis.document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  for (const c of children.flat()) if (c !== null && c !== undefined) e.append(c instanceof globalThis.Node ? c : globalThis.document.createTextNode(String(c)));
  return e;
}
const text = (x, y, s, attrs = {}) => el('text', { x, y, 'font-size': 12, fill: 'currentColor', ...attrs }, s);

/** One bar per item { label, value|null, valueText?, note? }, scale 0..max. Labels sit ABOVE each bar, so narrow screens need no side space.
 *  value null = no bar, only the text (e.g. "기록 없음"). Tick labels 0 / half / max sit under the last bar. */
export function barChart({ items, max = 100, title, unit = '', width = null }) {
  const W = width ?? 360; const big = width !== null; const fs = big ? 15 : 13; const bh = big ? 22 : 16; const rowH = big ? 56 : 46; const left = 8; const right = unit ? 64 : (big ? 56 : 48); const trackW = W - left - right; const H = Math.max(1, items.length) * rowH + (big ? 30 : 26);
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart chart-bar', ...(width ? { width: W, height: H, style: `width:${W}px;max-width:none` } : {}), role: 'img', 'aria-label': `${title}: ${items.map((i) => `${i.label} ${i.valueText ?? i.value}`).join(', ')}`, preserveAspectRatio: 'xMinYMin meet' }, el('title', {}, title));
  items.forEach((it, i) => {
    const y = 4 + i * rowH; const has = it.value !== null && it.value !== undefined && Number.isFinite(it.value);
    const w = has ? Math.max(0, Math.min(1, it.value / max)) * trackW : 0;
    svg.append(text(left, y + fs + 1, it.label, { 'font-size': fs }),
      el('rect', { x: left, y: y + fs + 7, width: trackW, height: bh, fill: '#e6e6e6' }),
      has ? el('rect', { x: left, y: y + fs + 7, width: w, height: bh, fill: PALETTE[0] }) : null,
      has ? text(left + trackW + 6, y + fs + 7 + bh - 5, it.valueText ?? `${Math.round(it.value)}${unit}`, { 'font-weight': 700, 'font-size': fs })
        : text(left + 6, y + fs + 7 + bh - 5, it.valueText ?? '기록 없음', { 'font-size': big ? 14 : 12, fill: '#555' }));
  });
  const yAxis = items.length * rowH + 8;
  for (const f of [0, 0.5, 1]) svg.append(text(left + f * trackW, yAxis + 12, Math.round(f * max), { 'font-size': big ? 13 : 11, 'text-anchor': f === 0 ? 'start' : (f === 1 ? 'end' : 'middle'), fill: '#555' }));
  return svg;
}

const marker = (shape, x, y, color, hollow = false) => {
  const r = 4.5;
  const fill = hollow ? '#fff' : color; const ring = hollow ? { stroke: color, 'stroke-width': 2 } : {};
  if (shape === 'square') return el('rect', { x: x - r, y: y - r, width: 2 * r, height: 2 * r, fill, ...ring });
  if (shape === 'triangle') return el('polygon', { points: `${x},${y - r - 1} ${x - r - 1},${y + r} ${x + r + 1},${y + r}`, fill, ...ring });
  if (shape === 'diamond') return el('polygon', { points: `${x},${y - r - 1} ${x + r + 1},${y} ${x},${y + r + 1} ${x - r - 1},${y}`, fill, ...ring });
  if (shape === 'cross') return el('path', { d: `M${x - r} ${y - r}L${x + r} ${y + r}M${x + r} ${y - r}L${x - r} ${y + r}`, stroke: color, 'stroke-width': 2.5, fill: 'none' });
  return el('circle', { cx: x, cy: y, r, fill, ...ring });
};
export const markerOf = (i) => MARKERS[i % MARKERS.length];
export const colorOf = (i) => PALETTE[i % PALETTE.length];

/** Lines over `days` (strings); series = [{ id, name, points: [{ day, value, partial? }] }]; y scale 0..yMax. `colorIndex` keeps a series' colour when others are switched off.
 *  A point with partial:true is a hollow marker (the day was only partly completed). */
export function lineChart({ days, series, yMax = 100, title, unit = '', colorIndex = (s, i) => i, width = null, large = false, pointTip = null, labelMax = 6 }) {
  // large (the participant's 추이 tab): a bigger drawing, small axis texts, and the y labels start at the left edge of the content. Everything else (the counselor charts) is unchanged.
  const W = width ?? (large ? 440 : 360); const H = large ? 320 : 230; const L = large ? 28 : 40; const R = large ? 14 : 26; const T = large ? 14 : 12; const B = large ? 40 : 44;
  const axisFont = large ? 10 : 12;
  const xOf = (i) => (days.length <= 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (days.length - 1));
  const yOf = (v) => T + (1 - Math.max(0, Math.min(1, v / yMax))) * (H - T - B);
  const label = `${title}: ${series.map((s) => `${s.name} ${s.points.map((p) => `${p.day} ${Math.round(p.value)}${unit}`).join(', ')}`).join('; ')}`;
  // no <title> child in the large chart: it would pop up the chart name when the mouse rests on the drawing (the point tooltips say the score instead)
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: `chart chart-line${large ? ' chart-large' : ''}`, ...(width ? { width: W, height: H, style: `width:${W}px;max-width:none` } : {}), role: 'img', 'aria-label': label, preserveAspectRatio: 'xMinYMin meet' }, large ? null : el('title', {}, title));
  for (const f of [0, 0.5, 1]) { const y = yOf(f * yMax); svg.append(el('line', { x1: L, x2: W - R, y1: y, y2: y, stroke: '#cfcfcf', 'stroke-width': 1 }), text(L - 6, y + 4, Math.round(f * yMax), { 'text-anchor': 'end', 'font-size': large ? 11 : 12 })); }
  days.forEach((d, i) => { if (days.length <= labelMax || i % Math.ceil(days.length / labelMax) === 0 || i === days.length - 1) svg.append(text(xOf(i), H - B + (large ? 16 : 18), d.slice(5), { 'text-anchor': 'middle', 'font-size': axisFont })); });
  svg.append(text(W / 2, H - 6, '날짜', { 'text-anchor': 'middle', 'font-size': axisFont, fill: '#555' }));
  series.forEach((s, si) => {
    const ci = colorIndex(s, si);
    const pts = s.points.map((p) => [xOf(days.indexOf(p.day)), yOf(p.value), p.partial === true, p]);
    if (pts.length > 1) svg.append(el('polyline', { points: pts.map((p) => `${p[0]},${p[1]}`).join(' '), fill: 'none', stroke: colorOf(ci), 'stroke-width': 2 }));
    for (const [x, y, partial, p] of pts) {
      const m = marker(markerOf(ci), x, y, colorOf(ci), partial);
      if (pointTip) { // a focusable point: hover and keyboard focus show the day's score (the caller draws the tooltip)
        const g = el('g', { class: 'chart-point', tabindex: 0, role: 'img', 'aria-label': pointTip(p, s), 'data-tip': pointTip(p, s), 'data-x': x, 'data-y': y }, m);
        svg.append(g);
      } else svg.append(m);
    }
  });
  return svg;
}

/** The legend as plain HTML nodes is built by the caller; this gives the shape name for the text legend. */
export const MARKER_NAME = Object.freeze({ circle: '●', square: '■', triangle: '▲', diamond: '◆', cross: '✕' });
