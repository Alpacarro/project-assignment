// Pure helpers of the room layout editor (layout-editor.html): presets, ordering, naming and bulk edits of the
// placed outlines of a hwc-layout/1 file. All lengths in mm.
import { expandNames } from './current-room.js';

export { expandNames };

/** Footprints of the cabinet types in use. Width = opening side, depth = front to back. */
export const CABINET_PRESETS = [
  { id: 'ws1-48', label: 'Existing WS1–48 cabinet', widthMm: 1100, depthMm: 700, heightMm: 2400, type: 'Existing WS1–48' },
  { id: 'jklo', label: 'Existing J, K, L, O cabinet', widthMm: 1150, depthMm: 700, heightMm: 2080, type: 'Existing J, K, L, O' },
  { id: 'ws-shelf', label: 'Existing WS shelf (WS49–64, WS69–74)', widthMm: 1640, depthMm: 500, heightMm: 1500, type: 'Existing WS shelf (WS49–64, WS69–74)' },
  { id: 'ws65', label: 'Existing WS65–68 cabinet', widthMm: 1210, depthMm: 750, heightMm: 2400, type: 'Existing WS65–68' },
  { id: 'sr', label: 'Straight-room cabinet (half a carriage)', widthMm: 1121, depthMm: 722, heightMm: null, type: 'Straight-room cabinet' },
  { id: 'new', label: 'New HWC room cabinet', widthMm: 1100, depthMm: 800, heightMm: 2450, type: 'New HWC room cabinet' },
];

/** Size along x and y of a preset for a cabinet opened from `face` (N/S: width along x; E/W: width along y). */
export function presetSize(preset, face) {
  return face === 'E' || face === 'W'
    ? { sizeXMm: preset.depthMm, sizeYMm: preset.widthMm }
    : { sizeXMm: preset.widthMm, sizeYMm: preset.depthMm };
}

const ROT = { N: 'E', E: 'S', S: 'W', W: 'N', auto: 'auto' };

/** Turns an outline 90° clockwise about its centre (and its opening side with it). */
export function rotate90(o) {
  const cx = o.xMm + o.sizeXMm / 2, cy = o.yMm + o.sizeYMm / 2;
  return { ...o, xMm: Math.round(cx - o.sizeYMm / 2), yMm: Math.round(cy - o.sizeXMm / 2), sizeXMm: o.sizeYMm, sizeYMm: o.sizeXMm, face: ROT[o.face ?? 'auto'] };
}

/**
 * Orders outlines for naming. 'rows' = top row first, left → right; 'rows-rtl' = top row first, right → left;
 * 'columns' = left column first, top → bottom; 'columns-btt' = left column first, bottom → top.
 * Rows/columns group outlines whose centres are within `tolMm`.
 */
export function orderOutlines(list, order = 'rows', tolMm = 300) {
  const cx = (o) => o.xMm + o.sizeXMm / 2, cy = (o) => o.yMm + o.sizeYMm / 2;
  const byColumns = order.startsWith('columns');
  const [major, minor] = byColumns ? [cx, cy] : [cy, cx];
  const dir = order === 'rows-rtl' || order === 'columns-btt' ? -1 : 1;
  const sorted = list.slice().sort((a, b) => major(a) - major(b));
  const lines = [];
  for (const o of sorted) {
    const line = lines.at(-1);
    if (line && major(o) - line.start <= tolMm) line.items.push(o);
    else lines.push({ start: major(o), items: [o] });
  }
  return lines.flatMap((l) => l.items.sort((a, b) => dir * (minor(a) - minor(b))));
}

/** Gives ordered outlines the names in order; every outline takes one name. */
export function assignOutlineNames(ordered, names) {
  if (names.length !== ordered.length) throw new Error(`${ordered.length} outlines need ${ordered.length} names, but ${names.length} were given.`);
  return ordered.map((o, i) => ({ ...o, name: names[i] }));
}

/** Unique id for a new outline. */
export function newOutlineId(placed, prefix = 'ed') {
  const ids = new Set(placed.map((p) => p.id));
  for (let n = placed.length + 1; ; n++) if (!ids.has(`${prefix}-${n}`)) return `${prefix}-${n}`;
}

/**
 * Applies one bulk edit to the selected outlines (ids). Fields left null/'' are kept. `names` (text) assigns names in
 * `order`; `dx`/`dy` move them; `preset` sets the footprint (keeping each outline's opening side) and height.
 */
export function bulkEdit(placed, ids, { category = '', face = '', heightMm = null, type = '', preset = '', names = '', order = 'rows', dx = 0, dy = 0, notes = '' } = {}) {
  const sel = new Set(ids);
  const p = preset ? CABINET_PRESETS.find((x) => x.id === preset) : null;
  let edited = placed.filter((o) => sel.has(o.id)).map((o) => {
    let n = { ...o, xMm: o.xMm + dx, yMm: o.yMm + dy };
    if (category) n.category = category;
    if (face) n.face = face;
    if (p) {
      const tall = n.sizeYMm > n.sizeXMm;
      const f = n.face === 'auto' ? (tall ? 'E' : 'N') : n.face;
      n = { ...n, ...presetSize(p, f), heightMm: p.heightMm, type: p.type };
    }
    if (heightMm !== null && heightMm !== '') n.heightMm = Number(heightMm) > 0 ? Number(heightMm) : null;
    if (type) n.type = type;
    if (notes) n.notes = notes;
    return n;
  });
  const list = expandNames(names);
  if (list.length) {
    const named = new Map(assignOutlineNames(orderOutlines(edited, order), list).map((o) => [o.id, o]));
    edited = edited.map((o) => named.get(o.id));
  }
  const byId = new Map(edited.map((o) => [o.id, o]));
  return placed.map((o) => byId.get(o.id) ?? o);
}
