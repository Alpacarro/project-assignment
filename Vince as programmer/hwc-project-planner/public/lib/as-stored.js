import { CLASSES, isLevelDrawer } from './classify.js';
import { NOT_PLACED } from './assign.js';
import { normCabinet, normDrawer } from './scope.js';
import { sourceCabinet, physicalLevel } from './packed-shelves.js';
import { CURRENT_LEVELS, levelAccess, levelHeight, buildLevelGeometry } from './current-kpi.js';
import { landmarks } from './ergonomics.js';

/**
 * "As stored now": every active barcode keeps its Hardware Map location, i.e. the room cabinet named like its recorded
 * cabinet and its recorded drawer code (each code such as 2F or 2B is its own shelf position). Heights come from the
 * shelf levels built from the floor up (buildLevelGeometry: the biggest WS level number lowest, each opening fitting
 * the tallest measured box on it; a code's number is its level). A drawer code
 * without a level number keeps its code and is timed at the level nearest elbow height, as on the Current room KPI
 * page. Barcodes whose cabinet is not in the room overflow. A shared box is one storage unit on its representative
 * barcode's shelf (for box counts, space and times); each barcode still shows its own recorded location.
 * Shaped like an assignment result (cabinets with shelves, loc, capacity, status) for the project views.
 */
