// Grouped horizontal bars (inline SVG, no library) for 상세 > 비교. One row per category, one bar per series in it. Colour is never the only cue: series differ by fill pattern
// (solid / hatched / dotted) and every bar has its value written at its end; a missing value is written as text ("기록 없음" / "가중치 미설정"), never drawn as 0.
import { PALETTE } from '../../results/charts.js';

const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, ...kids) {
  const e = globalThis.document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, String(v));
  for (const c of kids.flat()) if (c !== null && c !== undefined) e.append(c instanceof globalThis.Node ? c : globalThis.document.createTextNode(String(c)));
  return e;
}
export const SERIES_FILL = (i) => ['solid', 'hatch', 'dots'][i % 3];
/** The fill of series i: [fill attribute value, pattern def or null]. */
function fillOf(i, id) {
  const color = PALETTE[i % PALETTE.length]; const kind = SERIES_FILL(i);
  if (kind === 'solid') return { fill: color, def: null };
  const pid = `${id}-p${i}`;
  const def = kind === 'hatch'
    ? el('pattern', { id: pid, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(45)' }, el('rect', { width: 6, height: 6, fill: '#fff' }), el('rect', { width: 3, height: 6, fill: color }))
    : el('pattern', { id: pid, width: 6, height: 6, patternUnits: 'userSpaceOnUse' }, el('rect', { width: 6, height: 6, fill: '#fff' }), el('circle', { cx: 3, cy: 3, r: 1.8, fill: color }));
  return { fill: `url(#${pid})`, def };
}
let seq = 0;
/**
 * @param {{ title: string, categories: Array<{label: string, cells: Array<{value: number|null, text?: string, note?: string|null}>}>, series: string[], max: number, unit?: string, width?: number }} o
 * A cell with value null shows its note (default 기록 없음).
 */
export function groupedBars({ title, categories, series, max, unit = '', width = 480 }) {
  const id = `gb${seq += 1}`;
  const W = Math.max(width, 360); const left = 8; const right = 84; const trackW = W - left - right; const fs = 14; const bh = 16; const gap = 4; const labelH = 20; const pad = 14;
  const catH = labelH + series.length * (bh + gap) + pad; const H = categories.length * catH + 8;
  const fills = series.map((_, i) => fillOf(i, id));
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart chart-grouped', style: `width:${W}px;max-width:none`, role: 'img',
    'aria-label': `${title}: ${categories.map((c) => `${c.label} ${c.cells.map((x, i) => `${series[i]} ${x.value === null ? (x.note ?? '기록 없음') : (x.text ?? `${Math.round(x.value)}${unit}`)}`).join(', ')}`).join('; ')}`.slice(0, 700) },
  el('title', {}, title), el('defs', {}, fills.map((f) => f.def)));
  categories.forEach((c, ci) => {
    const y0 = 4 + ci * catH;
    svg.append(el('text', { x: left, y: y0 + fs, 'font-size': fs, 'font-weight': 600, fill: 'currentColor' }, c.label));
    c.cells.forEach((cell, si) => {
      const y = y0 + labelH + si * (bh + gap); const has = cell.value !== null && cell.value !== undefined && Number.isFinite(cell.value);
      const w = has ? Math.max(1, Math.min(1, cell.value / max) * trackW) : 0;
      svg.append(el('rect', { x: left, y, width: trackW, height: bh, fill: '#eee' }),
        has ? el('rect', { x: left, y, width: w, height: bh, fill: fills[si].fill, stroke: PALETTE[si % PALETTE.length], 'stroke-width': 1.5 }, el('title', {}, `${series[si]}`)) : null,
        el('text', { x: has ? left + trackW + 6 : left + 6, y: y + bh - 3, 'font-size': 13, 'font-weight': has ? 700 : 400, fill: has ? 'currentColor' : '#555' }, has ? (cell.text ?? `${Math.round(cell.value)}${unit}`) : (cell.note ?? '기록 없음')));
    });
  });
  return svg;
}
/** Legend of the series: a small swatch with the same fill pattern + the name (HTML so it wraps). */
export function seriesLegend(series) {
  const ul = globalThis.document.createElement('ul'); ul.className = 'marker-legend visual-legend'; ul.setAttribute('aria-label', '막대 설명');
  series.forEach((name, i) => {
    const f = fillOf(i, `lg${seq += 1}`);
    const sw = el('svg', { viewBox: '0 0 18 14', width: 18, height: 14, 'aria-hidden': 'true' }, el('defs', {}, f.def), el('rect', { x: 1, y: 1, width: 16, height: 12, fill: f.fill, stroke: PALETTE[i % PALETTE.length], 'stroke-width': 1.5 }));
    const li = globalThis.document.createElement('li'); li.append(sw, ` ${name}`); ul.append(li);
  });
  return ul;
}
