import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runPlan, projectConfig } from '../public/lib/plan.js';
import { buildMeasuredModel, gridEnvelope, volumeBreaks } from '../public/lib/measured-plan.js';
import { checkHandHeight, landmarks, shelfTier } from '../public/lib/ergonomics.js';
import { categorizeCase } from '../public/lib/cases.js';
import { NOT_PLACED } from '../public/lib/assign.js';

const layout = JSON.parse(readFileSync(new URL('../public/layouts/example-static-room.json', import.meta.url), 'utf8'));
const project = { layout, scope: 'WS1', settings: { planning: { caseAware: true } } };
const item = (b, i, over = {}) => ({
  b, i, name: `${b}/BOARD`, type: 'BOARD', system: 'TESTER', cab: 'WS1', dr: '1', status: 'ACTIVE',
  r: { m: 1, y: 12, y3: 36, y5: 60, all: 100 }, ...over,
});
const pack = (id, members, dims, over = {}) => ({
  id, packageCode: `P${id}`, caseId: 1, members: members.map((barcode) => ({ barcode, cabinet: 'WS1', drawer: '1' })),
  ...(dims ? { lengthMm: dims[0], widthMm: dims[1], heightMm: dims[2] } : {}), ...over,
});
const snapshot = (packages, cases = []) => ({ generatedAt: '2026-11-02T00:00:00Z', packages, cases });
const model = (items, data, settings = {}) => {
  const cfg = projectConfig({ settings }, layout);
  return buildMeasuredModel(items, cfg, data);
};

test('three volume groups separate log clusters exactly and never split equal sizes', () => {
  const dims = [0.1, 0.1, 0.2, 4, 5, 6, 50, 60, 70].map((v) => [100, 100, v * 100]);
  const b = volumeBreaks(dims);
  assert.ok(b.tinyMax > 0.2 && b.tinyMax < 4);
  assert.ok(b.midMax > 6 && b.midMax < 50);
  assert.equal(b.samples, 9);
  assert.equal(volumeBreaks([[1, 1, 1], [1, 1, 1]]), null);
});

test('measured dimensions override density and catalog; unmatched estimates use 3 independent whole boxes', () => {
  const items = ['A', 'B', 'C', 'D', 'E', 'F'].map((b, i) => item(b, i));
  const data = snapshot([
    pack(1, ['A', 'B'], [300, 100, 100]),
    pack(2, ['C'], [400, 100, 100]),
    pack(3, ['D'], [500, 100, 100]),
  ]);
  const M = model(items, data);
  assert.equal(M.units.length, 5);
  assert.equal(M.byItem[0], M.byItem[1]);
  assert.deepEqual(M.byItem[4].dims, [100, 400, 100]);
  assert.equal(M.byItem[4].samples, 3);
  assert.equal(M.byItem[4].source, 'estimated: same type + tester');
  const scarce = model(items, snapshot(data.packages.slice(0, 2)));
  assert.match(scarce.byItem[4].source, /legacy/);
  items[4].system = 'DIFFERENT';
  assert.equal(model(items, data).byItem[4].source, 'estimated: same hardware type');
  const catalog = [{ id: 1, shape: 'rectangle', dimA: 100, dimB: 80, dimC: 40 }];
  const linked = model([item('X', 0)], snapshot([pack(1, ['X'])], catalog));
  assert.deepEqual(linked.byItem[0].dims, [100, 80, 40]);
  assert.equal(linked.byItem[0].source, 'linked case measurements');
  assert.throws(() => model(items, null), /needs case data/);
});

test('newer case dimensions supersede older package measurements, but not newer ones', () => {
  const cases = [{ id: 1, shape: 'rectangle', dimA: 380, dimB: 60, dimC: 240, updatedAt: '2026-11-09T10:39:54.948Z' }];
  const M = model([item('OLD', 0), item('NEW', 1)], snapshot([
    pack(1, ['OLD'], [380, 240, 60], { updatedAt: '2026-10-30T09:44:38.000Z' }),
    pack(2, ['NEW'], [380, 240, 60], { updatedAt: '2026-11-10T10:00:00.000Z' }),
  ], cases));
  assert.deepEqual(M.byItem[0].dims, [380, 60, 240]);
  assert.equal(M.byItem[0].source, 'updated case measurements');
  assert.deepEqual(M.byItem[1].dims, [380, 240, 60]);
  assert.equal(M.byItem[1].source, 'package measurements');
});

