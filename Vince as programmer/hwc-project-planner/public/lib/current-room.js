import { normCabinet } from './scope.js';

export const MAP_SCHEMA = 'hwc-current-room-map/1';
// The room is rendered from the vector PDF "B1L1_WW50-Model.pdf" (crop of the HWC room, 4 px per PDF point).
export const DRAWING_ID = 'b1l1-ww50-pdf-v2';
export const LEGACY_DRAWING_IDS = ['b1l1-ww50-supplied-image'];
export const DRAWING_WIDTH = 1440;
export const DRAWING_HEIGHT = 1248;
// Calibrated from the drawing's 19.5 m and 17.395 m dimension lines: 16.552 PDF points per metre × 4 px per point.
export const PX_PER_CM = 0.66208;
export const MAP_STORAGE_KEY = 'hwc-current-room-map-v1';

export const emptyCurrentRoomMap = () => ({
  schema: MAP_SCHEMA,
  drawing: DRAWING_ID,
  width: DRAWING_WIDTH,
  height: DRAWING_HEIGHT,
  cabinets: [],
});

/** Physical size of an outline in centimetres (width along the drawing's x axis, height along y). */
export const outlineCm = (c) => ({ width: c.width / PX_PER_CM, height: c.height / PX_PER_CM });

/**
 * Hardware Map cabinet names held by an outline. A double cabinet is two cabinets side by side, drawn as one
 * outline on the plan; it is split across its longer side (left | right, or top | bottom when drawn upright).
 */
export function cabinetNames(c) {
  if (c?.kind !== 'ws') return [];
  return (c.double ? [c.name, c.name2] : [c.name]).map((n) => normCabinet(n)).filter(Boolean);
}

/** The two halves of a double outline, in drawing pixels. */
export function halves(c) {
  if (c.width >= c.height) {
    const w = c.width / 2;
    return [{ x: c.x, y: c.y, width: w, height: c.height }, { x: c.x + w, y: c.y, width: w, height: c.height }];
  }
  const h = c.height / 2;
  return [{ x: c.x, y: c.y, width: c.width, height: h }, { x: c.x, y: c.y + h, width: c.width, height: h }];
}

export const halfLabels = (c) => (c.width >= c.height ? ['Left half', 'Right half'] : ['Top half', 'Bottom half']);

/** A saved map from the earlier screenshot drawing with no outlines can be replaced safely. */
export function isEmptyLegacyMap(map) {
  return !!map && map.schema === MAP_SCHEMA && LEGACY_DRAWING_IDS.includes(map.drawing) &&
    Array.isArray(map.cabinets) && map.cabinets.length === 0;
}

export function validateCurrentRoomMap(map) {
  if (map && LEGACY_DRAWING_IDS.includes(map.drawing) && map.cabinets?.length) {
    throw new Error('This map was drawn on the earlier screenshot, which has a different scale and crop. Its outlines cannot be moved onto the PDF drawing; redraw or re-identify them on the traced outlines.');
  }
  if (!map || typeof map !== 'object' || map.schema !== MAP_SCHEMA ||
      map.drawing !== DRAWING_ID || map.width !== DRAWING_WIDTH || map.height !== DRAWING_HEIGHT ||
      !Array.isArray(map.cabinets) || map.cabinets.length > 2000) {
    throw new Error('Invalid map format or wrong drawing. Use an exported current-room map for this drawing.');
  }
  const ids = new Set(), names = new Set();
  for (const [index, c] of map.cabinets.entries()) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id.trim() || c.id.length > 100 || ids.has(c.id)) {
      throw new Error(`Cabinet ${index + 1} has a missing or duplicate ID.`);
    }
    ids.add(c.id);
    if (!['ws', 'other', 'unknown'].includes(c.kind) || typeof c.name !== 'string' || c.name.length > 120 ||
        typeof c.notes !== 'string' || c.notes.length > 500) {
      throw new Error(`Cabinet ${index + 1} has invalid identification details.`);
    }
    if (c.double !== undefined && typeof c.double !== 'boolean') throw new Error(`Cabinet ${index + 1} has an invalid double-cabinet setting.`);
    if (c.name2 !== undefined && (typeof c.name2 !== 'string' || c.name2.length > 120)) throw new Error(`Cabinet ${index + 1} has an invalid second name.`);
    const { x, y, width, height } = c;
    if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v)) ||
        x < 0 || y < 0 || width < 3 || height < 3 || x + width > DRAWING_WIDTH + 1e-6 || y + height > DRAWING_HEIGHT + 1e-6) {
      throw new Error(`Cabinet ${index + 1} has an invalid outline.`);
    }
    if (c.kind === 'ws') {
      const parts = c.double ? [c.name, c.name2 ?? ''] : [c.name];
      parts.forEach((part, k) => {
        const name = normCabinet(part);
        const which = c.double ? ` (${halfLabels(c)[k].toLowerCase()})` : '';
        if (!name) throw new Error(`Cabinet ${index + 1}${which} needs a Hardware Map cabinet name.`);
        if (names.has(name)) throw new Error(`Hardware Map cabinet "${name}" is assigned more than once.`);
        names.add(name);
      });
    }
  }
  return map;
}

