import { buildMeasuredModel } from './measured-plan.js';
import { caseDimensions } from './cases.js';
import { trayRole } from './packed-shelves.js';
import { CLASSES } from './classify.js';
import { evaluate, NOT_PLACED } from './assign.js';

const key = (v) => String(v ?? '').trim().toUpperCase();
const opening = (h) => Math.ceil((h + 20) / 10) * 10;
const base = (d) => d.slice(0, 2).sort((a, b) => a - b);
const emptyClasses = () => Object.fromEntries(CLASSES.map((c) => [c, []]));

export function buildRowTrialModel(items, cfg, data) {
  if (!data) throw new Error('Front-row trial requires case data.');
  const cases = new Map(data.cases.map((c) => [c.id, c]));
  const mike = data.cases.find((c) => key(c.name) === 'MIKE');
  const trays = new Map(), packages = [];
  for (const p of data.packages) {
    if (!p.tray?.code) { packages.push(p); continue; }
    const id = key(p.tray.code);
    if (!trays.has(id)) {
      const dims = caseDimensions(mike);
      if (!dims) throw new Error('Front-row trial needs valid Mike catalog dimensions for assumed outer trays.');
      trays.set(id, { id: `row-tray:${id}`, packageCode: p.tray.code, caseId: mike.id,
        lengthMm: dims[0], widthMm: dims[1], heightMm: dims[2], members: [],
        tray: p.tray, trialContents: [], trialAssumedTray: true });
    }
    const outer = trays.get(id);
    outer.members.push(...p.members);
    outer.trialContents.push(p);
    if (key(outer.tray.cabinet) !== key(p.tray.cabinet) || key(outer.tray.drawer) !== key(p.tray.drawer)) {
      outer.trialConflict = 'The same tray ID has conflicting source locations.';
    }
  }
  packages.push(...trays.values());
  const M = buildMeasuredModel(items, cfg, { ...data, packages });
  for (const u of M.units) {
    const p = u.package;
    const drawers = p ? p.members.map((m) => p.tray?.drawer ?? m.drawer) : u.members.map((i) => items[i].dr);
    u.twoRows = drawers.length > 0 && drawers.every((d) => /^\d{1,2}[FB]$/.test(key(d)));
    u.rowSource = u.twoRows ? 'F/B source level: up to two rows' : 'single front-access row';
    u.trialAssumedTray = !!p?.trialAssumedTray;
    u.trialContents = p?.trialContents ?? [];
    u.nestingConflict = false;
    if (u.trialAssumedTray) {
      u.estimated = true;
      u.source = 'estimated: assumed Mike outer tray; recorded tray ID grouped once';
      for (const inner of u.trialContents) {
        const raw = [inner.lengthMm, inner.widthMm, inner.heightMm];
        const hasRaw = raw.some((n) => n != null);
        const dims = hasRaw ? raw.every((n) => typeof n === 'number' && Number.isFinite(n) && n > 0) ? raw : null
          : caseDimensions(cases.get(inner.caseId));
        if (hasRaw && !dims) u.blocked ??= 'Tray content has invalid/partial recorded dimensions; verify before planning.';
        if (dims) {
          const [w, d] = base(dims), [tw, td] = base(u.dims);
          u.nestingConflict ||= w > tw || d > td || dims[2] > u.dims[2];
        }
      }
      if (p.trialConflict) u.blocked ??= p.trialConflict;
    } else if (trayRole(cases.get(p?.caseId)) === 'small tray content') {
      u.blocked ??= 'Small case needs an outer-tray link; do not allocate it as a standalone shelf box.';
    }
    const [w, d] = base(u.dims);
    if (w > cfg.cabinet.widthMm || d > cfg.cabinet.depthMm) {
      u.blocked ??= 'Shortest-edge-out orientation does not fit the cabinet width/depth.';
    }
    if (cfg.cabinet.plinthMm + opening(u.dims[2]) > cfg.cabinet.heightMm) {
      u.blocked ??= 'Box height plus the trial 20 mm opening allowance exceeds the cabinet.';
    }
  }
  return M;
}

