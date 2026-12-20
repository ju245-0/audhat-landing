// ONE shared component that draws the keys as small images (inline SVG): the pad keys as the pad is described in legacy core/keypad.py
//   [4] blue + up arrow   [5] triangle (O)   [6] white + up arrow
//   [1] blue + down arrow [2] square (X)     [3] white + down arrow
// plus Space and Enter. Legacy has no image files for them (the pad is a physical device), so they are drawn here.
// ids: bu bd wu wd t s o x space enter     (t / s are the triangle / square keys; o / x show the same keys as O / X in voice reaction)
// Text captions stay as small labels next to the image.
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => {
  const el = globalThis.document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  kids.forEach((c) => el.append(c));
  return el;
};

export const KEY_NAMES = Object.freeze({
  bu: '파랑 위', bd: '파랑 아래', wu: '흰색 위', wd: '흰색 아래', t: '세모', s: '네모', o: 'O', x: 'X', space: '스페이스', enter: '엔터',
});
export const KEY_IDS = Object.freeze(Object.keys(KEY_NAMES));

const BLUE = '#2f6fed';
const INK = '#1f2933';
const CAP = '#eef0f3';
const LINE = '#98a2b3';
const ARROW_UP = 'M24 11 L37 26 H29 V37 H19 V26 H11 Z';

function cap(fill, stroke = LINE) { return svg('rect', { x: 2, y: 2, width: 44, height: 44, rx: 9, fill, stroke, 'stroke-width': 2 }); }
const arrow = (down, fill) => svg('path', { d: ARROW_UP, fill, transform: down ? 'rotate(180 24 24)' : '' });

const DRAW = {
  bu: () => [cap(BLUE, '#1c4fb8'), arrow(false, '#fff')],
  bd: () => [cap(BLUE, '#1c4fb8'), arrow(true, '#fff')],
  wu: () => [cap('#ffffff'), arrow(false, INK)],
  wd: () => [cap('#ffffff'), arrow(true, INK)],
  t: () => [cap(CAP), svg('polygon', { points: '24,10 38,36 10,36', fill: INK })],
  s: () => [cap(CAP), svg('rect', { x: 12, y: 12, width: 24, height: 24, fill: INK })],
  o: () => [cap(CAP), svg('circle', { cx: 24, cy: 24, r: 12, fill: 'none', stroke: INK, 'stroke-width': 5 })],
  x: () => [cap(CAP), svg('path', { d: 'M13 13 L35 35 M35 13 L13 35', stroke: INK, 'stroke-width': 5, 'stroke-linecap': 'round', fill: 'none' })],
};

let nameOverrides = {};
/** Per-activity key names (모양 방향 바꾸기 calls the white keys just 위 / 아래). Set when an activity starts, cleared when it ends. Names only: no scoring or record uses it. */
export const setKeyNameOverrides = (o = {}) => { nameOverrides = o; };
export const nameOfKey = (id) => nameOverrides[id] ?? KEY_NAMES[id];

/** The key as an <svg> element (square 48x48 viewBox; wider for Space and Enter). */
export function keyImage(id, { size = 44 } = {}) {
  if (!KEY_NAMES[id]) throw new RangeError(`unknown key "${id}"`);
  const wide = id === 'space' || id === 'enter';
  const w = wide ? 96 : 48;
  const parts = wide
    ? [svg('rect', { x: 2, y: 8, width: 92, height: 32, rx: 9, fill: CAP, stroke: LINE, 'stroke-width': 2 }),
      (() => { const t = svg('text', { x: 48, y: 30, 'text-anchor': 'middle', 'font-size': 14, fill: INK, 'font-family': 'sans-serif' }); t.textContent = id === 'space' ? 'Space' : 'Enter ↵'; return t; })()]
    : DRAW[id]();
  const el = svg('svg', { viewBox: `0 0 ${w} 48`, width: Math.round((size * w) / 48), height: size, role: 'img', 'aria-label': nameOfKey(id), class: `key-image key-${id}`, 'data-key': id }, ...parts);
  return el;
}

/** Image + small caption (the key name). */
export function keyChip(id, { size = 44, caption = true } = {}) {
  const chip = globalThis.document.createElement('span');
  chip.className = 'key-chip';
  chip.append(keyImage(id, { size }));
  if (caption) { const c = globalThis.document.createElement('span'); c.className = 'key-caption'; c.textContent = nameOfKey(id); chip.append(c); }
  return chip;
}

/** A row of key chips ("none" text when the list is empty). */
export function keyRow(ids, { none = '누르지 않음', size = 40 } = {}) {
  const row = globalThis.document.createElement('span');
  row.className = 'key-row';
  if (!ids.length) { row.classList.add('none'); row.textContent = none; return row; }
  ids.forEach((id) => row.append(keyChip(id, { size })));
  return row;
}
