import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { occupancyEvidence } from '../public/lib/occupancy.js';
import { enumerateSpaceProfiles } from '../public/lib/space-profiles.js';
import { runPlan, projectConfig } from '../public/lib/plan.js';
import { buildMeasuredModel, volumeBreaks } from '../public/lib/measured-plan.js';

const layout = JSON.parse(readFileSync(new URL('../public/layouts/example-static-room.json', import.meta.url), 'utf8'));
const project = { layout, scope: '*', settings: { planning: { caseAware: true, volumeOnly: true } } };
const item = (b, i, cab = 'WS1', dr = '1') => ({
  b, i, name: b, type: 'BOARD', system: 'TESTER', status: 'ACTIVE', cab, dr,
  r: { m: 1, y: 12, y3: 36, y5: 60, all: 100 },
});
const cases = [
  { id: 1, shape: 'rectangle', dimA: 100, dimB: 100, dimC: 20 },
  { id: 2, shape: 'rectangle', dimA: 300, dimB: 200, dimC: 100 },
  { id: 3, shape: 'rectangle', dimA: 600, dimB: 200, dimC: 500 },
];
const data = (packages = []) => ({ cases, packages, generatedAt: '2026-11-02T00:00:00Z' });

test('volume separation reports gaps and two/three-group fit without pretending clustering proves separation', () => {
  const b = volumeBreaks(cases.map((c) => [c.dimA, c.dimB, c.dimC]));
  assert.equal(b.samples, 3);
  assert.ok(b.gaps.every((g) => g > 1));
  assert.equal(b.gvf3, 1);
  assert.ok(b.gvf2 < b.gvf3);
  assert.equal(b.ranges.reduce((n, r) => n + r[2], 0), 3);
});

test('occupancy counts shared units once; no locations, no fabricated count features or predictions', () => {
  const units = [
    { id: 'A', dims: [100, 100, 100], members: [0, 1], package: { caseId: 1 } },
    { id: 'B', members: [2] },
    { id: 'C', members: [3] },
    { id: 'D', dims: [10, 10, 10], members: [4] },
  ];
  const evidence = occupancyEvidence(units, [
    { cab: 'WS1', dr: '1' }, { cab: 'WS1', dr: '1' }, { cab: 'WS1', dr: 'O' }, { cab: '', dr: '' },
  ]);
  assert.equal(evidence.cabinets[0].total, 3);
  assert.equal(evidence.shelves[0].total, 2);
  assert.equal(evidence.training, 1);
  assert.equal(evidence.selected, null);
  assert.ok(evidence.estimates.every((e) => e === null));
  assert.equal(evidence.shelfCorrelation, null);
});

test('occupancy predictor must beat cabinet-held-out baselines with coverage before any use', () => {
  const units = [], locations = [];
  for (const [group, count] of [4, 20, 100].entries()) for (let cab = 0; cab < 4; cab++) {
    for (let shelf = 1; shelf <= 3; shelf++) for (let n = 0; n < count; n++) {
      const id = `${group}-${cab}-${shelf}-${n}`;
      units.push({ id, members: [], ...(n === 0 ? {
        dims: [100, 100, [20, 300, 2000][group]], package: { caseId: group + 1 },
      } : {}) });
      locations.push({ cab: `G${group}C${cab}`, dr: String(shelf) });
    }
  }
  const O = occupancyEvidence(units, locations);
  assert.ok(O.selected);
  assert.ok(O.selected.tested >= 10);
  assert.ok(O.selected.accuracy > O.selected.baselineAccuracy);
  assert.ok(O.selected.volumeErrorFactor < O.selected.baselineVolumeErrorFactor);
  assert.equal(O.estimates[1].caseLabel, 'case:1');
  assert.deepEqual(O.estimates[1].dims, [100, 100, 20]);
  assert.ok(O.estimates[1].samples >= 3);
  assert.ok(O.cabinetCorrelation > 0.99);
  assert.ok(O.shelfCorrelation > 0.99);
});

test('a box-type rule confined to one cabinet cannot validate itself through same-shelf leakage', () => {
  const units = [], locations = [];
  for (let cab = 1; cab <= 4; cab++) for (let shelf = 1; shelf <= 3; shelf++) {
    units.push({ id: `${cab}-${shelf}`, dims: [100, 100, cab * 100], package: { caseId: cab } });
    locations.push({ cab: `C${cab}`, dr: String(shelf) });
  }
  const O = occupancyEvidence(units, locations);
  assert.equal(O.selected, null);
  assert.ok(O.validations.every((v) => !v.accepted));
});

test('space profiles span cabinet height dimensionally, never imply lifting, and reject invalid openings', () => {
  const cfg = projectConfig(project, layout);
  cfg.classes.T.clearMm = 50;
  const profiles = enumerateSpaceProfiles(cfg);
  assert.ok(profiles.profiles.length);
  assert.ok(profiles.profiles.some((p) => p.counts.T > 10));
  for (const p of profiles.profiles) {
    assert.ok(p.usedTopMm <= cfg.cabinet.heightMm);
    for (const s of p.shelves) {
      assert.equal(s.li, null);
      assert.equal(s.assist, false);
      assert.ok(s.unvalidated);
      assert.ok(s.surfaceMm + s.clearMm <= cfg.cabinet.heightMm);
    }
  }
  cfg.classes.T.clearMm = -20;
  assert.throws(() => enumerateSpaceProfiles(cfg), /at least 20 mm/);
});

