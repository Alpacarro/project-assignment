import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runPlan } from '../public/lib/plan.js';
import { assignmentCoverage } from '../public/lib/assign.js';

const originalLayout = JSON.parse(readFileSync(new URL('../public/layouts/example-static-room.json', import.meta.url)));
const mobileLayout = JSON.parse(readFileSync(new URL('../public/layouts/hwc-new-room.json', import.meta.url)));
function project(cabinet = {}) {
  const layout = structuredClone(originalLayout);
  layout.cabinet = { ...layout.cabinet, widthMm: 1000, depthMm: 800, heightMm: 2000, plinthMm: 100, shelfThicknessMm: 2, ...cabinet };
  return { scope: '*', layout, settings: { planning: { caseAware: true, volumeOnly: true, matchedPack: true } } };
}
const item = (b, i, status = 'ACTIVE') => ({ b, i, dr: '1', status, cab: 'WS65',
  name: `FAM${i % 3}/BOARD`, type: 'BOARD', system: 'TEST', r: { m: 1, y: 12 + i, y3: 36, y5: 60, all: 100 } });
const CASES = [
  { id: 1, name: 'Tall', dimA: 650, dimB: 90, dimC: 570 },
  { id: 2, name: 'Flat', dimA: 400, dimB: 355, dimC: 65 },
  { id: 3, name: 'Tiny', dimA: 120, dimB: 110, dimC: 24 },
  { id: 4, name: 'Round', shape: 'cylinder', dimA: 240, dimC: 110 },
];
function data(items, caseOf = (i) => i % 4 + 1) {
  return { cases: structuredClone(CASES),
    packages: items.map((it, i) => ({ id: i + 1, packageCode: `P${i + 1}`, caseId: caseOf(i),
      members: [{ barcode: it.b, cabinet: it.cab, drawer: it.dr }] })) };
}

function invariants(P) {
  const { widthMm: W, depthMm: D, heightMm: Z, plinthMm: z0, shelfMm: t } = P.cfg.cabinet;
  for (const R of Object.values(P.results)) {
    const housed = new Set();
    let used = 0, filled = 0;
    for (const cab of R.cabinets) {
      const cabDepth = P.room.cabinets[cab.idx].depthMm ?? D;
      let end = z0;
      for (const sh of cab.shelves) {
        assert.ok(sh.surfaceMm >= end - 1e-8);
        assert.ok(sh.surfaceMm + sh.clearMm <= Z + 1e-8);
        assert.equal(sh.depthMm, cabDepth);
        const boxes = sh.items.map((i) => ({ i, ...R.position[i] }));
        for (const [k, a] of boxes.entries()) {
          const u = P.measured.byItem[a.i];
          assert.ok(u.matched && !u.blocked);
          assert.ok(!housed.has(a.i)); housed.add(a.i);
          assert.deepEqual([a.widthMm, a.depthMm].sort((x, y) => x - y), u.dims.slice(0, 2).sort((x, y) => x - y));
          assert.ok(a.xMm >= -1e-8 && a.yMm >= -1e-8 && a.xMm + a.widthMm <= W + 1e-8 && a.yMm + a.depthMm <= cabDepth + 1e-8);
          assert.ok(u.dims[2] + 50 <= sh.clearMm);
          for (const b of boxes.slice(k + 1)) {
            // Cases on different layers of the same tray sit above each other, not side by side.
            if (a.inTray && b.inTray && a.inTray.no === b.inTray.no && a.inTray.layer !== b.inTray.layer) continue;
            // Cases in the same cylinder stack sit on top of each other.
            if (a.stack && b.stack && a.stack.no === b.stack.no) continue;
            const overlap = a.xMm < b.xMm + b.widthMm - 1e-8 && b.xMm < a.xMm + a.widthMm - 1e-8 &&
              a.yMm < b.yMm + b.depthMm - 1e-8 && b.yMm < a.yMm + a.depthMm - 1e-8;
            assert.ok(!overlap, `boxes ${a.i} and ${b.i} overlap`);
          }
          filled += u.dims[0] * u.dims[1] * u.dims[2];
        }
        used += W * cabDepth * sh.clearMm;
        end = sh.surfaceMm + sh.clearMm + t;
      }
    }
    const s = R.space;
    assert.equal(housed.size, R.metrics.itemsHoused);
    assert.equal(housed.size + Object.values(R.capacity.overflow).flat().length, P.active.length);
    assert.ok(Math.abs(s.usedMm3 - used) < 1);
    assert.ok(Math.abs(s.filledMm3 - filled) < 1);
    const requiredAll = P.measured.units.filter((u) => u.active && u.matched)
      .reduce((n, u) => n + u.dims[0] * u.dims[1] * u.dims[2], 0);
    assert.equal(s.requiredAllMm3, requiredAll);
    assert.equal(s.availableMm3, R.cabinets.reduce((n, cab) => n + W * (P.room.cabinets[cab.idx].depthMm ?? D) * (Z - z0), 0));
    assert.ok(Math.abs(s.usedVsAvailable - used / s.availableMm3) < 1e-12);
    assert.ok(Math.abs(s.filledVsUsed - filled / used) < 1e-12);
    assert.ok(Math.abs(s.wastedVsFilled - (used - filled) / filled) < 1e-12);
    assert.ok(s.filledVsUsed <= 1 + 1e-12);
  }
}

