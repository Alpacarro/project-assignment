// Generic room model built from a layout file (see README "Layout file format").
//
// A block is a run of racks side by side along its "u" axis; the cabinets of each rack row
// are lined up along the "v" axis. rowsRun = 'y' means rows run north–south (u = x, v = y),
// rowsRun = 'x' means rows run west–east (u = y, v = x). Between neighbouring racks there are
// aisles ("gaps"). In a mobile block only one gap is open at a time and opening another one
// moves carriages; in a static block every aisle is always open.
//
// Placed outlines (layout.placed) are individually positioned rectangles in room millimetres: assignable cabinets
// with their own footprint and height, and obstacles. Their walking distance is the shortest path from the start
// point (layout.exit) on a 100 mm grid around every wall, obstacle and cabinet, grown by layout.walkClearanceMm.

import { buildMmGrid, cabinetAccess, distanceField, nearestFreeCell, pathPoints, DEFAULT_CLEARANCE_MM } from './grid-route.js';

export const LAYOUT_SCHEMA = 'hwc-layout/1';

const CABINET_DEFAULTS = { widthMm: 1100, depthMm: 800, heightMm: 2450, shelfThicknessMm: 2, plinthMm: 100 };
const MAX_CABINETS = 2000;
const MAX_PLACED = 5000;
export const PLACED_CATEGORIES = ['cabinet', 'obstacle', 'unknown'];
export const PLACED_FACES = ['auto', 'N', 'S', 'E', 'W'];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** Room-coordinate rectangle of a placed outline. */
export const placedRect = (p) => ({ x: p.xMm, y: p.yMm, width: p.sizeXMm, height: p.sizeYMm });
const overlaps = (a, b) => a.x < b.x + b.width - 5 && b.x < a.x + a.width - 5 && a.y < b.y + b.height - 5 && b.y < a.y + a.height - 5;

/** Placed outlines: individually positioned cabinets (assignable) and obstacles, all in mm. */
function validatePlaced(raw, L, errors, warnings) {
  const err = (m) => errors.push(m);
  const before = errors.length;
  const list = Array.isArray(raw.placed) ? raw.placed : [];
  if (raw.placed !== undefined && !Array.isArray(raw.placed)) err('placed must be a list of outlines.');
  if (list.length > MAX_PLACED) err(`The layout has ${list.length} placed outlines; the maximum is ${MAX_PLACED}.`);
  const ids = new Set();
  const out = [];
  list.slice(0, MAX_PLACED).forEach((p, i) => {
    const where = `placed[${i}]${isObj(p) && p.name ? ` ("${p.name}")` : ''}`;
    if (!isObj(p)) return err(`${where} must be an object.`);
    const category = p.category ?? 'cabinet';
    if (!PLACED_CATEGORIES.includes(category)) err(`${where}.category must be "cabinet", "obstacle" or "unknown".`);
    if (!['xMm', 'yMm', 'sizeXMm', 'sizeYMm'].every((k) => isNum(p[k])) || !(p.sizeXMm > 0 && p.sizeYMm > 0)) {
      err(`${where} needs xMm, yMm and positive sizeXMm, sizeYMm.`);
    }
    const face = p.face ?? 'auto';
    if (!PLACED_FACES.includes(face)) err(`${where}.face must be auto, N, S, E or W.`);
    const heightMm = p.heightMm ?? null;
    if (heightMm !== null && !(isNum(heightMm) && heightMm > 0)) err(`${where}.heightMm must be a positive number or empty.`);
    const name = String(p.name ?? '').trim();
    if (category === 'cabinet' && !name) err(`${where}: an assignable cabinet needs a name.`);
    const id = String(p.id ?? `P${i + 1}`);
    if (ids.has(id)) err(`${where}: duplicate outline id "${id}".`);
    ids.add(id);
    out.push({ id, category, name, type: String(p.type ?? ''), xMm: p.xMm, yMm: p.yMm, sizeXMm: p.sizeXMm, sizeYMm: p.sizeYMm, heightMm, face, notes: String(p.notes ?? '') });
  });
  if (errors.length > before) return out;
  const W = L.room.widthMm, D = L.room.depthMm;
  const cabs = out.filter((p) => p.category === 'cabinet');
  for (const p of out) {
    if (W && D && (p.xMm < -1 || p.yMm < -1 || p.xMm + p.sizeXMm > W + 1 || p.yMm + p.sizeYMm > D + 1)) {
      warnings.push(`Placed ${p.category === 'cabinet' ? `cabinet ${p.name}` : `outline ${p.name || p.id}`} extends outside the room.`);
    }
  }
  for (const a of cabs) {
    const clash = out.find((b) => b !== a && overlaps(placedRect(a), placedRect(b)));
    if (clash) warnings.push(`Placed cabinet ${a.name} overlaps ${clash.category === 'cabinet' ? `cabinet ${clash.name}` : `outline ${clash.name || clash.id}`}.`);
  }
  return out;
}

