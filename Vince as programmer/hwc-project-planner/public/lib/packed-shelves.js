import { caseDimensions } from './cases.js';
import { isLevelDrawer } from './classify.js';
import { normCabinet, normDrawer } from './scope.js';

const key = (v) => String(v ?? '').trim().toUpperCase();
const area = (d) => d[0] * d[1];
const fits = (d, s) => d[2] <= s.heightMm &&
  Math.min(d[0], d[1]) <= s.widthMm && Math.max(d[0], d[1]) <= s.depthMm;
const grid = (d, s, rows = 1) => Math.floor(s.widthMm / Math.min(d[0], d[1])) *
  Math.min(rows, Math.floor(s.depthMm / Math.max(d[0], d[1])));
export const physicalLevel = (d) => normDrawer(d).replace(/^(\d{1,2})[FB]$/, '$1');
const contexts = (members, tester) => [...new Set(members.filter((it) => key(it.type) && (!tester || key(it.system))).map((it) =>
  JSON.stringify(tester ? [key(it.type), key(it.system)] : [key(it.type)])))];

export const trayRole = (c) => ['MIKE', 'SLIMJIM', 'CARGO'].includes(key(c?.name)) ? 'outer tray'
  : ['D-TINY', 'MICRO-D', 'DDX'].includes(key(c?.name)) ? 'small tray content' : 'standalone / unspecified';

export const SOURCE_CABINETS = [
  { names: 'KGU', widthMm: 380, depthMm: 460, heightMm: 1330, height: '1330 mm' },
  { names: 'J, K, L, O', widthMm: 1150, depthMm: 700, heightMm: 2080, height: '2080 mm' },
  { names: 'WS49–64, WS69–74', widthMm: 1640, depthMm: 500, heightMm: 1500, height: '1500 mm' },
  { names: 'WS65–68', widthMm: 1210, depthMm: 750, heightMm: 2400, height: '2400 mm' },
  { names: 'WS1–48', widthMm: 1100, depthMm: 700, heightMm: 2400, height: '2400 mm' },
];

export function sourceCabinet(cabinet) {
  const c = normCabinet(cabinet);
  if (c === 'KGU') return SOURCE_CABINETS[0];
  if (['J', 'K', 'L', 'O'].includes(c)) return SOURCE_CABINETS[1];
  const match = /^WS0*(\d+)$/.exec(c);
  const n = match ? Number(match[1]) : 0;
  if ((n >= 49 && n <= 64) || (n >= 69 && n <= 74)) return SOURCE_CABINETS[2];
  if (n >= 65 && n <= 68) return SOURCE_CABINETS[3];
  return n >= 1 && n <= 48 ? SOURCE_CABINETS[4] : null;
}

/** Complete-link footprint bands: both sorted base edges stay within 25% of every member. */
export function footprintGroups(cases) {
  const groups = [];
  for (const c of [...cases].sort((a, b) => area(a.dims) - area(b.dims) || String(a.id).localeCompare(String(b.id)))) {
    const base = c.dims.slice(0, 2).sort((a, b) => a - b);
    let g = groups.find((g) => g.cases.every((other) => {
      const b = other.dims.slice(0, 2).sort((a, b) => a - b);
      return base.every((v, i) => Math.max(v, b[i]) / Math.min(v, b[i]) <= 1.25);
    }));
    if (!g) { g = { id: `F${groups.length + 1}`, cases: [] }; groups.push(g); }
    g.cases.push(c);
  }
  return groups;
}