test('only matched case types are planned; unknown sizes, unlinked packages and recorded trays are left out', () => {
  const items = Array.from({ length: 8 }, (_, i) => item(`B${i}`, i));
  const d = data(items.slice(0, 5));
  d.packages[3].caseId = null;
  d.packages[3].lengthMm = 100; d.packages[3].widthMm = 100; d.packages[3].heightMm = 100;
  d.packages[4].tray = { code: 'T1', cabinet: 'WS65', drawer: '1' };
  const P = runPlan(items, project(), d);
  assert.equal(P.matchedPack, true);
  assert.equal(P.active.length, 3);
  assert.match(P.measured.byItem[3].unmatched, /not linked to a case type/);
  assert.match(P.measured.byItem[4].unmatched, /recorded tray/);
  assert.match(P.measured.byItem[7].unmatched, /No case type/);
  assert.equal(P.results.frequency.status[7], 'excluded');
  invariants(P);
});

test('mixed boxes pack without overlap, rotate bases when useful and report consistent volume KPIs', () => {
  const items = Array.from({ length: 120 }, (_, i) => item(`B${i}`, i));
  const p = project(); p.settings.planning.allowBehind = true;
  const P = runPlan(items, p, data(items));
  invariants(P);
  assert.equal(P.results.frequency.metrics.itemsHoused, 120);
  // 30 boxes 650 x 90 x 570: at most 12 fit on a 1000 x 800 shelf (11 side by side + 1 turned in the front strip).
  const tallShelves = new Set(items.filter((_, i) => i % 4 === 0).map((it) => `${P.results.frequency.loc.cab[it.i]}:${P.results.frequency.loc.shelf[it.i]}`));
  assert.equal(tallShelves.size, 3);
  assert.ok(P.results.frequency.space.filledVsUsed > 0.5);
});

test('550 mm fixed racks keep deeper shelves in 800 mm cabinets and report per-rack space', () => {
  const items = [item('DEEP', 0), item('SHALLOW', 1)];
  const p = { scope: '*', layout: structuredClone(mobileLayout), settings: { planning: { caseAware: true, volumeOnly: true, matchedPack: true } } };
  const d = {
    cases: [
      { id: 11, name: 'Deep box', shape: 'rectangle', dimA: 700, dimB: 700, dimC: 70 },
      { id: 12, name: 'Shallow box', shape: 'rectangle', dimA: 500, dimB: 500, dimC: 65 },
    ],
    packages: items.map((it, i) => ({ id: i + 1, caseId: 11 + i, members: [{ barcode: it.b, cabinet: it.cab, drawer: it.dr }] })),
  };
  const P = runPlan(items, p, d), R = P.results.frequency;
  const shallowRacks = P.room.cabinets.filter((cab) => cab.kind === 'fixed');
  assert.equal(shallowRacks.length, 16);
  assert.ok(shallowRacks.every((cab) => cab.depthMm === 550));
  assert.equal(P.room.cabinets[R.loc.cab[0]].depthMm, 800);
  // The busier group takes the nearest cabinet; an 800 mm cabinet is still left for the deep group.
  assert.equal(P.room.cabinets[R.loc.cab[1]].accessSec, Math.min(...P.room.cabinets.map((cab) => cab.accessSec)));
  invariants(P);
  assert.equal(R.space.availableMm3, P.room.cabinets.reduce((n, cab) => n + P.cfg.cabinet.widthMm * cab.depthMm * (P.cfg.cabinet.heightMm - P.cfg.cabinet.plinthMm), 0));
});