/**
 * Checks a layout and fills in defaults. Returns { layout, errors, warnings, cabinetCount };
 * `layout` is only usable when `errors` is empty.
 */
export function validateLayout(raw) {
  const errors = [];
  const warnings = [];
  const err = (m) => errors.push(m);
  if (!isObj(raw)) return { layout: null, errors: ['The layout must be a JSON object.'], warnings, cabinetCount: 0 };
  if (raw.schema !== undefined && raw.schema !== LAYOUT_SCHEMA) warnings.push(`Unknown schema "${raw.schema}", reading it as ${LAYOUT_SCHEMA}.`);

  const L = { schema: LAYOUT_SCHEMA, name: String(raw.name ?? 'Untitled layout') };

  const room = isObj(raw.room) ? raw.room : {};
  if (!(isNum(room.widthMm) && room.widthMm > 0) || !(isNum(room.depthMm) && room.depthMm > 0)) {
    err('room.widthMm and room.depthMm must be positive numbers.');
  }
  L.room = { widthMm: room.widthMm, depthMm: room.depthMm };

  const cab = { ...CABINET_DEFAULTS, ...(isObj(raw.cabinet) ? raw.cabinet : {}) };
  for (const k of Object.keys(CABINET_DEFAULTS)) {
    if (!isNum(cab[k]) || cab[k] < 0 || (k !== 'plinthMm' && cab[k] === 0)) err(`cabinet.${k} must be a positive number.`);
  }
  L.cabinet = Object.fromEntries(Object.keys(CABINET_DEFAULTS).map((k) => [k, cab[k]]));

  const ex = isObj(raw.exit) ? raw.exit : null;
  if (!ex || !isNum(ex.xMm) || !isNum(ex.yMm)) err('exit.xMm and exit.yMm are required: the point operators walk from.');
  L.exit = { xMm: ex?.xMm, yMm: ex?.yMm, widthMm: isNum(ex?.widthMm) ? ex.widthMm : 1000, label: String(ex?.label ?? 'EXIT'), inside: !!ex?.inside };
  if (ex && isNum(ex.xMm) && isNum(ex.yMm) && L.room.widthMm && L.room.depthMm) {
    if (ex.xMm < 0 || ex.yMm < 0 || ex.xMm > L.room.widthMm || ex.yMm > L.room.depthMm) warnings.push('The exit point lies outside the room rectangle.');
  }

  const naming = isObj(raw.naming) ? raw.naming : {};
  L.naming = { prefix: String(naming.prefix ?? 'C'), start: Number.isInteger(naming.start) ? naming.start : 1 };

  L.walls = (Array.isArray(raw.walls) ? raw.walls : []).filter((w, i) => {
    const ok = isObj(w) && ['xMm', 'yMm', 'widthMm', 'depthMm'].every((k) => isNum(w[k]));
    if (!ok) warnings.push(`walls[${i}] ignored: needs xMm, yMm, widthMm, depthMm.`);
    return ok;
  });
  L.labels = (Array.isArray(raw.labels) ? raw.labels : []).filter((t, i) => {
    const ok = isObj(t) && isNum(t.xMm) && isNum(t.yMm) && t.text != null;
    if (!ok) warnings.push(`labels[${i}] ignored: needs text, xMm, yMm.`);
    return ok;
  });
  L.walkClearanceMm = isNum(raw.walkClearanceMm) && raw.walkClearanceMm >= 0 ? raw.walkClearanceMm : DEFAULT_CLEARANCE_MM;
  L.placed = validatePlaced(raw, L, errors, warnings);
  const hasPlacedCabinet = L.placed.some((p) => p.category === 'cabinet');

  const blocks = Array.isArray(raw.blocks) ? raw.blocks : [];
  if (!blocks.length && !hasPlacedCabinet) err('The layout needs at least one storage block or one assignable placed cabinet.');
  const ids = new Set();
  L.blocks = blocks.map((b, bi) => {
    const where = `blocks[${bi}]${isObj(b) && b.id ? ` ("${b.id}")` : ''}`;
    if (!isObj(b)) {
      err(`${where} must be an object.`);
      return null;
    }
    const id = String(b.id ?? `B${bi + 1}`);
    if (ids.has(id)) err(`${where}: duplicate block id "${id}".`);
    ids.add(id);
    const type = b.type ?? 'mobile';
    if (!['mobile', 'static'].includes(type)) err(`${where}.type must be "mobile" or "static".`);
    const rowsRun = b.rowsRun ?? 'y';
    if (!['x', 'y'].includes(rowsRun)) err(`${where}.rowsRun must be "x" or "y".`);
    const o = isObj(b.originMm) ? b.originMm : {};
    if (!isNum(o.x) || !isNum(o.y)) err(`${where}.originMm needs x and y.`);
    if (!Number.isInteger(b.cabinetsPerRow) || b.cabinetsPerRow < 1) err(`${where}.cabinetsPerRow must be a whole number ≥ 1.`);
    const accessEnd = b.accessEnd ?? 'min';
    if (!['min', 'max'].includes(accessEnd)) err(`${where}.accessEnd must be "min" or "max".`);
    const cabinetWidthMm = isNum(b.cabinetWidthMm) ? b.cabinetWidthMm : L.cabinet.widthMm;
    if (!(cabinetWidthMm > 0)) err(`${where}.cabinetWidthMm must be positive.`);

    const racksRaw = Array.isArray(b.racks) ? b.racks : [];
    if (!racksRaw.length) err(`${where}.racks must list at least one rack.`);
    const racks = racksRaw.map((r, ri) => {
      const rw = `${where}.racks[${ri}]`;
      const rtype = r?.type ?? 'double';
      if (!['single', 'double'].includes(rtype)) err(`${rw}.type must be "single" or "double".`);
      const depthMm = isNum(r?.depthMm) ? r.depthMm : rtype === 'single' ? L.cabinet.depthMm : 2 * L.cabinet.depthMm;
      if (!(depthMm > 0)) err(`${rw}.depthMm must be positive.`);
      if (rtype === 'single' && !['+', '-'].includes(r?.faces)) err(`${rw}.faces must be "+" or "-" for a single-sided rack.`);
      return {
        type: rtype,
        depthMm,
        faces: rtype === 'single' ? r.faces : null,
        name: String(r?.name ?? `Rack ${ri + 1}`),
        fixed: type === 'static' ? true : !!r?.fixed,
      };
    });

    const blk = {
      id,
      name: String(b.name ?? `Block ${id}`),
      type,
      rowsRun,
      originMm: { x: o.x, y: o.y },
      cabinetsPerRow: b.cabinetsPerRow,
      cabinetWidthMm,
      endPanelMm: isNum(b.endPanelMm) ? b.endPanelMm : 0,
      accessEnd,
      racks,
      naming: isObj(b.naming) ? { prefix: String(b.naming.prefix ?? L.naming.prefix), start: Number.isInteger(b.naming.start) ? b.naming.start : 1 } : null,
    };

    if (type === 'mobile') {
      if (b.leadingAisleMm || b.trailingAisleMm) warnings.push(`${where}: leading/trailing aisles are only used by static blocks.`);
      blk.openAisleMm = isNum(b.openAisleMm) ? b.openAisleMm : 1000;
      blk.closedGapMm = isNum(b.closedGapMm) ? b.closedGapMm : 0;
      blk.leadingAisleMm = 0;
      blk.trailingAisleMm = 0;
      const gaps = Math.max(0, racks.length - 1);
      if (gaps === 0) err(`${where}: a mobile block needs at least two racks (one aisle).`);
      blk.parkedAisle = Number.isInteger(b.parkedAisle) ? b.parkedAisle : 0;
      if (gaps && (blk.parkedAisle < 0 || blk.parkedAisle >= gaps)) err(`${where}.parkedAisle must be between 0 and ${gaps - 1}.`);
    } else {
      blk.leadingAisleMm = isNum(b.leadingAisleMm) ? b.leadingAisleMm : 0;
      blk.trailingAisleMm = isNum(b.trailingAisleMm) ? b.trailingAisleMm : 0;
      const inner = Math.max(0, racks.length - 1);
      const a = b.aislesMm ?? 1000;
      blk.aislesMm = Array.isArray(a) ? a : Array(inner).fill(a);
      if (blk.aislesMm.length !== inner || !blk.aislesMm.every((x) => isNum(x) && x > 0)) {
        err(`${where}.aislesMm must be one positive width or a list of ${inner} widths (one per aisle between racks).`);
      }
      blk.parkedAisle = 0;
    }
    return blk;
  });

  if (!errors.length) {
    // Every rack row must face an aisle, otherwise its cabinets can't be reached.
    for (const b of L.blocks) {
      const seq = blockSequence(b);
      b.racks.forEach((r, ri) => {
        for (const side of rackSides(r)) {
          if (seq.gapOf(ri, side) == null) err(`Block "${b.id}" rack "${r.name}": its ${side === '-' ? 'lower' : 'upper'} side faces no aisle.`);
        }
      });
    }
  }

  let cabinetCount = 0;
  if (!errors.length) {
    const room = buildRoom(L, { access: { walkSpeedMps: 1, carriageMoveSec: 0, pickSec: 0 } });
    cabinetCount = room.cabinets.length;
    if (cabinetCount > MAX_CABINETS) err(`The layout has ${cabinetCount} cabinets; the maximum is ${MAX_CABINETS}.`);
    if (room.startBlocked) err(`The start point (${L.exit.label}) is inside an obstacle or wall; move it to a free floor area.`);
    else for (const name of room.unreachable) err(`Cabinet ${name} cannot be reached from the start point (${L.exit.label}); free its front or check the walls and obstacles around it.`);
    const names = new Set();
    for (const c of room.cabinets) {
      const key = String(c.id).toUpperCase();
      if (names.has(key)) {
        err(`Cabinet name ${c.id} is used twice; give blocks different naming prefixes or start numbers, and placed cabinets unique names.`);
        break;
      }
      names.add(key);
    }
    for (const b of L.blocks) {
      const bb = blockBounds(b);
      if (bb.x0 < -1 || bb.y0 < -1 || bb.x1 > L.room.widthMm + 1 || bb.y1 > L.room.depthMm + 1) {
        warnings.push(`Block "${b.id}" extends outside the room (${Math.round(bb.x0)}–${Math.round(bb.x1)} × ${Math.round(bb.y0)}–${Math.round(bb.y1)} mm).`);
      }
    }
  }
  return { layout: errors.length ? null : L, errors, warnings, cabinetCount };
}