test('blocking protects shared units across scope/status boundaries, invalid records and oversized cases', () => {
  const items = ['A', 'B', 'C', 'D', 'E', 'F'].map((b, i) => item(b, i, b === 'D' ? { status: 'SCRAP' } : {}));
  const M = model(items, snapshot([
    pack(1, ['A', 'OUTSIDE'], [100, 100, 100]),
    pack(2, ['B'], [5000, 5000, 100]),
    pack(3, ['C', 'D'], [100, 100, 100]),
    pack(4, ['E'], null, { lengthMm: 100 }),
    pack(5, ['F'], [100, 100, 5000]),
  ]));
  assert.match(M.byItem[0].blocked, /outside/);
  assert.match(M.byItem[1].blocked, /does not fit/);
  assert.match(M.byItem[2].blocked, /excluded/);
  assert.match(M.byItem[4].blocked, /incomplete or invalid/);
  assert.match(M.byItem[5].blocked, /does not fit/);
});

test('fallback shelf density counts shared boxes once and uses tray locations rather than attached barcode counts', () => {
  const items = Array.from({ length: 20 }, (_, i) => item(`B${i}`, i));
  const data = snapshot([pack(1, items.slice(0, 16).map((it) => it.b))]);
  const M = model(items, data);
  assert.equal(M.density.shelves[0].count, 5);
  assert.equal(M.density.result[19].cls, 'L');
  data.packages[0].tray = { cabinet: 'WS2', drawer: '2' };
  const T = model(items, data);
  assert.equal(T.density.shelves.find((s) => s.cab === 'WS1').count, 4);
  assert.equal(T.density.shelves.find((s) => s.cab === 'WS2').count, 1);
});

test('conservative class cells fit every box, bound manual capacities, and preserve measured height/weight minima', () => {
  const items = ['A', 'B', 'C'].map((b, i) => item(b, i));
  const data = snapshot([
    pack(1, ['A'], [700, 180, 620], { weightKg: 20 }),
    pack(2, ['B'], [650, 200, 600]),
    pack(3, ['C'], [600, 220, 580]),
  ]);
  const M = model(items, data, { classes: { L: { capacity: 1000 }, M: { capacity: 1000 }, T: { capacity: 1000 } } });
  for (const u of M.units) {
    const g = M.packing[u.cls];
    assert.ok(g.capacity <= g.rows * g.columns);
    assert.ok(u.dims[2] + 20 <= M.cfg.classes[u.cls].clearMm);
    assert.ok(M.cfg.classes[u.cls].gripMm >= u.dims[2]);
    if (u.weightKg) assert.ok(M.cfg.classes[u.cls].maxKg >= u.weightKg);
    const fit = (u.dims[0] <= g.widthMm && u.dims[1] <= g.depthMm) ||
      (u.dims[1] <= g.widthMm && u.dims[0] <= g.depthMm);
    assert.ok(fit);
  }
  assert.ok(M.cfg.fitAll.largeClearMm >= M.cfg.classes.L.clearMm);
  const reduced = model(items, data, { classes: { L: { capacity: 1 }, M: { capacity: 1 }, T: { capacity: 1 } } });
  assert.ok(Object.values(reduced.packing).every((g) => g.capacity === 1));
  assert.equal(gridEnvelope([800, 200, 100], { widthMm: 1100, depthMm: 800 }).capacity, 5);
});