test('space-saving plan (optional) ignores retrieval scores, keeps families together and puts shallow shelves in shallow cabinets', () => {
  // 10 shallow boxes of two interleaved families (5 fit one shelf), and 5 deep boxes; retrieval scores fall with the index.
  const items = Array.from({ length: 15 }, (_, i) => ({ ...item(`S${i}`, i), name: i < 10 ? `${i % 2 ? 'CL65' : 'MS62'}-BOARD` : 'RT40-BOARD',
    r: { m: 0, y: 100 - i, y3: 0, y5: 0, all: 0 } }));
  const d = {
    cases: [{ id: 21, name: 'Shallow', dimA: 500, dimB: 200, dimC: 300 }, { id: 22, name: 'Deep', dimA: 700, dimB: 200, dimC: 300 }],
    packages: items.map((it, i) => ({ id: i + 1, caseId: i < 10 ? 21 : 22, members: [{ barcode: it.b, cabinet: it.cab, drawer: it.dr }] })),
  };
  const settings = { planning: { caseAware: true, volumeOnly: true, matchedPack: true }, floorOnly: { caseNames: [], classes: [], nioshFail: false } };
  assert.equal(runPlan(items, { scope: '*', layout: structuredClone(mobileLayout), settings }, d).results.space, undefined);
  const plan = (its) => runPlan(its, { scope: '*', layout: structuredClone(mobileLayout),
    settings: { ...settings, planning: { ...settings.planning, spaceFirst: true } } }, d);
  const P = plan(items), R = P.results.space, F = P.results.frequency;
  invariants(P);
  const shelfOf = (X, i) => `${X.loc.cab[i]}:${X.loc.shelf[i]}`;
  for (const fam of [0, 1]) assert.equal(new Set(items.filter((_, i) => i < 10 && i % 2 === fam).map((it) => shelfOf(R, it.i))).size, 1);
  assert.ok(new Set(items.slice(0, 5).map((it) => shelfOf(F, it.i))).size === 1, 'frequency mixes the families by retrieval order');
  assert.ok(items.slice(0, 10).every((it) => P.room.cabinets[R.loc.cab[it.i]].depthMm === 550));
  assert.ok(items.slice(10).every((it) => P.room.cabinets[R.loc.cab[it.i]].depthMm === 800));
  assert.ok(R.space.usedMm3 < F.space.usedMm3, 'shallow cabinets leave less empty depth behind the boxes');
  // Reversing every retrieval score changes nothing in the space-saving plan.
  const Q = plan(items.map((it) => ({ ...it, r: { ...it.r, y: it.i + 1 } }))).results.space;
  for (const field of ['cab', 'shelf', 'slot']) assert.deepEqual([...Q.loc[field]], [...R.loc[field]]);
});

test('short boxes fill gaps on taller shelves before new shelves are opened', () => {
  const items = Array.from({ length: 4 }, (_, i) => item(`B${i}`, i));
  const p = project();
  p.settings.floorOnly = { caseNames: [], classes: [], nioshFail: false };
  const P = runPlan(items, p, data(items, (i) => (i ? 3 : 1)));
  invariants(P);
  const R = P.results.frequency;
  assert.equal(R.space.shelves, 1);
  assert.ok(items.every((it) => R.loc.shelf[it.i] === R.loc.shelf[0] && R.loc.cab[it.i] === R.loc.cab[0]));
});

test('room overflow and blocked boxes are reported, not silently dropped', () => {
  const items = Array.from({ length: 60 }, (_, i) => item(`B${i}`, i));
  const p = project({ heightMm: 800 });
  p.layout.blocks[0].cabinetsPerRow = 1;
  p.layout.blocks[0].racks = [p.layout.blocks[0].racks[0], p.layout.blocks[0].racks[3]];
  const d = data(items, () => 1);
  d.cases.push({ id: 9, name: 'Huge', dimA: 1200, dimB: 900, dimC: 100 });
  d.packages[0].caseId = 9;
  const P = runPlan(items, p, d);
  invariants(P);
  assert.match(P.measured.byItem[0].blocked, /does not fit/);
  const R = P.results.frequency;
  assert.ok(R.capacity.overflow.L.length + R.capacity.overflow.M.length + R.capacity.overflow.T.length > 1);
  const coverage = assignmentCoverage(P.items, R.loc, P.measured.eligible);
  assert.equal(coverage.total, 60);
  assert.ok(coverage.assigned < coverage.total, 'overflow remains in the denominator');
});