const rackSides = (r) => (r.type === 'double' ? ['-', '+'] : [r.faces]);

/** Order of racks and aisles along u. Gap indices count from the lowest-u aisle. */
function blockSequence(b) {
  const gapAt = []; // gapAt[k] = index of the aisle before rack k (k = racks.length: after the last rack)
  let g = 0;
  if (b.leadingAisleMm > 0) gapAt[0] = g++;
  for (let k = 1; k < b.racks.length; k++) gapAt[k] = g++;
  if (b.trailingAisleMm > 0) gapAt[b.racks.length] = g++;
  return {
    gapCount: g,
    gapAt,
    gapOf: (ri, side) => (side === '-' ? gapAt[ri] : gapAt[ri + 1]) ?? null,
  };
}

export const gapCount = (b) => blockSequence(b).gapCount;

function gapWidths(b, openGap) {
  const seq = blockSequence(b);
  const widths = new Array(seq.gapCount);
  if (b.type === 'mobile') {
    for (let i = 0; i < seq.gapCount; i++) widths[i] = i === openGap ? b.openAisleMm : b.closedGapMm;
  } else {
    let i = 0;
    if (b.leadingAisleMm > 0) widths[i++] = b.leadingAisleMm;
    for (const w of b.aislesMm) widths[i++] = w;
    if (b.trailingAisleMm > 0) widths[i++] = b.trailingAisleMm;
  }
  return { seq, widths };
}

