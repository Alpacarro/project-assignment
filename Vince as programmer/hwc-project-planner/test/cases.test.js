import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCases, categorizeCase, caseHeightCategory, heightCategoryLabel } from '../public/lib/cases.js';
import { DEFAULTS } from '../public/lib/config.js';
import { validateCaseData, fetchCaseData } from '../server/cases.js';

const cfg = { ...structuredClone(DEFAULTS), cabinet: { widthMm: 1000, depthMm: 600, heightMm: 2400, plinthMm: 100, shelfMm: 20 } };
const caseType = (over = {}) => ({ id: 1, name: 'Box', boxCode: '01', shape: 'rectangle', dimA: 100, dimB: 100, dimC: 100, ...over });
const item = (b, i, over = {}) => ({ b, i, type: 'BOARD', system: 'TESTER', cab: 'WS1', dr: '1', ...over });
const pack = (id, barcodes, over = {}) => ({
  id, caseId: 1, members: barcodes.map((barcode) => ({ barcode, cabinet: 'WS1', drawer: '1' })), ...over,
});
const plan = (items) => ({ items, cfg, cls: items.map(() => 'M'), classification: { tinyFrom: 60 } });
const snapshot = (packages, cases = [caseType()]) => ({ generatedAt: '2026-11-02T00:00:00Z', packages, cases });

test('catalog classes match the Map: tray box, D class, Small up to 100 mm, Cylindrical, then H bands', () => {
  for (const [height, category] of [[0.1, 'small'], [50, 'small'], [100, 'small'], [100.01, 3], [150, 3], [620, 13]]) {
    assert.equal(caseHeightCategory(caseType({ dimC: height, dimA: 1000 })), category);
  }
  for (const height of [null, 0, -1, NaN, Infinity, '50']) {
    assert.equal(caseHeightCategory(caseType({ dimC: height, shape: 'cylinder' })), null);
  }
  assert.equal(caseHeightCategory(caseType({ dimC: 100, shape: 'cylinder' })), 'small');
  assert.equal(caseHeightCategory(caseType({ dimC: 100.01, shape: 'cylinder' })), 'cylinder');
  for (const name of ['Mike', 'slimjim', 'Cargo']) assert.equal(caseHeightCategory(caseType({ name, dimC: 300 })), 'tray');
  for (const name of ['D-Box', 'Micro-D', 'DDX', 'Jamal-D']) assert.equal(caseHeightCategory(caseType({ name, dimC: null })), 'd');
  assert.equal(caseHeightCategory(caseType({ name: 'Donald', dimC: 30, shape: 'cylinder' })), 'small');
  assert.equal(heightCategoryLabel(3), 'H3: >100 to 150 mm');
  assert.equal(heightCategoryLabel('cylinder'), 'Cylindrical: thickness >100 mm');
});
test('case categories use grid counts, base rotation, dimensions and explicit fit checks', () => {
  assert.equal(categorizeCase(caseType(), cfg, 60).cls, 'T');
  assert.equal(categorizeCase(caseType({ dimA: 250, dimB: 120 }), cfg, 60).grid, 20);
  assert.equal(categorizeCase(caseType({ dimA: 250, dimB: 120 }), cfg, 60).cls, 'M');
  assert.equal(categorizeCase(caseType({ dimA: 200 }), cfg, 60).cls, 'M');
  assert.equal(categorizeCase(caseType({ dimA: 600, dimB: 200 }), cfg, 60).grid, 5);
  assert.equal(categorizeCase(caseType({ dimA: 600, dimB: 200 }), cfg, 60).cls, 'L');
  assert.equal(categorizeCase(caseType({ dimA: 1001, dimB: 1001 }), cfg, 60).cls, null);
  assert.equal(categorizeCase(caseType({ dimC: 2300 }), cfg, 60).cls, null);
  assert.equal(categorizeCase(caseType({ dimC: 500 }), cfg, 60).reason, 'Taller than class opening');
  for (const dimA of [null, 0, -1, Infinity, '100']) {
    assert.equal(categorizeCase(caseType({ dimA }), cfg, 60).dims, null);
  }
  assert.deepEqual(categorizeCase(caseType({ shape: 'cylinder', dimB: null }), cfg, 60).dims, [100, 100, 100]);
});

test('shared boxes count once; shares include out-of-scope members and partial coverage stays explicit', () => {
  const P = plan([item('a', 0), item('B', 1), item('C', 2)]);
  const data = snapshot([pack(1, ['A', 'b', 'OUTSIDE'])]);
  const before = structuredClone(P);
  const A = analyzeCases(data, P);
  assert.equal(A.linked, 2);
  assert.equal(A.measured, 2);
  assert.equal(A.packages.length, 1);
  assert.equal(A.estimates[0].share, 1 / 3);
  assert.equal(A.estimates[2].share, null);
  assert.equal(A.shelves[0].total, 3);
  assert.equal(A.shelves[0].measured, 2);
  assert.equal(A.shelves[0].packages.size, 1);
  assert.equal(A.shelves[0].litres, 1);
  assert.deepEqual(P, before, 'analysis must not modify the plan');
});