test('shared packages occupy one position and mode prerequisites are enforced', () => {
  const items = [item('A', 0), item('B', 1), item('C', 2), item('D', 3, 'SCRAP')];
  const d = data(items.slice(0, 2));
  d.packages = [{ id: 1, caseId: 2, members: items.slice(0, 2).map((it) => ({ barcode: it.b, cabinet: it.cab, drawer: it.dr })) }];
  const P = runPlan(items, project(), d);
  invariants(P);
  assert.equal(P.active.length, 1);
  assert.deepEqual(P.results.frequency.position[0], P.results.frequency.position[1]);
  assert.equal(P.results.frequency.loc.slot[0], P.results.frequency.loc.slot[1]);
  assert.deepEqual(assignmentCoverage(P.items, P.results.frequency.loc, P.measured.eligible),
    { assigned: 2, total: 3, fraction: 2 / 3 }, 'shared barcodes count separately; unmatched counts, excluded status does not');
  assert.deepEqual(assignmentCoverage(P.items, P.results.frequency.loc, () => false),
    { assigned: 0, total: 0, fraction: null });
  const bad = project();
  bad.settings.planning.frontRowTrial = true;
  assert.throws(() => runPlan(items, bad, d), /cannot be combined/);
  bad.settings.planning = { matchedPack: true };
  assert.throws(() => runPlan(items, bad, d), /requires box-aware/);
});

function liftingProject() {
  const p = project({ heightMm: 2450 });
  p.settings.planning.volumeOnly = false;
  return p;
}

test('weights come from the record, then the case-type median, then volume x median density', () => {
  const items = Array.from({ length: 6 }, (_, i) => item(`B${i}`, i));
  const d = data(items, (i) => (i < 4 ? 1 : 2));
  [8, 9, 10].forEach((kg, i) => { d.packages[i].weightKg = kg; });
  const P = runPlan(items, liftingProject(), d);
  const u = (i) => P.measured.byItem[i];
  assert.equal(u(0).kg, 8);
  assert.equal(u(0).kgSource, 'recorded package weight');
  assert.equal(u(3).kg, 9);
  assert.match(u(3).kgSource, /median of 3 weighed Tall/);
  const tallLitres = 650 * 90 * 570 / 1e6, flatLitres = 400 * 355 * 65 / 1e6;
  assert.ok(Math.abs(u(4).kg - flatLitres * 9 / tallLitres) < 1e-9);
  assert.match(u(4).kgSource, /estimated from size/);
});

test('lifting mode keeps every floor shelf inside reach zones and the NIOSH limit for its estimated weights', () => {
  const items = Array.from({ length: 80 }, (_, i) => item(`B${i}`, i));
  const d = data(items);
  d.packages.forEach((p, i) => { if (i % 4 === 0) p.weightKg = 8; });
  const P = runPlan(items, liftingProject(), d);
  invariants(P);
  const R = P.results.frequency;
  assert.equal(R.metrics.itemsHoused, 80);
  for (const cab of R.cabinets) for (const sh of cab.shelves) {
    if (sh.assist) continue;
    assert.ok(sh.li == null || sh.li <= P.cfg.niosh.maxLI + 1e-9);
    const step = sh.stair ? P.cfg.stair.stepCm : 0;
    for (const i of sh.items) {
      const u = P.measured.byItem[i];
      const [lo, hi] = P.cfg.zones[u.cls].map((k) => P.ergo.landmarks[k]);
      const V = (sh.surfaceMm + u.dims[2]) / 10 - step;
      assert.ok(V >= lo - 1e-6 && V <= hi + 1e-6, `box ${i} hand ${V} outside [${lo}, ${hi}]`);
    }
  }
  // Tall 8 kg cases must sit low: their hand height cannot exceed the shoulder.
  const tall = items.filter((_, i) => i % 4 === 0).map((it) => R.cabinets[R.loc.cab[it.i]].shelves[R.loc.shelf[it.i]]);
  assert.ok(tall.every((sh) => !sh.assist && (sh.surfaceMm + 570) / 10 <= P.ergo.landmarks.shoulder + 1e-6));
});

