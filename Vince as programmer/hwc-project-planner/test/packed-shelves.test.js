import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePackedShelves, footprintGroups, sourceCabinet } from '../public/lib/packed-shelves.js';

const item = (b, cab = 'WS65', dr = '1', type = 'BOARD', system = 'TESTER') => ({ b, cab, dr, type, system, status: 'ACTIVE' });
const catalog = [
  { id: 1, boxCode: '01', name: 'Small', dimA: 100, dimB: 200, dimC: 20 },
  { id: 2, boxCode: '02', name: 'Medium', dimA: 300, dimB: 400, dimC: 50 },
  { id: 3, boxCode: '03', name: 'Large', dimA: 600, dimB: 700, dimC: 100 },
];
const snapshot = (packages = [], cases = catalog) => ({ packages, cases });
const pack = (id, caseId, members, extra = {}) => ({ id, caseId,
  members: members.map((it) => ({ barcode: it.b, cabinet: it.cab, drawer: it.dr })), ...extra });

test('source geometry uses the supplied dimensions per cabinet group, not new-room dimensions', () => {
  for (const n of [65, 68]) assert.deepEqual([sourceCabinet(`WS${n}`).widthMm, sourceCabinet(`WS${n}`).depthMm], [1210, 750]);
  for (const n of [1, 48]) assert.deepEqual([sourceCabinet(`WS${n}`).widthMm, sourceCabinet(`WS${n}`).depthMm], [1100, 700]);
  for (const n of [49, 64, 69, 74]) assert.equal(sourceCabinet(`WS${n}`).widthMm, 1640);
  assert.equal(sourceCabinet(' ws049 ').depthMm, 500);
  for (const c of ['J', 'K', 'L', 'O']) assert.deepEqual([sourceCabinet(c).widthMm, sourceCabinet(c).heightMm], [1150, 2080]);
  assert.equal(sourceCabinet('KGU').depthMm, 460);
  assert.equal(sourceCabinet('WS75'), null);
  assert.equal(sourceCabinet('KGU1'), null);
  assert.equal(sourceCabinet(''), null);
});

test('count full inventory before project filtering, count known shared boxes once, retain excluded statuses', () => {
  const items = [item('A'), item('B'), item('C'), { ...item('D'), status: 'SCRAP' }];
  const data = snapshot([pack(1, 2, items.slice(0, 2))]);
  const A = analyzePackedShelves(items, items.slice(0, 1), data);
  const s = A.shelves[0];
  assert.equal(s.units.length, 3);
  assert.equal(s.units.filter((u) => u.inProject).length, 1);
  assert.equal(s.measured.length, 1);
  assert.equal(s.unknown.length, 2);
  assert.equal(s.areaMm2, 907500);
  assert.equal(s.measuredAreaMm2, 120000);
  assert.equal(s.targetMm2, (907500 - 120000) / 2);
  assert.equal(s.contexts[0].candidates[0].id, 3);
  assert.deepEqual(s.contexts[0].candidates[0].dims, [600, 700, 100]);
});

test('tray location overrides conflicting members; ambiguous, non-shelf and unmapped locations are counted explicitly', () => {
  const items = [item('A'), item('B', 'WS1', '2'), item('C'), item('D', 'WS1', '2'),
    item('E', 'WS65', 'O'), item('F', 'WS80')];
  const data = snapshot([pack(1, 1, items.slice(0, 2), { tray: { cabinet: 'WS49', drawer: '2F' } }),
    pack(2, 1, items.slice(2, 4))]);
  const A = analyzePackedShelves(items, items, data);
  assert.equal(A.shelves.length, 1);
  assert.equal(A.shelves[0].cabinet, 'WS49');
  assert.equal(A.shelves[0].level, '2');
  assert.equal(A.shelves[0].areaMm2, 820000);
  assert.deepEqual(A.omitted, { ambiguous: 1, nonShelf: 1, unmapped: 1 });
});

test('front/back suffixed levels share one physical shelf footprint', () => {
  const items = [item('A', 'WS65', '2F'), item('B', 'WS65', '2B')];
  const A = analyzePackedShelves(items, items, snapshot());
  assert.equal(A.shelves.length, 1);
  assert.equal(A.shelves[0].level, '2');
  assert.equal(A.shelves[0].areaMm2, 907500);
  assert.equal(A.shelves[0].targetMm2, 907500 / 2);
  assert.ok(A.shelves[0].twoRows);
});