export function placeAsStored({ items, room, active, cls, value, cfg, nItems, measured = null, levels = cfg.currentRoom?.levels ?? CURRENT_LEVELS }) {
  const lm = landmarks(cfg.operator);
  // Whole small-hardware trays follow the tray reach class like in the new room (trays may stand above eye level).
  const reachCls = (i) => (measured?.byItem[i]?.package?.assumed === 'small-shelf tray' ? cfg.trays?.reachClass ?? cls[i] : cls[i]);
  const byName = new Map(room.cabinets.map((c) => [normCabinet(c.id), c]));
  const loc = {
    cab: new Int16Array(nItems).fill(NOT_PLACED),
    shelf: new Int8Array(nItems).fill(-1),
    slot: new Int16Array(nItems).fill(0),
    rank: new Int32Array(nItems).fill(0),
  };
  const geometry = new Map();
  // Levels built from the floor up with the tallest measured box of each level, from every barcode in the project.
  const heightOf = (i) => {
    const u = measured?.byItem[i];
    return u?.dims && !u.estimated && u.package?.assumed !== 'small-shelf average size' ? u.dims[2] : null;
  };
  const fitted = buildLevelGeometry(items.map((it, i) => ({ cab: it.cab, dr: it.dr, heightMm: heightOf(i) })), levels);
  const cabinets = room.cabinets.map((cab) => {
    const src = sourceCabinet(cab.id);
    const lv = src && levels.find((l) => l.names === src.names);
    if (lv) geometry.set(cab.idx, { src, lv, pitchMm: (src.heightMm - lv.bottomMm) / lv.levels, fitted: fitted.get(normCabinet(cab.id)) ?? null });
    return { idx: cab.idx, id: cab.id, profileId: 'as-stored', profileCode: src ? `as stored (${src.names})` : 'as stored', shelves: [],
      why: { algo: 'as-stored', source: src?.names ?? null, topMm: fitted.get(normCabinet(cab.id))?.topMm ?? null, cabinetHeightMm: src?.heightMm ?? null } };
  });
  const shelfOf = (shell, code) => {
    const g = geometry.get(shell.idx);
    let s = shell.shelves.find((x) => x.code === code);
    if (s) return s;
    const lvl = isLevelDrawer(code) ? Number(physicalLevel(code)) : null;
    const h = lvl == null ? null : levelHeight(shell.id, code, levels, fitted);
    const pitchMm = h?.pitchMm ?? g.pitchMm;
    s = { code, level: code || '—', physical: lvl, cls: 'M', pitchMm, surfaceMm: h ? Math.round(h.surfaceMm) : null,
      clearMm: Math.round(pitchMm), V: 0, Vr: 0, li: null, stair: false, assist: false, fromStep: false, reasons: [], items: [], barcodes: 0 };
    shell.shelves.push(s);
    return s;
  };
  const housed = Object.fromEntries(CLASSES.map((c) => [c, []]));
  const overflow = Object.fromEntries(CLASSES.map((c) => [c, []]));
  const status = new Array(nItems).fill('excluded');
  const placeAt = (m) => {
    const cab = byName.get(normCabinet(items[m].cab));
    if (!cab || !geometry.has(cab.idx)) return null;
    const shell = cabinets[cab.idx];
    return { shell, shelf: shelfOf(shell, normDrawer(items[m].dr)) };
  };
  const placedBarcodes = [];
  const access = new Map();
  let splitBoxes = 0;
  for (const rep of active) {
    const u = measured?.byItem[rep];
    const members = u ? u.members.filter((m) => measured.eligible(items[m])) : [rep];
    const at = placeAt(rep);
    if (!at) {
      overflow[cls[rep]].push(rep);
      for (const m of members) status[m] = 'overflow';
      continue;
    }
    at.shelf.items.push(rep);
    housed[cls[rep]].push(rep);
    access.set(rep, at.shelf);
    for (const m of members) {
      const own = m === rep ? at : placeAt(m) ?? at;
      if (own.shelf !== at.shelf) splitBoxes++;
      own.shelf.barcodes++;
      placedBarcodes.push({ m, own });
      status[m] = 'housed';
    }
  }
  // Order of shelves in a cabinet: bottom to top by height, then code (2B before 2F); codes without a level last.
  for (const shell of cabinets) {
    shell.shelves.sort((a, b) => (a.surfaceMm ?? Infinity) - (b.surfaceMm ?? Infinity) || String(a.code).localeCompare(String(b.code)));
    for (const s of shell.shelves) {
      const n = { L: 0, M: 0, T: 0 };
      for (const i of s.items) n[reachCls(i)]++;
      if (s.items.length) s.cls = CLASSES.reduce((a, c) => (n[c] > n[a] ? c : a), 'M');
      if (s.surfaceMm == null) {
        // No level number: the level whose hand height is nearest the elbow, so no height time is added.
        const g = geometry.get(shell.idx);
        const candidates = g.fitted ? [...g.fitted.levels.values()].map((x) => ({ surfaceMm: x.surfaceMm, pitchMm: x.openingMm }))
          : Array.from({ length: g.lv.levels }, (_, k) => ({ surfaceMm: g.lv.bottomMm + k * g.pitchMm, pitchMm: g.pitchMm }));
        const best = candidates.map((c) => ({ ...c, V: levelAccess(c, s.cls, cfg, lm).V }))
          .reduce((a, b) => (Math.abs(b.V - lm.elbow) < Math.abs(a.V - lm.elbow) ? b : a));
        s.surfaceMm = Math.round(best.surfaceMm);
        s.pitchMm = best.pitchMm; s.clearMm = Math.round(best.pitchMm);
        s.noLevel = true;
      }
      const acc = levelAccess({ surfaceMm: s.surfaceMm, pitchMm: s.pitchMm }, s.cls, cfg, lm);
      s.V = acc.V; s.Vr = acc.chk?.Vr ?? acc.V; s.li = acc.chk?.li ?? null;
      // Same reach / step / lift-assist rules as the new room, also for space-only projects, so the KPIs compare.
      s.stair = acc.tier === 1; s.assist = acc.tier === 2; s.fromStep = acc.tier === 1; s.reasons = acc.tier === 2 ? (acc.chk?.reasons ?? []) : [];
    }
  }
  let rank = 0;
  for (const { m, own } of placedBarcodes.sort((a, b) => value[b.m] - value[a.m] || a.m - b.m)) {
    loc.cab[m] = own.shell.idx;
    loc.shelf[m] = own.shell.shelves.indexOf(own.shelf);
    loc.slot[m] = own.shelf.items.indexOf(measured?.byItem[m]?.rep ?? m) + 1 || 1;
    loc.rank[m] = ++rank;
  }
  const count = (fn) => Object.fromEntries(CLASSES.map((c) => [c, fn(c)]));
  const shelvesOf = (c) => cabinets.flatMap((x) => x.shelves).filter((s) => s.cls === c && s.items.length);
  const capacity = {
    mix: [], asStored: true,
    shelves: count((c) => shelvesOf(c).length),
    floorShelves: count((c) => shelvesOf(c).filter((s) => !s.stair && !s.assist).length),
    stairShelves: count((c) => shelvesOf(c).filter((s) => s.stair).length),
    slots: count((c) => housed[c].length), floorSlots: count((c) => housed[c].length), stairSlots: count(() => 0),
    housed, stairHoused: count(() => []), assistHoused: count(() => []), overflow,
    valueHoused: CLASSES.reduce((n, c) => n + housed[c].reduce((a, i) => a + value[i], 0), 0),
    valueTotal: CLASSES.reduce((n, c) => n + [...housed[c], ...overflow[c]].reduce((a, i) => a + value[i], 0), 0),
  };
  // Each box is timed with its own size class on its shelf (hand height, step, lift assist), as on the Current room KPI page.
  for (const [rep, shelf] of access) access.set(rep, levelAccess({ surfaceMm: shelf.surfaceMm, pitchMm: shelf.pitchMm }, reachCls(rep), cfg, lm));
  return { cabinets, loc, capacity, status, asStored: true, splitBoxes, access,
    noLevel: cabinets.reduce((n, c) => n + c.shelves.filter((s) => s.noLevel).reduce((a, s) => a + s.barcodes, 0), 0),
    space: asStoredSpace({ room, cabinets, geometry, housed, overflow, measured }) };
}