test('by default every box stands in one front row; allowBehind permits back rows', () => {
  const items = Array.from({ length: 60 }, (_, i) => item(`B${i}`, i));
  const d = data(items, () => 3);
  const P = runPlan(items, project(), d);
  invariants(P);
  const pos = P.results.frequency.position;
  assert.ok(items.every((it) => pos[it.i].yMm === 0 && !pos[it.i].behind));
  const p = project(); p.settings.planning.allowBehind = true;
  const Q = runPlan(items, p, d);
  invariants(Q);
  assert.ok(items.some((it) => Q.results.frequency.position[it.i].behind));
  assert.ok(Q.results.frequency.space.shelves < P.results.frequency.space.shelves);
});

test('case categories: D-series by name, cylinders, small under 2 L, and a natural large/extra-large break', async () => {
  const { caseCategoryModel, isDSeries } = await import('../public/lib/cases.js');
  assert.ok(['D-Box i', 'D-Tiny', 'Micro-D', 'DDX'].every(isDSeries));
  assert.ok(!['Donald', 'Edison', 'Sharon'].some(isDSeries));
  const catalog = [
    { name: 'D-Box i', dimA: 380, dimB: 240, dimC: 60 }, { name: 'Soba', shape: 'cylinder', dimA: 240, dimC: 110 },
    { name: 'Timothy', dimA: 120, dimB: 110, dimC: 24 }, { name: 'Babyskin', dimA: 515, dimB: 100, dimC: 515 },
    { name: 'Toney', dimA: 510, dimB: 115, dimC: 520 }, { name: 'Sharon', dimA: 650, dimB: 90, dimC: 570 },
    { name: 'PABC', dimA: 640, dimB: 100, dimC: 550 }, { name: 'Jonathan', dimA: 620, dimB: 125, dimC: 560 },
    { name: 'Edison', dimA: 600, dimB: 148, dimC: 620 }, { name: 'Joshua', dimA: 720, dimB: 140, dimC: 570 },
    { name: 'FUT', dimA: 700, dimB: 160, dimC: 580 },
  ];
  const K = caseCategoryModel(catalog);
  assert.ok(K.xlFromL > 35.2 && K.xlFromL < 43.4);
  assert.deepEqual(catalog.map(K.categorize), ['D', 'C', 'S', 'L', 'L', 'L', 'L', 'XL', 'XL', 'XL', 'XL']);
});

test('small cases are packed into tray boxes stored long side along the depth, stacked in layers when allowed', () => {
  const items = Array.from({ length: 40 }, (_, i) => item(`B${i}`, i));
  const d = data(items, () => 3);
  d.cases.push({ id: 7, name: 'Mike', dimA: 604, dimB: 264, dimC: 144 });
  const P = runPlan(items, liftingProject(), d);
  invariants(P);
  const R = P.results.frequency;
  assert.equal(R.metrics.itemsHoused, 40);
  const trays = R.cabinets.flatMap((c) => c.shelves.flatMap((sh) => sh.trays));
  assert.ok(trays.length >= 1);
  for (const t of trays) {
    assert.equal(t.type, 'Mike');
    assert.equal(t.widthMm, 264);
    assert.equal(t.depthMm, 604);
    assert.equal(t.yMm, 0);
  }
  for (const it of items) {
    const p = R.position[it.i];
    assert.ok(p.inTray);
    const t = trays.find((x) => x.no === p.inTray.no);
    assert.ok(p.xMm >= t.xMm - 1e-8 && p.xMm + p.widthMm <= t.xMm + t.widthMm + 1e-8);
    assert.ok(p.yMm >= t.yMm - 1e-8 && p.yMm + p.depthMm <= t.yMm + t.depthMm + 1e-8);
    assert.ok(p.inTray.zMm + p.heightMm <= 144 + 1e-8);
  }
  // 40 Timothy cases (120 x 110 x 24): 10 per layer on a 264 x 604 floor, 6 layers fit in 144 mm, so one tray holds them all.
  assert.equal(trays.length, 1);
  const p = liftingProject(); p.settings.planning.stackInTray = false;
  const Q = runPlan(items, p, d);
  assert.equal(Q.results.frequency.cabinets.flatMap((c) => c.shelves.flatMap((sh) => sh.trays)).length, 4);
});