test('package measurements override cases; partial/invalid measurements never fall back to case values', () => {
  const A = analyzeCases(snapshot([
    pack(1, ['A'], { lengthMm: 200, widthMm: 100, heightMm: 100 }),
    pack(2, ['B'], { lengthMm: 200 }),
    pack(3, ['C'], { lengthMm: 0, widthMm: 100, heightMm: 100 }),
    pack(4, ['D'], { caseId: 999 }),
  ]), plan(['A', 'B', 'C', 'D'].map((b, i) => item(b, i))));
  assert.equal(A.estimates[0].share, 2);
  assert.equal(A.packages[1].dims, null);
  assert.equal(A.packages[2].dims, null);
  assert.equal(A.packages[3].dims, null);
  assert.equal(A.measured, 1);
});

test('linked-box evidence follows the newest complete package or case dimensions', () => {
  const cases = [caseType({ dimA: 380, dimB: 60, dimC: 240, updatedAt: '2026-11-09T10:39:54.948Z' })];
  const A = analyzeCases(snapshot([
    pack(1, ['A'], { lengthMm: 380, widthMm: 240, heightMm: 60, updatedAt: '2026-10-30T09:44:38.000Z' }),
    pack(2, ['B'], { lengthMm: 380, widthMm: 240, heightMm: 60, updatedAt: '2026-11-10T10:00:00.000Z' }),
  ], cases), plan([item('A', 0), item('B', 1)]));
  assert.deepEqual(A.packages[0].dims, [380, 60, 240]);
  assert.equal(A.packages[0].evidence, 'Updated case catalog dimensions');
  assert.deepEqual(A.packages[1].dims, [380, 240, 60]);
  assert.equal(A.packages[1].evidence, 'Recorded package dimensions');
});

test('estimation requires 3 independent packages, deduplicates members and selects groups in order', () => {
  const items = ['A', 'B', 'C', 'D', 'E', 'F'].map((b, i) => item(b, i));
  const data = snapshot([pack(1, ['A', 'B', 'C']), pack(2, ['D']), pack(3, ['E'])]);
  let A = analyzeCases(snapshot(data.packages.slice(0, 2)), plan(items));
  assert.equal(A.estimates[5].share, null);
  A = analyzeCases(data, plan(items));
  assert.equal(A.estimates[5].samples, 3);
  assert.equal(A.estimates[5].share, 1);
  assert.equal(A.estimates[5].min, 1 / 3);
  assert.equal(A.estimates[5].source, 'Estimated: same type + tester');
  items[5].system = 'DIFFERENT';
  A = analyzeCases(data, plan(items));
  assert.equal(A.estimates[5].source, 'Estimated: same hardware type');
  items[5].type = 'DIFFERENT';
  A = analyzeCases(data, plan(items));
  assert.equal(A.estimates[5].source, 'Estimated: same shelf-density class');
});

test('tray location overrides members; conflicting package locations are omitted from shelf volume', () => {
  const P = plan([item('A', 0), item('B', 1, { cab: 'WS2' }), item('C', 2)]);
  const conflicted = pack(1, ['A', 'B']);
  conflicted.members[1].cabinet = 'WS2';
  let A = analyzeCases(snapshot([conflicted]), P);
  assert.equal(A.ambiguous, 1);
  assert.ok(A.shelves.every((s) => s.litres === 0 && s.measured === 0));
  A = analyzeCases(snapshot([{ ...conflicted, tray: { code: 'TRAY', cabinet: 'ws3', drawer: '02' } }]), P);
  const s = A.shelves.find((row) => row.cab === 'WS3');
  assert.equal(s.total, 2);
  assert.equal(s.measured, 2);
  assert.equal(s.packages.size, 1);
  assert.equal(s.litres, 1);
});

test('empty catalogs and missing dimensions remain unknown instead of zero-size measurements', () => {
  const A = analyzeCases(snapshot([], []), plan([item('A', 0)]));
  assert.equal(A.measured, 0);
  assert.equal(A.estimates[0].share, null);
  assert.equal(A.shelves[0].packages.size, 0);
});

test('case source validation rejects malformed snapshots and duplicate barcode membership', () => {
  assert.throws(() => validateCaseData({}), /invalid case/);
  assert.throws(() => validateCaseData(snapshot([pack(1, ['A']), pack(2, ['a'])])), /multiply assigned/);
  assert.throws(() => validateCaseData(snapshot([], [caseType(), caseType()])), /duplicate case/);
  assert.deepEqual(validateCaseData(snapshot([])), snapshot([]));
});

test('case fetch surfaces HTTP and invalid response errors', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('unavailable', { status: 503 }));
  await assert.rejects(fetchCaseData('http://source'), /HTTP 503/);
  globalThis.fetch.mock.mockImplementation(async () => Response.json({}));
  await assert.rejects(fetchCaseData('http://source'), /invalid case/);
  globalThis.fetch.mock.mockImplementation(async () => Response.json(snapshot([])));
  assert.deepEqual(await fetchCaseData('http://source'), snapshot([]));
});