/** Outlines traced from the PDF that are not on the map yet (matched by their trace ID). */
export function tracedOutlinesToAdd(map, trace) {
  const have = new Set(map.cabinets.map((c) => c.id));
  return trace.outlines.filter((o) => !have.has(o.id)).map((o) => ({
    id: o.id, kind: o.kind, name: o.name ?? '', name2: '', double: !!o.double, notes: o.notes ?? '',
    x: o.x, y: o.y, width: o.width, height: o.height,
  }));
}

/** Outlines treated as one row when their vertical centres are this close (drawing px, ≈ 30 cm). */
const ROW_TOLERANCE = 20;

/**
 * Orders outlines for naming. 'rows' = top row first, left → right; 'rows-rtl' = top row first, right → left;
 * 'columns' = left column first, top → bottom. Rows/columns group outlines whose centres are close.
 */
export function namingOrder(cabinets, order = 'rows') {
  const cx = (c) => c.x + c.width / 2, cy = (c) => c.y + c.height / 2;
  const [major, minor] = order === 'columns' ? [cx, cy] : [cy, cx];
  const dir = order === 'rows-rtl' ? -1 : 1;
  const sorted = cabinets.slice().sort((a, b) => major(a) - major(b));
  const lines = [];
  for (const c of sorted) {
    const line = lines.at(-1);
    if (line && major(c) - line.start <= ROW_TOLERANCE) line.items.push(c);
    else lines.push({ start: major(c), items: [c] });
  }
  return lines.flatMap((l) => l.items.sort((a, b) => dir * (minor(a) - minor(b))));
}

/**
 * Expands a list of names separated by commas, spaces or new lines. A range such as "WS1-10" or "WS1-WS10"
 * (also descending, "WS10-1") becomes WS1, WS2, … WS10.
 */
export function expandNames(text) {
  const out = [];
  for (const token of String(text ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const m = token.match(/^([A-Za-z]*)(\d+)-(?:\1)?(\d+)$/i);
    if (!m) { out.push(token); continue; }
    const [, prefix, a, b] = m, from = Number(a), to = Number(b), step = from <= to ? 1 : -1;
    if (Math.abs(to - from) > 500) throw new Error(`The range ${token} is too long.`);
    for (let n = from; n !== to + step; n += step) out.push(`${prefix}${n}`);
  }
  return out;
}

/** Assigns names to ordered outlines; a double outline takes two (its first then its second half). */
export function assignNames(ordered, names) {
  const needed = ordered.reduce((n, c) => n + (c.double ? 2 : 1), 0);
  if (names.length !== needed) {
    throw new Error(`${ordered.length} outlines need ${needed} names (double cabinets take two), but ${names.length} were given.`);
  }
  let k = 0;
  return ordered.map((c) => (c.double ? { ...c, name: names[k++], name2: names[k++] } : { ...c, name: names[k++], name2: '' }));
}

export function inventoryByCabinet(items) {
  const groups = new Map();
  for (const item of items) {
    const name = normCabinet(item.cab);
    if (!name) continue;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  return groups;
}

export function matchingInventory(cabinet, groups) {
  return cabinetNames(cabinet).flatMap((name) => groups.get(name) ?? []);
}