test('trays from small-hardware shelves move whole, use the tray size and reach class, and may stand above eye level', () => {
  const items = Array.from({ length: 90 }, (_, i) => item(`B${i}`, i, i % 15 === 0 ? 'OBSOLETE' : 'ACTIVE'));
  const d = { cases: [...structuredClone(CASES), { id: 7, name: 'Mike', dimA: 604, dimB: 264, dimC: 144 }],
    packages: Array.from({ length: 30 }, (_, t) => ({ id: t + 1, packageCode: `SMALL-WS65:1-T${t + 1}`, caseId: 7, assumed: 'small-shelf tray',
      members: items.slice(t * 3, t * 3 + 3).map((it) => ({ barcode: it.b, cabinet: it.cab, drawer: it.dr })) })) };
  const P = runPlan(items, liftingProject(), d);
  invariants(P);
  const R = P.results.frequency;
  const trays = P.measured.units.filter((u) => u.smallShelfTray);
  assert.equal(trays.length, 30);
  // Trays holding obsolete hardware are not blocked: the whole tray moves.
  assert.equal(trays.filter((u) => u.mixedStatus).length, 6);
  for (const u of trays) {
    assert.ok(u.matched && !u.blocked && !u.inTray);
    assert.deepEqual([u.cls, u.dims], ['T', [264, 604, 144]]);
  }
  for (const it of items) assert.equal(R.status[it.i], it.status === 'ACTIVE' ? 'housed' : 'excluded');
  const shelfTop = (u) => { const sh = R.cabinets[R.loc.cab[u.rep]].shelves[R.loc.shelf[u.rep]]; return (sh.surfaceMm + 144) / 10; };
  assert.ok(trays.some((u) => shelfTop(u) > P.ergo.landmarks.eye), 'some trays stand above eye level');
  assert.ok(trays.every((u) => R.position[u.rep].widthMm === 264 && R.position[u.rep].yMm === 0));
  // Filled space counts each tray once, at the tray's own volume.
  const filled = R.cabinets.flatMap((c) => c.shelves).reduce((n, sh) => n + sh.filledMm3, 0);
  assert.equal(filled, 30 * 604 * 264 * 144);
});

test('shallower shelves stack above deeper first-level shelves instead of overflowing', () => {
  // 64 Blue Boxes take the first level of every 800 mm cabinet; 80 tall 500 mm boxes need 550 mm shelves, two per shelf
  // and two shelves per cabinet, so the 16 shallow racks hold only 64 of them: the rest must go above the Blue Boxes.
  const items = Array.from({ length: 144 }, (_, i) => item(`B${i}`, i));
  const d = { cases: [{ id: 1, name: 'Blue Box', shape: 'rectangle', dimA: 780, dimB: 700, dimC: 300 },
    { id: 2, name: 'Tall shallow', shape: 'rectangle', dimA: 500, dimB: 500, dimC: 1000 }],
  packages: items.map((it, i) => ({ id: i + 1, caseId: i < 64 ? 1 : 2, members: [{ barcode: it.b, cabinet: it.cab, drawer: it.dr }] })) };
  const p = { scope: '*', layout: structuredClone(mobileLayout),
    settings: { planning: { caseAware: true, volumeOnly: true, matchedPack: true }, floorOnly: { caseNames: ['Blue Box'], classes: [], nioshFail: false } } };
  const P = runPlan(items, p, d);
  invariants(P);
  const R = P.results.frequency;
  assert.ok(items.every((it) => R.status[it.i] === 'housed'));
  const deep = R.cabinets.filter((c) => c.depthMm === 800 && c.shelves.length > 1);
  assert.ok(deep.some((c) => c.shelves[0].ground && c.shelves.slice(1).some((sh) => sh.items.some((i) => i >= 64))));
});