function packRows({ cfg, room, measured, active, f, fam, plat, algo, nItems }) {
  const loc = {
    cab: new Int16Array(nItems).fill(NOT_PLACED), shelf: new Int16Array(nItems).fill(-1),
    slot: new Int16Array(nItems), rank: new Int32Array(nItems),
  };
  const position = new Array(nItems).fill(null);
  const status = new Array(nItems).fill('excluded');
  const capacity = { housed: emptyClasses(), overflow: emptyClasses(), shelves: {}, slots: {},
    floorSlots: {}, stairSlots: { L: 0, M: 0, T: 0 }, mix: [], dynamic: true };
  const cabinets = room.cabinets.map((c) => ({ idx: c.idx, id: c.id, profileId: '', profileCode: '',
    shelves: [], usedMm: cfg.cabinet.plinthMm, why: { algo: 'row-trial', mode: algo } }));
  const orderedCabs = room.cabinets.slice().sort((a, b) => a.accessSec - b.accessSec || a.idx - b.idx);
  const familyStats = new Map();
  for (const i of active) {
    if (!familyStats.has(fam[i])) familyStats.set(fam[i], { key: fam[i], platform: plat[i], n: 0, heat: 0 });
    const g = familyStats.get(fam[i]);
    g.n++; g.heat += f[i];
  }
  const families = [...familyStats.values()].sort((a, b) => b.heat - a.heat || a.key.localeCompare(b.key));
  families.forEach((g, i) => { g.rank = i + 1; });
  const familyRank = new Map(families.map((g) => [g.key, g.rank]));
  const queue = active.slice().sort((a, b) => (algo === 'family' ? familyRank.get(fam[a]) - familyRank.get(fam[b]) : 0) ||
    f[b] - f[a] || a - b);
  for (const [rank, i] of queue.entries()) {
    const u = measured.byItem[i], [w, d] = base(u.dims);
    status[i] = 'overflow';
    if (u.blocked) { capacity.overflow[u.cls].push(i); continue; }
    let placed = false;
    for (const c of orderedCabs) {
      const cab = cabinets[c.idx];
      let best = null;
      for (const [sidx, s] of cab.shelves.entries()) {
        // A two-row shelf is reserved exclusively for units with explicit F/B eligibility.
        if (s.twoRows !== u.twoRows) continue;
        const manualLimit = Math.min(cfg.classes[u.cls].capacity ?? Infinity,
          ...s.items.map((j) => cfg.classes[measured.byItem[j].cls].capacity ?? Infinity));
        if (s.items.length >= manualLimit) continue;
        for (let r = 0; r < (s.twoRows ? 2 : 1); r++) {
          if (s.rows[r].widthMm + w > cfg.cabinet.widthMm + 1e-8) continue;
          const depth = Math.max(s.rows[r].depthMm, d) + (s.twoRows ? s.rows[1 - r].depthMm : 0);
          if (depth > cfg.cabinet.depthMm + 1e-8) continue;
          const nextOpen = Math.max(s.clearMm, opening(u.dims[2]));
          const growth = nextOpen - s.clearMm;
          if (cab.usedMm + growth > cfg.cabinet.heightMm + 1e-8) continue;
          const waste = cfg.cabinet.widthMm - s.rows[r].widthMm - w;
          if (!best || growth < best.growth || (growth === best.growth && waste < best.waste)) {
            best = { s, sidx, row: r, growth, nextOpen, waste };
          }
        }
      }
      if (!best) {
        const clearMm = opening(u.dims[2]);
        const extra = clearMm + (cab.shelves.length ? cfg.cabinet.shelfMm : 0);
        if (cab.usedMm + extra > cfg.cabinet.heightMm + 1e-8) continue;
        const s = { cls: u.cls, clearMm, rows: [{ widthMm: 0, depthMm: 0 }, { widthMm: 0, depthMm: 0 }],
          twoRows: u.twoRows, items: [], li: null, rwl: null, stair: false, assist: false, V: 0, reasons: [] };
        cab.shelves.push(s);
        cab.usedMm += extra;
        best = { s, sidx: cab.shelves.length - 1, row: 0, growth: 0, nextOpen: clearMm };
      }
      const { s, row } = best;
      position[i] = { row: row + 1, xMm: s.rows[row].widthMm, widthMm: w, depthMm: d };
      s.rows[row].widthMm += w;
      s.rows[row].depthMm = Math.max(s.rows[row].depthMm, d);
      s.clearMm = best.nextOpen;
      cab.usedMm += best.growth;
      s.items.push(i);
      loc.cab[i] = cab.idx; loc.shelf[i] = best.sidx; loc.slot[i] = s.items.length; loc.rank[i] = rank + 1;
      status[i] = 'housed';
      capacity.housed[u.cls].push(i);
      placed = true;
      break;
    }
    if (!placed) capacity.overflow[u.cls].push(i);
  }
  for (const cab of cabinets) {
    let z = cfg.cabinet.plinthMm;
    for (const [index, s] of cab.shelves.entries()) {
      s.level = index + 1; s.surfaceMm = z; s.V = z / 10;
      s.capacity = s.items.length;
      s.mixedClasses = [...new Set(s.items.map((i) => measured.byItem[i].cls))];
      z += s.clearMm + cfg.cabinet.shelfMm;
    }
    const profile = { id: `R-${algo}-${cab.idx}`, code: `${cab.shelves.length} shelves · ${cab.shelves.filter((s) => s.twoRows).length} F/B`,
      shelves: cab.shelves, counts: Object.fromEntries(CLASSES.map((c) => [c, cab.shelves.filter((s) => s.cls === c).length])) };
    cab.profileId = profile.id; cab.profileCode = profile.code;
    capacity.mix.push({ profile, count: 1 });
  }
  for (const c of CLASSES) {
    capacity.shelves[c] = cabinets.reduce((n, cab) => n + cab.shelves.filter((s) => s.mixedClasses.includes(c)).length, 0);
    capacity.slots[c] = capacity.housed[c].length;
    capacity.floorSlots[c] = capacity.slots[c];
  }
  for (const u of measured.units) for (const i of u.members) {
    if (!measured.eligible(measured.items[i])) continue;
    for (const field of Object.keys(loc)) loc[field][i] = loc[field][u.rep];
    position[i] = position[u.rep]; status[i] = status[u.rep];
  }
  const result = { cabinets, loc, position, status, capacity, families, path: orderedCabs.map((c) => c.idx) };
  result.metrics = evaluate({ result, room, f, fam, housedAll: Object.values(capacity.housed).flat(),
    goldenCm: 0, verticalSecPerCm: 0 });
  return result;
}

export function runRowTrial(context) {
  const { cfg, items, measured, active, f, fam, plat, room } = context;
  measured.items = items;
  const results = Object.fromEntries(['frequency', 'family'].map((algo) => [algo,
    packRows({ cfg, room, measured, active, f, fam, plat, algo, nItems: items.length })]));
  const capacity = results.frequency.capacity;
  const demand = Object.fromEntries(CLASSES.map((c) => [c, active.filter((i) => measured.byItem[i].cls === c)]));
  return { ...context, results, demand, capacity, status: results.frequency.status, goldenCm: 0,
    cutoff: { L: null, M: null, T: null }, rowTrial: true,
    ergo: { profiles: capacity.mix.map((m) => m.profile), stacksEnumerated: 0, countVectors: 0 },
  };
}