function assertPlan(P) {
  for (const [algo, R] of Object.entries(P.results)) {
    const capacity = R.capacity ?? P.capacity;
    const housed = Object.values(capacity.housed).flat();
    const overflow = Object.values(capacity.overflow).flat();
    assert.equal(housed.length + overflow.length, P.active.length, algo);
    assert.equal(new Set([...housed, ...overflow]).size, P.active.length, algo);
    const slots = new Set();
    for (const i of housed) {
      const u = P.measured.byItem[i];
      assert.equal(i, u.rep);
      assert.ok(!u.blocked);
      const cab = R.cabinets[R.loc.cab[i]];
      const shelf = cab.shelves[R.loc.shelf[i]];
      const id = `${cab.idx}:${shelf.level}:${R.loc.slot[i]}`;
      assert.ok(!slots.has(id), 'different physical units must not share a slot');
      slots.add(id);
      assert.equal(shelf.cls, u.cls);
      assert.ok(u.dims[2] <= shelf.clearMm);
      assert.ok(gridEnvelope(u.dims, P.cfg.cabinet).capacity > 0);
      for (const m of u.members) {
        assert.equal(R.loc.cab[m], R.loc.cab[i]);
        assert.equal(R.loc.shelf[m], R.loc.shelf[i]);
        assert.equal(R.loc.slot[m], R.loc.slot[i]);
      }
    }
    for (const i of overflow) assert.equal(R.loc.cab[i], NOT_PLACED);
    for (const cab of R.cabinets) for (const shelf of cab.shelves) {
      assert.ok(shelf.items.length <= P.cap[shelf.cls]);
      assert.equal(new Set(shelf.items).size, shelf.items.length);
    }
    assert.equal(R.metrics.itemsHoused, housed.length);
  }
}

test('all assignment algorithms conserve units and keep shared barcode slots synchronized, including overflow', () => {
  const items = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((b, i) => item(b, i));
  const data = snapshot([
    pack(1, ['A', 'B'], [600, 200, 550]),
    pack(2, ['C'], [300, 100, 100]),
    pack(3, ['D'], [100, 100, 10]),
    pack(4, ['E', 'OUTSIDE'], [100, 100, 10]),
    pack(5, ['F'], [5000, 5000, 100]),
    pack(6, ['G', 'H'], [300, 100, 100]),
  ]);
  const inputs = structuredClone({ items, project, data });
  const P = runPlan(items, project, data);
  assertPlan(P);
  assert.equal(P.active.length, 6);
  assert.equal(P.activeHardware.length, 8);
  assert.equal(P.f[0], P.itemF[0] + P.itemF[1]);
  assert.equal(P.classification.result[0].cls, P.classification.result[1].cls);
  assert.deepEqual({ items, project, data }, inputs);
  const revised = structuredClone(data);
  revised.packages[0].heightMm = 100;
  const Q = runPlan(items, project, revised);
  assert.notDeepEqual(P.measured.byItem[0].dims, Q.measured.byItem[0].dims);
  assertPlan(Q);
});

test('volume classes apply to the catalog and heavier Tiny cases cannot bypass NIOSH above its valid range', () => {
  const cfg = projectConfig(project, layout);
  const c = { shape: 'rectangle', dimA: 100, dimB: 100, dimC: 100 };
  assert.equal(categorizeCase(c, cfg, 60, { tinyMax: 0.5, midMax: 2 }).cls, 'M');
  cfg.classes.T.maxKg = 8;
  const check = checkHandHeight(180, 'T', cfg, landmarks(cfg.operator));
  assert.equal(check.ok, false);
  assert.equal(check.li, Infinity);
  cfg.fitAll.nioshRangeOnly = true;
  cfg.stair.enabled = false;
  assert.equal(shelfTier(1550, 'T', cfg, landmarks(cfg.operator)), null);
});

test('disabled box-aware mode retains legacy plans and case data is required when enabled', () => {
  const items = ['A', 'B', 'C'].map((b, i) => item(b, i));
  const legacy = { ...project, settings: { planning: { caseAware: false }, fitAll: { enabled: false } } };
  const a = runPlan(items, legacy);
  const b = runPlan(items, legacy, snapshot([pack(1, ['A', 'B'], [100, 100, 100])]));
  assert.equal(a.measured, null);
  assert.deepEqual(a.cls, b.cls);
  assert.deepEqual(a.results.frequency.loc, b.results.frequency.loc);
  assert.throws(() => runPlan(items, project), /needs case data/);
});

test('high demand small-cell-capacity fit-all remains bounded by reachable shelves', () => {
  const items = Array.from({ length: 1500 }, (_, i) => item(`B${i}`, i));
  const data = snapshot(items.map((it, i) => pack(i + 1, [it.b], [1050, 750, 600])));
  const P = runPlan(items, project, data);
  assertPlan(P);
  assert.ok(P.results.fitall.metrics.itemsHoused < P.active.length);
});