test('D cases stand on their narrow side in front and back rows, small ones go into trays; measuredOnly leaves out assumed sizes', () => {
  const items = Array.from({ length: 40 }, (_, i) => item(`D${i}`, i));
  // D-Box ii recorded in another order (70 x 240 x 370 instead of 370 x 70 x 240); D-Tiny fits a Slimjim standing up.
  const d = { cases: [{ id: 1, name: 'D-Box ii', dimA: 70, dimB: 240, dimC: 370 }, { id: 2, name: 'D-Tiny', dimA: 205, dimB: 60, dimC: 170 },
    { id: 3, name: 'Slimjim', dimA: 625, dimB: 190, dimC: 195 }, { id: 4, name: 'Small hardware (average)', dimA: 130, dimB: 120, dimC: 30 }],
  packages: items.map((it, i) => ({ id: i + 1, caseId: i < 30 ? 1 : i < 38 ? 2 : 4, assumed: i >= 38 ? 'small-shelf average size' : undefined,
    members: [{ barcode: it.b, cabinet: it.cab, drawer: it.dr }] })) };
  const P = runPlan(items, project(), d);
  invariants(P);
  const R = P.results.frequency, u = (i) => P.measured.byItem[i];
  for (let i = 0; i < 30; i++) assert.deepEqual([u(i).dims, u(i).fixed, u(i).inTray], [[70, 370, 240], true, false]);
  assert.ok(items.slice(0, 30).every((it) => R.position[it.i].widthMm === 70));
  assert.ok(items.slice(0, 30).some((it) => R.position[it.i].behind), 'D-Box cases also stand in a back row');
  for (let i = 30; i < 38; i++) assert.ok(u(i).inTray && R.position[i].inTray?.type === 'Slimjim');
  assert.ok(items.every((it) => R.status[it.i] === 'housed'));

  const m = project(); m.settings.planning.measuredOnly = true;
  const Q = runPlan(items, m, d);
  assert.match(Q.measured.byItem[38].unmatched, /not measured/);
  assert.ok(items.slice(0, 38).every((it) => Q.results.frequency.status[it.i] === 'housed'));
});

test('the smallest shelf opening fits the tallest tray box', () => {
  const items = Array.from({ length: 4 }, (_, i) => item(`B${i}`, i));
  const d = data(items, () => 3);
  d.cases.push({ id: 7, name: 'Mike', dimA: 604, dimB: 264, dimC: 144 }, { id: 8, name: 'Slimjim', dimA: 625, dimB: 190, dimC: 195 });
  for (const P of [runPlan(items, project(), d), runPlan(items, liftingProject(), d)]) {
    assert.equal(P.measured.minOpening.mm, 250);
    invariants(P);
    for (const cab of P.results.frequency.cabinets) for (const sh of cab.shelves) assert.ok(sh.clearMm >= 250);
  }
});

test('cylinder stacks put the busiest cases on top, stand in rows and count blocking cases', async () => {
  const { handlingIndicators } = await import('../public/lib/handling.js');
  const items = Array.from({ length: 7 }, (_, i) => item(`C${i}`, i));
  const pr = project({ widthMm: 250, depthMm: 800 });
  pr.settings.planning = { ...pr.settings.planning, cylinderStack: true, cylinderRows: true };
  pr.settings.stacking = { maxLayers: 3, maxHeightMm: 400, maxKg: 100 };
  const P = runPlan(items, pr, data(items, () => 4));
  invariants(P);
  const R = P.results.frequency;
  const stacks = R.cabinets.flatMap((c) => c.shelves.flatMap((s) => s.stacks));
  assert.deepEqual(stacks.map((s) => s.layers).sort(), [2, 2, 3]);
  for (const s of stacks) for (let k = 1; k < s.items.length; k++) assert.ok(P.f[s.items[k]] > P.f[s.items[k - 1]], 'busier case above');
  const front = stacks.find((s) => s.yMm === 0);
  assert.equal(P.items[front.items.at(-1)].b, 'C6');
  let expected = 0;
  for (const s of stacks) {
    const inFront = stacks.filter((o) => o.yMm + o.depthMm <= s.yMm).reduce((n, o) => n + o.layers, 0);
    s.items.forEach((i, k) => {
      assert.equal(R.position[i].blockers, inFront + s.layers - k - 1);
      expected += 2 * P.f[i] * R.position[i].blockers;
    });
  }
  assert.ok(stacks.some((s) => s.behind));
  const h = handlingIndicators(P, 'frequency');
  assert.ok(Math.abs(h.blockerMovesPerYear - expected) < 1e-9);
  assert.equal(h.casesStored, 7);
  const t = P.cfg.access;
  assert.ok(Math.abs(h.returnSec - h.retrievalSec - ((t.returnSec ?? t.pickSec) - t.pickSec)) < 1e-9);

  const flat = runPlan(items, project({ widthMm: 250, depthMm: 800 }), data(items, () => 4));
  assert.ok(flat.results.frequency.position.every((p) => !p || (p.blockers === 0 && !p.stack)));
  assert.equal(handlingIndicators(flat, 'frequency').blockerMovesPerYear, 0);
});