test('measured package dimensions override case dimensions; invalid partial data stays unknown and flagged', () => {
  const items = [item('A'), item('B'), item('C')];
  const data = snapshot([
    pack(1, 3, [items[0]], { lengthMm: 10, widthMm: 20, heightMm: 30 }),
    pack(2, 3, [items[1]], { lengthMm: 10 }),
    pack(3, 3, [items[2]], { lengthMm: 0, widthMm: 20, heightMm: 30 }),
  ]);
  const s = analyzePackedShelves(items, items, data).shelves[0];
  assert.equal(s.measuredAreaMm2, 200);
  assert.equal(s.unknown.length, 2);
  assert.ok(s.unknown.every((u) => u.invalid));
  assert.equal(s.targetMm2, (907500 - 200) / 2);
});

test('contradictory area or oversized base suppresses footprint inference, even if total area would fit', () => {
  const items = [item('A'), item('B'), item('C')];
  const oversized = snapshot([pack(1, 1, [items[0]], { lengthMm: 1300, widthMm: 10, heightMm: 20 })]);
  let s = analyzePackedShelves(items, items, oversized).shelves[0];
  assert.ok(s.conflict);
  assert.equal(s.targetMm2, null);
  assert.equal(s.contexts[0].candidates.length, 0);
  const tooMuchArea = snapshot(items.slice(0, 2).map((it, i) =>
    pack(i, 1, [it], { lengthMm: 1200, widthMm: 700, heightMm: 20 })));
  s = analyzePackedShelves(items, items, tooMuchArea).shelves[0];
  assert.ok(s.residualMm2 < 0);
  assert.ok(s.conflict);
  assert.equal(s.targetMm2, null);
});

test('fully measured shelves expose area occupancy without inferring unknown boxes', () => {
  const items = [item('A'), item('B')];
  const s = analyzePackedShelves(items, items, snapshot(items.map((it, i) => pack(i, 1, [it])))).shelves[0];
  assert.equal(s.targetMm2, null);
  assert.equal(s.contexts.length, 0);
  assert.equal(s.measuredAreaMm2 / s.areaMm2, 40000 / 907500);
});

test('actual cases retain heights, tied footprint alternatives, outside-window distances and independent context support', () => {
  const cases = [
    { ...catalog[0], id: 1, dimA: 100, dimB: 200, dimC: 20 },
    { ...catalog[0], id: 2, dimA: 200, dimB: 100, dimC: 200 },
    { ...catalog[0], id: 3, dimA: 1, dimB: 10000, dimC: 20 },
  ];
  const items = [item('A'), item('B'), item('C', 'WS66'), item('D', 'WS66'), item('E', 'WS66'),
    item('F', 'WS67', '1', 'OTHER', 'OTHER')];
  const data = snapshot([pack(1, 1, [items[1]]), pack(2, 2, items.slice(2, 4)),
    pack(3, 2, [items[4]]), pack(4, 2, [items[5]])], cases);
  const s = analyzePackedShelves(items, [items[0]], data).shelves[0];
  const candidates = s.contexts[0].candidates;
  assert.equal(candidates.length, 2);
  assert.equal(candidates[0].id, 2);
  assert.equal(candidates[0].tester, 2);
  assert.equal(candidates[0].type, 2);
  assert.equal(candidates[1].tester, 0);
  assert.ok(candidates.every((c) => c.factor > 1.35));
  assert.equal(s.contexts[0].compatible.length, 0);
  assert.notEqual(candidates[0].dims[2], candidates[1].dims[2]);
});

test('footprint groups are not forced to three, do not chain broad size differences, and retain every case', () => {
  const cases = Array.from({ length: 10 }, (_, i) => ({ id: i, dims: [100 * 1.2 ** i, 100 * 1.2 ** i, 20 + i] }));
  const groups = footprintGroups(cases);
  assert.ok(groups.length > 3);
  assert.equal(groups.flatMap((g) => g.cases).length, cases.length);
  for (const g of groups) for (const a of g.cases) for (const b of g.cases) {
    assert.ok(Math.max(a.dims[0], b.dims[0]) / Math.min(a.dims[0], b.dims[0]) <= 1.25);
  }
});

test('geometry gates contextual priority; unrelated and same-shelf matches cannot override the window', () => {
  const cases = [
    { ...catalog[0], id: 1, dimA: 100, dimB: 200 },
    { ...catalog[0], id: 2, dimA: 110, dimB: 200 },
    { ...catalog[0], id: 3, dimA: 200, dimB: 200 },
  ];
  const items = Array.from({ length: 9 }, (_, i) => item(`A${i}`, 'KGU'));
  items.push(item('B', 'WS65'), item('C', 'WS66'));
  const data = snapshot([pack(1, 2, [items[9]]), pack(2, 3, [items[10]])], cases);
  const g = analyzePackedShelves(items, items.slice(0, 9), data).shelves[0].contexts[0];
  assert.equal(g.candidates[0].id, 1);
  assert.equal(g.compatible[0].id, 2);
  assert.equal(g.compatible[0].tester, 1);
  assert.ok(!g.compatible.some((c) => c.id === 3));
});

