import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caseDetailedCategory } from '../public/lib/cases.js';
import { spareFor, analyzeSpareCapacity } from '../public/lib/spare-capacity.js';
import { DEFAULTS, mergeConfig } from '../public/lib/config.js';
import { runPlan } from '../public/lib/plan.js';

test('detailed classes split Small into H1 and H2 and keep the other WS Hardware Map classes', () => {
  const c = (dimC, extra = {}) => caseDetailedCategory({ name: 'Box', shape: 'rectangle', dimA: 100, dimB: 100, dimC, ...extra });
  assert.equal(c(24), 1);
  assert.equal(c(50), 1);
  assert.equal(c(65), 2);
  assert.equal(c(90, { shape: 'cylinder' }), 2);
  assert.equal(c(110, { shape: 'cylinder' }), 'cylinder');
  assert.equal(c(570), 12);
  assert.equal(c(140, { name: 'Mike' }), 'tray');
  assert.equal(c(240, { name: 'D-Box ii' }), 'd');
  assert.equal(c(null), null);
});

// One cabinet with a single 300 mm shelf whose right 400 mm is still free, plus one empty cabinet.
function fixture() {
  const cfg = mergeConfig(DEFAULTS, {});
  cfg.cabinet = { widthMm: 1000, depthMm: 800, heightMm: 2000, plinthMm: 100, shelfMm: 2 };
  const R = { cabinets: [
    { idx: 0, depthMm: 800, topMm: 402, shelves: [{ clearMm: 300, depthMm: 800, surfaceMm: 100, multiRow: false, ground: false,
      free: [{ x: 600, y: 0, w: 400, d: 800 }], trays: [] }] },
    { idx: 1, depthMm: 800, shelves: [] },
  ] };
  const M = { minOpening: { mm: 0 }, trayTypes: [] };
  const box = { dims: [200, 300, 150], kg: 1, cls: 'M', inTray: false, fixed: false, rows: false, stack: false, lowOnly: false };
  return { cfg, R, M, box, room: { cabinets: [{ depthMm: 800 }, { depthMm: 800 }] } };
}

test('spare capacity counts shelf gaps, new shelves above the top shelf and empty cabinets', () => {
  const { cfg, R, M, box, room } = fixture();
  const out = spareFor(R, box, { cfg, M, room, niosh: false });
  // Gap: two 200 mm wide boxes in the front row; each new shelf (opening 200 mm + 2 mm board) holds five.
  assert.deepEqual(out, { gaps: 2, newShelves: 7 * 5, emptyCabinets: 9 * 5, total: 2 + 35 + 45 });
});

test('with NIOSH, lowest-levels-only boxes only get the low levels of empty cabinets', () => {
  const { cfg, R, M, box, room } = fixture();
  const low = { ...box, lowOnly: true };
  assert.deepEqual(spareFor(R, low, { cfg, M, room, niosh: true }), { gaps: 0, newShelves: 0, emptyCabinets: 2 * 5, total: 10 });
  assert.equal(spareFor(R, low, { cfg, M, room, niosh: false }).total, 82);
});

test('every policy and class reports spare capacity, never more with NIOSH than without', () => {
  const layout = JSON.parse(readFileSync(new URL('../public/layouts/example-static-room.json', import.meta.url)));
  layout.cabinet = { ...layout.cabinet, widthMm: 1000, depthMm: 800, heightMm: 2000, plinthMm: 100, shelfThicknessMm: 2 };
  const cases = [
    { id: 1, name: 'Tall', dimA: 650, dimB: 90, dimC: 570 },
    { id: 2, name: 'Flat', dimA: 400, dimB: 355, dimC: 65 },
    { id: 3, name: 'Tiny', dimA: 120, dimB: 110, dimC: 24 },
    { id: 4, name: 'Round', shape: 'cylinder', dimA: 240, dimC: 110 },
  ];
  const items = Array.from({ length: 12 }, (_, i) => ({ b: `B${i}`, i, dr: '1', status: 'ACTIVE', cab: 'WS65',
    name: `FAM${i % 3}/BOARD`, type: 'BOARD', system: 'TEST', r: { m: 1, y: 12 + i, y3: 36, y5: 60, all: 100 } }));
  const caseData = { cases, packages: items.map((it, i) => ({ id: i + 1, packageCode: `P${i + 1}`, caseId: i % 4 + 1, weightKg: 2,
    members: [{ barcode: it.b, cabinet: it.cab, drawer: it.dr }] })) };
  const P = runPlan(items, { scope: '*', layout, settings: { planning: { caseAware: true, matchedPack: true, spaceFirst: true } } }, caseData);
  const S = analyzeSpareCapacity(P, caseData);
  assert.deepEqual(S.policies, ['frequency', 'family', 'space']);
  assert.deepEqual(S.classes.map((c) => c.code), ['H1', 'H2', 'H12', 'Cylindrical']);
  for (const c of S.classes) for (const k of S.policies) {
    const r = c.results[k];
    assert.equal(r.stored, 3);
    for (const m of ['niosh', 'space']) assert.equal(r[m].total, r[m].gaps + r[m].newShelves + r[m].emptyCabinets);
    assert.ok(r.niosh.total <= r.space.total, `${c.code} ${k}`);
    assert.ok(r.space.total > 0, `${c.code} ${k}`);
  }
});