/** u-extents of every rack, rack row and aisle for a given open aisle (ignored for static blocks). */
export function blockGeometry(b, openGap = b.parkedAisle ?? 0) {
  const { seq, widths } = gapWidths(b, openGap);
  const u0 = b.rowsRun === 'y' ? b.originMm.x : b.originMm.y;
  const racks = [];
  const gaps = [];
  let u = u0;
  const pushGap = (k) => {
    const gi = seq.gapAt[k];
    if (gi == null) return;
    gaps[gi] = { index: gi, u0: u, u1: u + widths[gi] };
    u += widths[gi];
  };
  pushGap(0);
  b.racks.forEach((r, ri) => {
    const rack = { u0: u, u1: u + r.depthMm, rows: {} };
    if (r.type === 'double') {
      rack.rows['-'] = [u, u + r.depthMm / 2];
      rack.rows['+'] = [u + r.depthMm / 2, u + r.depthMm];
    } else {
      rack.rows[r.faces] = [u, u + r.depthMm];
    }
    racks.push(rack);
    u += r.depthMm;
    pushGap(ri + 1);
  });
  const vLen = 2 * b.endPanelMm + b.cabinetsPerRow * b.cabinetWidthMm;
  const v0 = b.rowsRun === 'y' ? b.originMm.y : b.originMm.x;
  return { racks, gaps, u0, u1: u, v0, v1: v0 + vLen, accessV: b.accessEnd === 'max' ? v0 + vLen : v0 };
}