/** Analysis only. Never supplies class, dimensions or capacity to the placement engine. */
export function analyzePackedShelves(allItems, projectItems, data) {
  if (!data) throw new Error('Packed-shelf analysis requires a case snapshot.');
  const scoped = new Set(projectItems.map((it) => key(it.b)));
  const byBarcode = new Map();
  for (const p of data.packages) for (const m of p.members) byBarcode.set(key(m.barcode), p);
  const catalog = data.cases.flatMap((c) => {
    const dims = caseDimensions(c);
    return dims ? [{ ...c, dims }] : [];
  });
  const byCase = new Map(catalog.map((c) => [c.id, c]));
  const assumedTray = catalog.find((c) => key(c.name) === 'MIKE') ?? null;
  const units = new Map();
  for (const it of allItems) {
    const p = byBarcode.get(key(it.b));
    const id = p ? `package:${p.id}` : `hardware:${key(it.b)}`;
    if (!units.has(id)) units.set(id, { id, package: p, members: [], inProject: false });
    const u = units.get(id);
    u.members.push(it);
    u.inProject ||= scoped.has(key(it.b));
  }
  const shelfUnits = new Map();
  for (const u of units.values()) {
    const raw = u.package ? [u.package.lengthMm, u.package.widthMm, u.package.heightMm] : [];
    u.invalid = raw.some((v) => v != null) && !raw.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0);
    u.dims = raw.some((v) => v != null) ? (u.invalid ? null : raw) : byCase.get(u.package?.caseId)?.dims ?? null;
    u.role = trayRole(byCase.get(u.package?.caseId));
    const tray = u.package?.tray;
    if (tray?.code) {
      const id = `tray:${key(tray.code)}`;
      if (!shelfUnits.has(id)) shelfUnits.set(id, { id, members: [], inProject: false, contents: [],
        tray, role: 'outer tray', dims: assumedTray?.dims ?? null, assumed: true,
        package: { caseId: assumedTray?.id, members: [], tray } });
      const outer = shelfUnits.get(id);
      outer.members.push(...u.members);
      outer.inProject ||= u.inProject;
      outer.contents.push(u);
      outer.package.members.push(...u.package.members);
      outer.locationConflict ||= normCabinet(outer.tray.cabinet) !== normCabinet(tray.cabinet) ||
        normDrawer(outer.tray.drawer) !== normDrawer(tray.drawer);
    } else {
      u.trayNeeded = u.role === 'small tray content';
      shelfUnits.set(u.id, u);
    }
  }
  for (const u of shelfUnits.values()) if (u.contents) {
    u.nestingConflict = !!u.dims && u.contents.some((inner) => inner.dims &&
      (inner.dims[2] > u.dims[2] || !fits(inner.dims, { widthMm: u.dims[0], depthMm: u.dims[1], heightMm: u.dims[2] })));
  }
  const shelves = new Map();
  const omitted = { ambiguous: 0, nonShelf: 0, unmapped: 0 };
  for (const u of shelfUnits.values()) {
    const locations = new Map((u.package?.members ?? u.members.map((it) => ({ cabinet: it.cab, drawer: it.dr })))
      .map((m) => {
        const cab = normCabinet(u.package?.tray?.cabinet ?? m.cabinet);
        const level = physicalLevel(u.package?.tray?.drawer ?? m.drawer);
        return [JSON.stringify([cab, level]), { cab, level }];
      }));
    if (u.locationConflict || locations.size !== 1) { if (u.inProject) omitted.ambiguous++; continue; }
    const loc = [...locations.values()][0];
    if (!loc.cab || !isLevelDrawer(loc.level)) { if (u.inProject) omitted.nonShelf++; continue; }
    const source = sourceCabinet(loc.cab);
    if (!source) { if (u.inProject) omitted.unmapped++; continue; }
    u.shelfKey = JSON.stringify([loc.cab, loc.level]);
    if (!shelves.has(u.shelfKey)) shelves.set(u.shelfKey, { key: u.shelfKey, cabinet: loc.cab, level: loc.level,
      source, units: [], inProject: false, twoRows: false });
    const s = shelves.get(u.shelfKey);
    s.units.push(u);
    const sourceDrawers = u.package ? u.package.members.map((m) => u.package.tray?.drawer ?? m.drawer)
      : u.members.map((it) => it.dr);
    u.twoRows = sourceDrawers.length > 0 && sourceDrawers.every((d) => /^\d{1,2}[FB]$/.test(normDrawer(d)));
    s.twoRows ||= u.twoRows;
    s.inProject ||= u.inProject;
  }
  const located = [...shelves.values()].flatMap((s) => s.units).flatMap((u) => u.contents ?? [u]).filter((u) => u.dims);
  for (const s of shelves.values()) for (const u of s.units) for (const inner of u.contents ?? []) inner.shelfKey = s.key;
  const supportIndex = [new Map(), new Map()];
  for (const u of located) {
    if (u.package?.caseId == null) continue;
    for (const [i, tester] of [false, true].entries()) for (const context of contexts(u.members, tester)) {
      const id = JSON.stringify([context, u.package.caseId]);
      if (!supportIndex[i].has(id)) supportIndex[i].set(id, new Map());
      supportIndex[i].get(id).set(u.id, u.shelfKey);
    }
  }
  const support = (c, members, shelfKey) => {
    const counts = [false, true].map((tester, i) => {
      const units = new Set();
      for (const context of contexts(members, tester)) {
        const matches = supportIndex[i].get(JSON.stringify([context, c.id]));
        if (matches) for (const [id, location] of matches) if (location !== shelfKey) units.add(id);
      }
      return units.size;
    });
    return { tester: counts[1], type: counts[0] };
  };
  const rows = [...shelves.values()].filter((s) => s.inProject);
  for (const s of rows) {
    s.measured = s.units.filter((u) => u.dims && !u.assumed && !u.trayNeeded);
    s.assumedTrays = s.units.filter((u) => u.assumed && u.dims);
    s.unresolvedSmall = s.units.filter((u) => u.trayNeeded);
    s.unknown = s.units.filter((u) => !u.dims && !u.trayNeeded);
    s.areaMm2 = s.source.widthMm * s.source.depthMm;
    s.measuredAreaMm2 = s.measured.reduce((sum, u) => sum + area(u.dims), 0);
    s.assumedAreaMm2 = s.assumedTrays.reduce((sum, u) => sum + area(u.dims), 0);
    s.residualMm2 = s.areaMm2 - s.measuredAreaMm2 - s.assumedAreaMm2;
    s.conflict = s.residualMm2 < 0 || [...s.measured, ...s.assumedTrays].some((u) => !fits(u.dims, s.source));
    const rowWidths = [0, 0], rowDepths = [0, 0];
    for (const u of [...s.measured, ...s.assumedTrays]) {
      const drawer = normDrawer(u.package?.tray?.drawer ?? u.package?.members[0]?.drawer ?? u.members[0]?.dr);
      const r = /B$/.test(drawer) && u.twoRows ? 1 : 0;
      rowWidths[r] += Math.min(...u.dims.slice(0, 2));
      rowDepths[r] = Math.max(rowDepths[r], Math.max(...u.dims.slice(0, 2)));
    }
    s.conflict ||= rowWidths.some((w) => w > s.source.widthMm) || rowDepths.reduce((a, b) => a + b, 0) > s.source.depthMm;
    s.targetMm2 = !s.conflict && !s.unresolvedSmall.length && s.unknown.length && s.residualMm2 > 0 ? s.residualMm2 / s.unknown.length : null;
    s.contexts = [];
    const grouped = new Map();
    for (const u of s.unknown) {
      const id = `${u.twoRows}:${contexts(u.members, true).sort().join(';')}`;
      if (!grouped.has(id)) grouped.set(id, { id, units: [], members: [], twoRows: u.twoRows });
      const g = grouped.get(id);
      g.units.push(u);
      g.members.push(...u.members);
    }
    for (const g of grouped.values()) {
      g.candidates = s.targetMm2 == null ? [] : catalog.filter((c) => trayRole(c) !== 'small tray content' && fits(c.dims, s.source)).map((c) => ({
        ...c, ...support(c, g.members, s.key), factor: Math.max(area(c.dims) / s.targetMm2, s.targetMm2 / area(c.dims)),
        grid: grid(c.dims, s.source, g.twoRows ? 2 : 1),
      })).sort((a, b) => a.factor - b.factor || b.tester - a.tester || b.type - a.type || String(a.id).localeCompare(String(b.id)));
      const tier = (c) => c.tester ? 0 : c.type ? 1 : 2;
      g.compatible = g.candidates.filter((c) => c.factor <= 1.35)
        .sort((a, b) => tier(a) - tier(b) || a.factor - b.factor || String(a.id).localeCompare(String(b.id)));
      s.contexts.push(g);
    }
    s.caseCounts = catalog.flatMap((c) => {
      const count = s.measured.filter((u) => u.package?.caseId === c.id).length;
      return count ? [{ ...c, count }] : [];
    });
  }
  rows.sort((a, b) => a.cabinet.localeCompare(b.cabinet, undefined, { numeric: true }) ||
    a.level.localeCompare(b.level, undefined, { numeric: true }));
  return { shelves: rows, catalog, groups: footprintGroups(catalog), omitted, assumedTray,
    missingCaseDimensions: data.cases.length - catalog.length };
}