test('first-level-only boxes stand on level 1, one cabinet each, and overflow when no first level is left', () => {
  const items = Array.from({ length: 6 }, (_, i) => item(`F${i}`, i));
  const d = data(items, (i) => (i < 2 ? 20 : 3));
  d.cases.push({ id: 20, name: 'Blue Box', dimA: 780, dimB: 700, dimC: 300 });
  const p = project({ widthMm: 800 });
  p.settings.floorOnly = { caseNames: ['blue box'], classes: [], nioshFail: false, levels: 1 };
  const P = runPlan(items, p, d);
  invariants(P);
  const R = P.results.frequency;
  for (const i of [0, 1]) {
    assert.match(P.measured.byItem[i].floorOnly, /Blue Box/);
    const sh = R.cabinets[R.loc.cab[i]].shelves[R.loc.shelf[i]];
    assert.equal(sh.level, 1);
    assert.equal(sh.surfaceMm, P.cfg.cabinet.plinthMm);
    assert.ok(sh.ground && sh.items.every((j) => P.measured.byItem[j].floorOnly));
  }
  assert.ok(items.slice(2).every((it) => !P.measured.byItem[it.i].floorOnly));

  // Only two cabinets: each Blue Box needs its own first level (800 mm wide shelf holds one), the second room has none left.
  const small = project({ widthMm: 800 });
  small.layout.blocks[0].cabinetsPerRow = 1;
  small.layout.blocks[0].racks = [small.layout.blocks[0].racks[0], small.layout.blocks[0].racks[3]];
  small.settings.floorOnly = p.settings.floorOnly;
  const three = Array.from({ length: 3 }, (_, i) => item(`G${i}`, i));
  const d3 = data(three, () => 20);
  d3.cases.push(d.cases.at(-1));
  const Q = runPlan(three, small, d3);
  const cabs = Q.room.cabinets.length;
  const S = Q.results.frequency;
  const housed = three.filter((it) => S.loc.cab[it.i] >= 0);
  assert.equal(housed.length, Math.min(cabs, 3));
  for (const it of three.filter((x) => S.loc.cab[x.i] < 0)) assert.match(Q.measured.byItem[it.i].liftBlocked, /first level/);

  // With the first two levels allowed, the extra Blue Box goes on level 2 of a cabinet opened by another one.
  const two = structuredClone(small);
  two.settings.floorOnly = { ...p.settings.floorOnly, levels: 2 };
  const T2 = runPlan(three, two, d3), S2 = T2.results.frequency;
  invariants(T2);
  assert.ok(three.every((it) => S2.status[it.i] === 'housed'));
  const levels = three.map((it) => S2.cabinets[S2.loc.cab[it.i]].shelves[S2.loc.shelf[it.i]].level).sort();
  assert.equal(cabs, 2);
  assert.deepEqual(levels, [1, 1, 2]);
  assert.match(T2.measured.byItem[0].floorOnly, /first 2 levels only/);
});

test('standard comparison set: the same matched, measured hardware in every project, whatever its status or scope', async () => {
  const { standardSet } = await import('../public/lib/standard-set.js');
  const items = [
    ...Array.from({ length: 8 }, (_, i) => ({ ...item(`S${i}`, i, i % 2 ? 'SCRAP' : 'ACTIVE'), cab: i < 4 ? 'WS3' : 'NEW' })),
    { ...item('OUT', 8), cab: 'KGU1' }, // outside the standard cabinets
    { ...item('NOBOX', 9), cab: 'WS3' }, // no matched case
  ];
  const d = data(items.slice(0, 9));
  const S = standardSet(items, d);
  assert.deepEqual(S.items.map((it) => it.b), ['S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7']);
  assert.equal(standardSet(items, d), S, 'memoized per dataset and case snapshot');
  const narrow = { ...project(), scope: 'WS3', settings: { planning: { caseAware: true, volumeOnly: true, matchedPack: true, standardSet: true }, statusExclude: ['SCRAP'] } };
  const P = runPlan(items, narrow, d);
  assert.deepEqual(P.standardSet, { count: 8, units: 8, scope: 'WS1-74, J, K, L, O, NEW' });
  assert.deepEqual(P.items.map((it) => it.b), S.items.map((it) => it.b));
  assert.deepEqual(P.items.map((it) => it.i), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(assignmentCoverage(P.items, P.results.frequency.loc, P.measured.eligible).total, 8, 'scrapped hardware is planned too');
  assert.throws(() => runPlan(items, narrow, null), /case data/);
});