/** Bounding box of a block in room coordinates, using its widest configuration. */
export function blockBounds(b) {
  let lo = Infinity;
  let hi = -Infinity;
  const count = Math.max(1, gapCount(b));
  for (let g = 0; g < count; g++) {
    const geo = blockGeometry(b, g);
    lo = Math.min(lo, geo.u0);
    hi = Math.max(hi, geo.u1);
  }
  const geo = blockGeometry(b);
  return b.rowsRun === 'y' ? { x0: lo, x1: hi, y0: geo.v0, y1: geo.v1 } : { x0: geo.v0, x1: geo.v1, y0: lo, y1: hi };
}

/** Converts block coordinates (u, v) to room coordinates. */
export const toXY = (b, u, v) => (b.rowsRun === 'y' ? { x: u, y: v } : { x: v, y: u });

const SIDE_WORDS = { y: { '-': ['W', 'west'], '+': ['E', 'east'] }, x: { '-': ['N', 'north'], '+': ['S', 'south'] } };

/** v-extent of the cabinet at position `pos` (1 = next to the access end). */
export function cabinetV(b, pos) {
  const w = b.cabinetWidthMm;
  const v0 = b.rowsRun === 'y' ? b.originMm.y : b.originMm.x;
  if (b.accessEnd === 'max') {
    const v1 = v0 + 2 * b.endPanelMm + b.cabinetsPerRow * w - b.endPanelMm - (pos - 1) * w;
    return [v1 - w, v1];
  }
  const start = v0 + b.endPanelMm + (pos - 1) * w;
  return [start, start + w];
}