test('cylinders use bounding footprints, and cases taller than the overall cabinet are not offered', () => {
  const items = [item('A', 'KGU')];
  const cases = [{ ...catalog[0], shape: 'cylinder', dimA: 100, dimB: null, dimC: 20 },
    { ...catalog[0], id: 2, dimC: 1400 }];
  const A = analyzePackedShelves(items, items, snapshot([], cases));
  assert.deepEqual(A.catalog[0].dims, [100, 100, 20]);
  assert.equal(A.shelves[0].contexts[0].candidates.length, 1);
});

test('missing type and tester do not supply spurious context evidence', () => {
  const items = [item('A', 'KGU', '1', '', ''), item('B', 'WS65', '1', '', '')];
  const s = analyzePackedShelves(items, [items[0]], snapshot([pack(1, 1, [items[1]])])).shelves[0];
  assert.ok(s.contexts[0].candidates.every((c) => c.tester === 0 && c.type === 0));
});

test('footprint similarity and complete-link edge thresholds are inclusive, not rounded proxy tests', () => {
  const items = [item('A', 'KGU'), item('B', 'KGU')];
  const cases = [{ ...catalog[0], id: 1, dimA: 100, dimB: 270 },
    { ...catalog[0], id: 2, dimA: 100, dimB: 270.001 }];
  const data = snapshot([pack(1, 99, [items[0]], { lengthMm: 360, widthMm: 430, heightMm: 10 })], cases);
  const s = analyzePackedShelves(items, items, data).shelves[0];
  assert.equal(s.targetMm2, 20000);
  assert.deepEqual(s.contexts[0].compatible.map((c) => c.id), [1]);
  const groups = footprintGroups([{ id: 1, dims: [100, 100, 20] }, { id: 2, dims: [125, 125, 20] },
    { id: 3, dims: [125.001, 125.001, 20] }]);
  assert.deepEqual(groups.map((g) => g.cases.map((c) => c.id)), [[1, 2], [3]]);
});

test('analysis is deterministic, never mutates inventory/case evidence, and requires a snapshot', () => {
  const items = [item('A'), item('B')], data = snapshot([pack(1, 1, [items[0]])]);
  const before = structuredClone({ items, data });
  assert.deepEqual(analyzePackedShelves(items, items, data), analyzePackedShelves(items, items, data));
  assert.deepEqual({ items, data }, before);
  assert.throws(() => analyzePackedShelves(items, items, null), /requires a case snapshot/);
  assert.equal(analyzePackedShelves(items, items, snapshot([], [])).catalog.length, 0);
});

test('recorded tray IDs count once using assumed Mike; contents do not add shelf footprint', () => {
  const cases = [{ ...catalog[0], id: 10, name: 'Mike', dimA: 604, dimB: 264, dimC: 144 },
    { ...catalog[0], id: 11, name: 'D-Tiny', dimA: 205, dimB: 60, dimC: 170 }];
  const items = [item('A'), item('B'), item('C')];
  const tray = { code: 'WS65:1:1', cabinet: 'WS65', drawer: '1' };
  const data = snapshot([pack(1, 11, [items[0]], { tray }), pack(2, 11, [items[1]], { tray })], cases);
  const s = analyzePackedShelves(items, items, data).shelves[0];
  assert.equal(s.units.length, 2);
  assert.equal(s.assumedTrays.length, 1);
  assert.equal(s.measured.length, 0);
  assert.equal(s.assumedAreaMm2, 604 * 264);
  assert.equal(s.targetMm2, 907500 - 604 * 264);
  assert.equal(s.assumedTrays[0].contents.length, 2);
  assert.ok(s.assumedTrays[0].nestingConflict);
  assert.ok(s.contexts[0].candidates.every((c) => c.name !== 'D-Tiny'));
});

test('unlinked small cases are unresolved tray contents, not shelf-level boxes or residual candidates', () => {
  const items = [item('A'), item('B')];
  const cases = [{ ...catalog[0], name: 'Micro-D' }];
  const s = analyzePackedShelves(items, items, snapshot([pack(1, 1, [items[0]])], cases)).shelves[0];
  assert.equal(s.unresolvedSmall.length, 1);
  assert.equal(s.measuredAreaMm2, 0);
  assert.equal(s.measured.length, 0);
  assert.equal(s.targetMm2, null);
});

test('a tray ID with conflicting locations is omitted instead of moving contents silently', () => {
  const items = [item('A'), item('B')];
  const data = snapshot([
    pack(1, 1, [items[0]], { tray: { code: 'X', cabinet: 'WS65', drawer: '1' } }),
    pack(2, 1, [items[1]], { tray: { code: 'X', cabinet: 'WS66', drawer: '1' } }),
  ]);
  const A = analyzePackedShelves(items, items, data);
  assert.equal(A.shelves.length, 0);
  assert.equal(A.omitted.ambiguous, 1);
});