test('catalog gets one vote per type in volume-only mode regardless of barcode scan frequency', () => {
  const items = Array.from({ length: 20 }, (_, i) => item(`B${i}`, i));
  const packages = items.map((it, i) => ({
    id: i + 1, caseId: 1, members: [{ barcode: it.b, cabinet: it.cab, drawer: it.dr }],
  }));
  const cfg = projectConfig(project, layout);
  const a = buildMeasuredModel(items, cfg, data(packages));
  const b = buildMeasuredModel(items.slice(0, 3), cfg, data(packages.slice(0, 3)));
  assert.deepEqual(a.breaks, b.breaks);
  assert.equal(a.breaks.samples, 3);
  assert.match(a.breakSource, /case catalog/);
  assert.equal(a.cfg.classes.T.clearMm, 40);
});

test('insufficient catalog sizes fall back to package measurements with explicit provenance', () => {
  const items = cases.map((c, i) => item(`B${i}`, i));
  const snapshot = { cases: cases.slice(0, 1), packages: cases.map((c, i) => ({
    id: i + 1, caseId: 1, lengthMm: c.dimA, widthMm: c.dimB, heightMm: c.dimC,
    members: [{ barcode: `B${i}`, cabinet: 'WS1', drawer: '1' }],
  })) };
  const M = buildMeasuredModel(items, projectConfig(project, layout), snapshot);
  assert.match(M.breakSource, /project-linked measured packages.*catalog/);
  assert.deepEqual(M.breaks, volumeBreaks(cases.map((c) => [c.dimA, c.dimB, c.dimC])));
});

test('volume occupancy respects tray location and omits conflicting member locations', () => {
  const items = [item('A', 0), item('B', 1), item('C', 2), item('D', 3)];
  const members = (a, b) => [
    { barcode: a, cabinet: 'WS1', drawer: '1' }, { barcode: b, cabinet: 'WS2', drawer: '2' },
  ];
  const snapshot = data([
    { id: 1, caseId: 1, members: members('A', 'B'), tray: { cabinet: 'WS3', drawer: '3' } },
    { id: 2, caseId: 1, members: members('C', 'D') },
  ]);
  const M = buildMeasuredModel(items, projectConfig(project, layout), snapshot);
  assert.equal(M.occupancy.cabinets.length, 1);
  assert.equal(M.occupancy.cabinets[0].cabinet, 'WS3');
  assert.equal(M.occupancy.cabinets[0].total, 1);
  assert.equal(M.occupancy.shelves[0].level, '3');
  assert.equal(M.occupancy.training, 1);
});

test('space-only placements do not depend on weights, reach, grip settings or lifting limits', () => {
  const items = cases.map((c, i) => item(`B${i}`, i));
  const packages = cases.map((c, i) => ({ id: i + 1, caseId: c.id, weightKg: 1,
    members: [{ barcode: `B${i}`, cabinet: 'WS1', drawer: '1' }] }));
  const P = runPlan(items, project, data(packages));
  const heavy = structuredClone(data(packages));
  heavy.packages.forEach((p) => { p.weightKg = 200; });
  const settings = { ...project.settings, operator: { statureCm: 120 }, niosh: { maxLI: 0.001 },
    classes: Object.fromEntries(['L', 'M', 'T'].map((c) => [c, { maxKg: 999, gripMm: 999, clearMm: 999 }])) };
  const Q = runPlan(items, { ...project, settings }, heavy);
  assert.equal(P.results.fitall, undefined);
  assert.deepEqual(P.cls, Q.cls);
  assert.deepEqual(P.cap, Q.cap);
  for (const algo of ['frequency', 'family']) {
    assert.deepEqual(P.results[algo].loc, Q.results[algo].loc);
    assert.equal(P.results[algo].metrics.weightedSec, Q.results[algo].metrics.weightedSec);
    for (const cab of P.results[algo].cabinets) for (const sh of cab.shelves) {
      assert.equal(sh.li, null);
      assert.equal(sh.stair, false);
      assert.equal(sh.assist, false);
    }
  }
  assert.throws(() => runPlan(items, { ...project, settings: { planning: { volumeOnly: true, caseAware: false } } }, data()), /requires box-aware/);
});

test('volume-only envelope totals count shared packages once and preserve partial coverage estimates', () => {
  const items = [item('A', 0), item('B', 1)];
  const snapshot = data([{ id: 1, caseId: 2, members: [{ barcode: 'A', cabinet: 'WS1', drawer: '1' }, { barcode: 'B', cabinet: 'WS1', drawer: '1' }] }]);
  const P = runPlan(items, project, snapshot);
  assert.equal(P.active.length, 1);
  assert.equal(P.measured.spaceLitres, 6);
  assert.equal(P.measured.occupancy.cabinets[0].total, 1);
  assert.equal(P.results.frequency.loc.slot[0], P.results.frequency.loc.slot[1]);
});