/** Rectangle of a cabinet in room coordinates for a given open aisle of its block. */
export function cabinetRect(room, cab, openGap) {
  if (cab.rect) return cab.rect;
  const b = room.blockById.get(cab.block);
  const geo = blockGeometry(b, openGap);
  const [u0, u1] = geo.racks[cab.rack].rows[cab.side];
  const [v0, v1] = cabinetV(b, cab.pos);
  const p = toXY(b, u0, v0);
  const q = toXY(b, u1, v1);
  return { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) };
}

/** Walking route exit → aisle mouth → cabinet (placed cabinets: the grid path), as room-coordinate points. */
export function walkRoute(room, cab) {
  if (cab.route) return cab.route;
  const b = room.blockById.get(cab.block);
  const geo = blockGeometry(b, cab.gap);
  const g = geo.gaps[cab.gap];
  const gu = (g.u0 + g.u1) / 2;
  const [v0, v1] = cabinetV(b, cab.pos);
  const mouth = toXY(b, gu, geo.accessV);
  const target = toXY(b, gu, (v0 + v1) / 2);
  const ex = room.layout.exit;
  const corner = b.rowsRun === 'y' ? { x: mouth.x, y: ex.yMm } : { x: ex.xMm, y: mouth.y };
  return [{ x: ex.xMm, y: ex.yMm }, corner, mouth, target];
}

/**
 * Cabinets with their access cost. Numbering follows the file: blocks in order, racks along u,
 * the lower side of a double rack before the upper side, and inside a row from the access end out; placed cabinets
 * follow in file order under their own names.
 * Walking distance of a block cabinet: exit → aisle mouth → along the aisle to the cabinet. Without placed outlines the
 * first leg is rectilinear (|dx| + |dy|); with placed outlines (grid routing) it is the shortest path on the grid.
 */