/**
 * Retrieval metrics of the as-stored result with per-box access (own size class) instead of the shelf class:
 * t = cabinet access (walk, carriage moves, pick) + vertical s/cm × |hand height − elbow| + step or lift-assist time.
 * Family metrics come from the standard evaluation.
 */
export function asStoredMetrics({ result, room, f, housedAll, base, cfg }) {
  const elbow = landmarks(cfg.operator).elbow, vertical = cfg.access.verticalSecPerCm ?? 0;
  const penalty = [0, cfg.stair?.enabled ? cfg.stair.penaltySec : 0, cfg.fitAll?.assistSec ?? 0];
  const secOf = (it) => {
    const a = result.access.get(it) ?? { V: elbow, tier: 0 };
    return room.cabinets[result.loc.cab[it]].accessSec + vertical * Math.abs(a.V - elbow) + penalty[a.tier];
  };
  let fSum = 0, fSec = 0, stair = [0, 0], assist = [0, 0];
  for (const it of housedAll) {
    const tier = result.access.get(it)?.tier ?? 0;
    fSum += f[it]; fSec += f[it] * secOf(it);
    if (tier === 1) { stair[0]++; stair[1] += f[it]; }
    if (tier === 2) { assist[0]++; assist[1] += f[it]; }
  }
  return { ...base, secOf, weightedSec: fSum ? fSec / fSum : 0, operatorHoursPerYear: fSec / 3600,
    stairItems: stair[0], stairRetrievalsPerYear: stair[1], stairShareOfRetrievals: fSum ? stair[1] / fSum : 0,
    assistItems: assist[0], assistRetrievalsPerYear: assist[1], assistShareOfRetrievals: fSum ? assist[1] / fSum : 0 };
}

/**
 * Space KPIs like the new room. Available: each cabinet's width × depth × height above its lowest shelf (supplied
 * existing-cabinet dimensions). Used: width × depth × opening of every level holding hardware (front and back
 * codes of one level count once). Boxes: measured case volume (matched case sizes and entered trays, not estimates
 * or the assumed average small size), each box once.
 */
function asStoredSpace({ room, cabinets, geometry, housed, overflow, measured }) {
  const boxMm3 = (i) => {
    const u = measured?.byItem[i];
    if (!u?.dims || u.estimated || u.package?.assumed === 'small-shelf average size') return 0;
    return u.dims[0] * u.dims[1] * u.dims[2];
  };
  let availableMm3 = 0, usedMm3 = 0, filledMm3 = 0, cabinetsUsed = 0, shelves = 0;
  for (const cab of room.cabinets) {
    const g = geometry.get(cab.idx), shell = cabinets[cab.idx];
    if (!g) continue;
    const area = g.src.widthMm * g.src.depthMm;
    availableMm3 += area * (g.src.heightMm - g.lv.bottomMm);
    const used = shell.shelves.filter((s) => s.items.length || s.barcodes);
    if (used.length) cabinetsUsed++;
    const levels = new Map(used.map((s) => [s.surfaceMm, s.pitchMm]));
    shelves += levels.size;
    for (const pitch of levels.values()) usedMm3 += area * pitch;
    for (const s of used) {
      s.usedMm3 = area * s.pitchMm;
      s.filledMm3 = s.items.reduce((n, i) => n + boxMm3(i), 0);
      filledMm3 += s.filledMm3;
    }
  }
  const all = CLASSES.flatMap((c) => [...housed[c], ...overflow[c]]);
  return {
    availableMm3, usedMm3, filledMm3, wastedMm3: usedMm3 - filledMm3, freeMm3: availableMm3 - usedMm3,
    requiredAllMm3: all.reduce((n, i) => n + boxMm3(i), 0),
    usedVsAvailable: availableMm3 ? usedMm3 / availableMm3 : 0,
    filledVsUsed: usedMm3 ? filledMm3 / usedMm3 : 0,
    wastedVsFilled: filledMm3 ? (usedMm3 - filledMm3) / filledMm3 : 0,
    cabinetsUsed, shelves, measuredUnits: all.filter((i) => boxMm3(i) > 0).length, units: all.length,
  };
}