export function buildRoom(layout, cfg) {
  const a = cfg.access;
  const blockById = new Map();
  const cabinets = [];
  const grid = usesGridRouting(layout) ? gridRouting(layout) : null;
  const unreachable = [];
  let globalIdx = 0;
  for (const b of layout.blocks) {
    blockById.set(b.id, b);
    const seq = blockSequence(b);
    let localIdx = 0;
    b.racks.forEach((r, ri) => {
      for (const side of rackSides(r)) {
        const gap = seq.gapOf(ri, side);
        const geo = blockGeometry(b, gap);
        const g = geo.gaps[gap];
        const gu = (g.u0 + g.u1) / 2;
        const [sideCode, sideWord] = SIDE_WORDS[b.rowsRun][side];
        const rowName = r.type === 'double' ? `${r.name} · ${sideWord} side` : r.name;
        const cabinetDepthMm = cfg.cabinet?.depthMm ?? layout.cabinet.depthMm;
        const depthMm = Math.min(cabinetDepthMm, r.type === 'double' ? r.depthMm / 2 : r.depthMm);
        const mouth = toXY(b, gu, geo.accessV);
        const approach = grid ? grid.mouths.get(`${b.id}:${gap}`) : null;
        for (let pos = 1; pos <= b.cabinetsPerRow; pos++) {
          const [v0, v1] = cabinetV(b, pos);
          const along = Math.abs(geo.accessV - (v0 + v1) / 2);
          const walkMm = grid
            ? (approach ? approach.walkMm + along : Infinity)
            : Math.abs(layout.exit.xMm - mouth.x) + Math.abs(layout.exit.yMm - mouth.y) + along;
          const walkM = walkMm / 1000;
          const moves = b.type === 'mobile' ? Math.abs(b.parkedAisle - gap) : 0;
          const walkSec = (2 * walkM) / a.walkSpeedMps;
          const moveSec = moves * a.carriageMoveSec;
          const pickSec = a.pickSec ?? 0;
          const idx = globalIdx++;
          const prefix = b.naming ? b.naming.prefix : layout.naming.prefix;
          const number = b.naming ? b.naming.start + localIdx : layout.naming.start + idx;
          localIdx++;
          const id = `${prefix}${number}`;
          if (grid && !approach) unreachable.push(id);
          cabinets.push({
            idx,
            id,
            block: b.id,
            blockName: b.name,
            blockType: b.type,
            rack: ri,
            side,
            rowName,
            kind: b.type === 'mobile' && !r.fixed ? 'mobile' : 'fixed',
            depthMm,
            face: sideCode,
            gap,
            pos,
            posLabel: pos === 1 ? 'aisle-mouth end' : pos === b.cabinetsPerRow ? 'far end' : null,
            faceId: `${b.id}:${ri}:${side}`,
            walkM,
            moves,
            walkSec,
            moveSec,
            pickSec,
            accessSec: walkSec + moveSec + pickSec,
            ...(approach ? { route: [...approach.route, mouth, toXY(b, gu, (v0 + v1) / 2)] } : {}),
          });
        }
      }
    });
  }
  if (grid) addPlacedCabinets(layout, cfg, cabinets, globalIdx, grid, unreachable);
  const byCost = [...cabinets].sort((p, q) => p.accessSec - q.accessSec || p.idx - q.idx);
  byCost.forEach((c, i) => (c.accessRank = i + 1));
  return { cabinets, layout, blockById, unreachable, startBlocked: !!grid?.startBlocked };
}

/** Grid routing is used as soon as a layout has placed outlines (or asks for it with routing: "grid"). */
export const usesGridRouting = (layout) => (layout.placed?.length ?? 0) > 0 || layout.routing === 'grid';

const routeCache = new Map();

/** Rectangle of everything a block can occupy (all aisle positions), as an obstacle. */
function blockObstacle(b) {
  const bb = blockBounds(b);
  return { x: bb.x0, y: bb.y0, width: bb.x1 - bb.x0, height: bb.y1 - bb.y0 };
}

/**
 * Shortest walks from the start point (memoized per layout): to every placed cabinet, and to the mouth of every
 * aisle of every block (a point just outside the block's access end, in the middle of the aisle).
 */
function gridRouting(layout) {
  const placed = layout.placed ?? [];
  const clearance = layout.walkClearanceMm ?? DEFAULT_CLEARANCE_MM;
  const key = JSON.stringify([layout.room, layout.exit.xMm, layout.exit.yMm, layout.walls, placed, clearance, layout.blocks]);
  if (routeCache.has(key)) return routeCache.get(key);
  const walls = (layout.walls ?? []).map((w) => ({ x: w.xMm, y: w.yMm, width: w.widthMm, height: w.depthMm }));
  const g = buildMmGrid(layout.room, [...walls, ...placed.map(placedRect), ...layout.blocks.map(blockObstacle)], clearance);
  const start = nearestFreeCell(g, layout.exit.xMm, layout.exit.yMm);
  const field = start >= 0 ? distanceField(g, [start]) : null;
  const begin = { x: layout.exit.xMm, y: layout.exit.yMm };
  const placedById = new Map();
  for (const p of placed) {
    if (p.category !== 'cabinet') continue;
    const acc = field && cabinetAccess(g, field, placedRect(p), p.face, walls);
    placedById.set(p.id, acc ? { side: acc.side, walkMm: acc.d * g.cellMm, route: [begin, ...pathPoints(g, field, acc.cell)] } : null);
  }
  const mouths = new Map();
  for (const b of layout.blocks) {
    for (let gi = 0; gi < Math.max(1, gapCount(b)); gi++) {
      const geo = blockGeometry(b, gi);
      const gp = geo.gaps[gi];
      if (!gp || !field) continue;
      const out = b.accessEnd === 'max' ? 1 : -1;
      const off = clearance + g.cellMm * 0.6;
      const p = toXY(b, (gp.u0 + gp.u1) / 2, geo.accessV + out * off);
      const cell = nearestFreeCell(g, p.x, p.y, 3);
      if (cell < 0 || !Number.isFinite(field.dist[cell])) continue;
      mouths.set(`${b.id}:${gi}`, { walkMm: field.dist[cell] * g.cellMm + off, route: [begin, ...pathPoints(g, field, cell)] });
    }
  }
  const result = { startBlocked: start < 0, placedById, mouths };
  routeCache.set(key, result);
  if (routeCache.size > 24) routeCache.delete(routeCache.keys().next().value);
  return result;
}

/** Placed cabinets as room cabinets; the face is the side they are opened from. */
function addPlacedCabinets(layout, cfg, cabinets, startIdx, grid, unreachable) {
  const placed = (layout.placed ?? []).filter((p) => p.category === 'cabinet');
  const a = cfg.access;
  const cabinetDepthMm = cfg.cabinet?.depthMm ?? layout.cabinet.depthMm;
  const added = [];
  let idx = startIdx;
  for (const p of placed) {
    const r = grid.placedById.get(p.id);
    if (!r) {
      unreachable.push(p.name);
      continue;
    }
    const face = r.side;
    const ns = face === 'N' || face === 'S';
    const frontMm = ns ? p.sizeXMm : p.sizeYMm;
    const deepMm = ns ? p.sizeYMm : p.sizeXMm;
    const frontLine = face === 'N' ? p.yMm : face === 'S' ? p.yMm + p.sizeYMm : face === 'W' ? p.xMm : p.xMm + p.sizeXMm;
    const walkM = r.walkMm / 1000;
    const walkSec = (2 * walkM) / a.walkSpeedMps;
    const pickSec = a.pickSec ?? 0;
    added.push({
      idx: idx++,
      id: p.name,
      placed: true,
      placedId: p.id,
      block: null,
      blockName: 'Placed cabinets',
      blockType: 'static',
      rack: null,
      side: null,
      rowName: p.type || 'Placed cabinet',
      kind: 'fixed',
      depthMm: Math.min(cabinetDepthMm, deepMm),
      face,
      gap: null,
      pos: 1,
      posLabel: null,
      // Cabinets opened from the same side along (about) the same line form one face for family placement.
      faceId: `placed:${face}:${Math.round(frontLine / 250)}`,
      walkM,
      moves: 0,
      walkSec,
      moveSec: 0,
      pickSec,
      accessSec: walkSec + pickSec,
      rect: { x0: p.xMm, y0: p.yMm, x1: p.xMm + p.sizeXMm, y1: p.yMm + p.sizeYMm },
      route: r.route,
      dims: { widthMm: frontMm, depthMm: deepMm, heightMm: p.heightMm },
      type: p.type,
      notes: p.notes,
    });
  }
  const faces = new Map();
  for (const c of added) {
    if (!faces.has(c.faceId)) faces.set(c.faceId, []);
    faces.get(c.faceId).push(c);
  }
  for (const list of faces.values()) list.sort((x, y) => x.walkM - y.walkM || x.idx - y.idx).forEach((c, i) => (c.pos = i + 1));
  cabinets.push(...added);
}