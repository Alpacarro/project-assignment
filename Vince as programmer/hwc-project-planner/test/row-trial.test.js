import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runPlan } from '../public/lib/plan.js';
import { analyzePackedShelves } from '../public/lib/packed-shelves.js';

const originalLayout = JSON.parse(readFileSync(new URL('../public/layouts/example-static-room.json', import.meta.url)));
function project() {
  const layout = structuredClone(originalLayout);
  layout.cabinet = { ...layout.cabinet, widthMm: 600, depthMm: 800, heightMm: 300, plinthMm: 20 };
  layout.blocks[0].cabinetsPerRow = 1;
  layout.blocks[0].racks = [layout.blocks[0].racks[0], layout.blocks[0].racks[3]];
  return { scope: '*', layout, settings: { planning: { caseAware: true, volumeOnly: true, frontRowTrial: true } } };
}
const item = (b, i, dr = '1', status = 'ACTIVE') => ({ b, i, dr, status, cab: 'WS65',
  name: `FAM${i % 3}/BOARD`, type: 'BOARD', system: 'TEST', r: { m: 1, y: 12, y3: 36, y5: 60, all: 100 } });
function data(items, dims = [200, 300, 240]) {
  return { cases: [{ id: 1, name: 'Board', dimA: dims[0], dimB: dims[1], dimC: dims[2] }],
    packages: items.map((it, i) => ({ id: i + 1, caseId: 1,
      members: [{ barcode: it.b, cabinet: it.cab, drawer: it.dr }] })) };
}
function invariants(P) {
  for (const R of Object.values(P.results)) {
    const housed = new Set(), overflow = Object.values(R.capacity.overflow).flat();
    for (const cab of R.cabinets) {
      let end = P.cfg.cabinet.plinthMm;
      for (const sh of cab.shelves) {
        assert.ok(sh.surfaceMm >= end - 1e-8);
        assert.ok(sh.surfaceMm + sh.clearMm <= P.cfg.cabinet.heightMm + 1e-8);
        assert.ok(sh.rows.every((r) => r.widthMm <= P.cfg.cabinet.widthMm + 1e-8));
        assert.ok(sh.rows.reduce((n, r) => n + r.depthMm, 0) <= P.cfg.cabinet.depthMm + 1e-8);
        const ends = [0, 0];
        for (const i of sh.items) {
          assert.ok(!housed.has(i)); housed.add(i);
          const u = P.measured.byItem[i], pos = R.position[i], r = pos.row - 1;
          assert.ok(!u.blocked);
          assert.ok(pos.row === 1 || (u.twoRows && sh.twoRows));
          assert.equal(sh.twoRows, u.twoRows);
          assert.equal(pos.widthMm, Math.min(...u.dims.slice(0, 2)));
          assert.equal(pos.depthMm, Math.max(...u.dims.slice(0, 2)));
          assert.ok(pos.xMm >= ends[r] - 1e-8);
          ends[r] = pos.xMm + pos.widthMm;
          assert.ok(u.dims[2] + 20 <= sh.clearMm);
          for (const m of u.members) if (P.measured.eligible(P.items[m])) {
            assert.equal(R.loc.cab[i], R.loc.cab[m]);
            assert.equal(R.loc.shelf[i], R.loc.shelf[m]);
            assert.equal(R.loc.slot[i], R.loc.slot[m]);
            assert.deepEqual(pos, R.position[m]);
          }
        }
        end = sh.surfaceMm + sh.clearMm + P.cfg.cabinet.shelfMm;
      }
    }
    assert.equal(housed.size + overflow.length, P.active.length);
    assert.equal(R.metrics.itemsHoused, housed.size);
    assert.ok(overflow.every((i) => !housed.has(i) && R.loc.cab[i] === -1));
  }
}

test('default single front row and F/B two rows have exact capacities, not arbitrary rotation', () => {
  const items = Array.from({ length: 16 }, (_, i) => item(`B${i}`, i));
  const P = runPlan(items, project(), data(items));
  assert.equal(P.results.frequency.metrics.itemsHoused, 6);
  invariants(P);
  const back = items.map((it, i) => ({ ...it, dr: i % 2 ? '1B' : '1F' }));
  const Q = runPlan(back, project(), data(back));
  assert.equal(Q.results.frequency.metrics.itemsHoused, 12);
  invariants(Q);
});

test('two-row permission does not override total depth or permit ordinary units on multirow shelves', () => {
  const items = Array.from({ length: 9 }, (_, i) => item(`B${i}`, i, i < 6 ? '1F' : '1'));
  const P = runPlan(items, project(), data(items, [200, 500, 240]));
  assert.equal(P.results.frequency.metrics.itemsHoused, 6);
  invariants(P);
});

test('shortest-edge-out rejects boxes that fit only after forbidden rotation', () => {
  const items = [item('A', 0)];
  const p = project(); p.layout.cabinet.widthMm = 1000; p.layout.cabinet.depthMm = 400;
  const P = runPlan(items, p, data(items, [200, 700, 100]));
  assert.match(P.measured.byItem[0].blocked, /Shortest-edge-out/);
  assert.equal(P.results.frequency.metrics.itemsHoused, 0);
  invariants(P);
});

test('individual dimensions, mixed labels and growing shelves preserve width, depth and vertical fit', () => {
  const items = Array.from({ length: 35 }, (_, i) => item(`B${i}`, i, i % 3 ? '1F' : '1'));
  const d = data(items);
  d.cases = [{ id: 1, name: 'Small', dimA: 40, dimB: 100, dimC: 20 },
    { id: 2, name: 'Mid', dimA: 80, dimB: 200, dimC: 60 },
    { id: 3, name: 'Large', dimA: 150, dimB: 350, dimC: 120 }];
  d.packages.forEach((p, i) => { p.caseId = i % 3 + 1; });
  invariants(runPlan(items, project(), d));
});

test('shared tray contents get one assumed external slot and coherent member coordinates', () => {
  const items = [item('A', 0, '1F'), item('B', 1, '1B')], d = data(items);
  d.cases = [{ id: 1, name: 'D-Tiny', dimA: 205, dimB: 60, dimC: 170 },
    { id: 2, name: 'Mike', dimA: 604, dimB: 264, dimC: 144 }];
  for (const p of d.packages) p.tray = { code: 'T1', cabinet: 'WS65', drawer: '1F' };
  const p = project(); p.layout.cabinet.widthMm = 1100;
  const P = runPlan(items, p, d);
  assert.equal(P.active.length, 1);
  assert.equal(P.measured.byItem[0], P.measured.byItem[1]);
  assert.ok(P.measured.byItem[0].estimated);
  assert.match(P.measured.byItem[0].source, /assumed Mike/);
  assert.ok(P.measured.byItem[0].nestingConflict);
  assert.equal(P.measured.byItem[0].samples, undefined);
  invariants(P);
});

test('unknown small tray membership, invalid inner dimensions, scope/status conflicts remain blocked', () => {
  const items = [item('A', 0), item('B', 1, '1', 'SCRAP')], d = data(items);
  d.cases[0].name = 'Micro-D';
  let P = runPlan(items, project(), d);
  assert.match(P.measured.byItem[0].blocked, /outer-tray link/);
  for (const p of d.packages) p.tray = { code: 'T1', cabinet: 'WS65', drawer: '1' };
  d.cases.push({ id: 2, name: 'Mike', dimA: 604, dimB: 264, dimC: 144 });
  P = runPlan(items, project(), d);
  assert.match(P.measured.byItem[0].blocked, /active and excluded/);
  const activeItems = items.map((it) => ({ ...it, status: 'ACTIVE' }));
  d.packages[0].lengthMm = 1;
  P = runPlan(activeItems, project(), d);
  assert.match(P.measured.byItem[0].blocked, /invalid\/partial/);
  d.packages[0].lengthMm = undefined;
  P = runPlan(activeItems.slice(0, 1), project(), d);
  assert.match(P.measured.byItem[0].blocked, /outside this project/);
});

test('manual limits reduce placements, mode prerequisites are explicit, and disabled trial preserves baseline', () => {
  const items = Array.from({ length: 8 }, (_, i) => item(`B${i}`, i, '1F')), d = data(items);
  const p = project(); p.settings.classes = { T: { capacity: 1 }, M: { capacity: 1 }, L: { capacity: 1 } };
  const P = runPlan(items, p, d);
  assert.equal(P.results.frequency.metrics.itemsHoused, 2);
  invariants(P);
  p.settings.planning.volumeOnly = false;
  assert.throws(() => runPlan(items, p, d), /requires box-aware/);
  p.settings.planning.volumeOnly = true; p.settings.planning.frontRowTrial = false;
  const baseline = runPlan(items, p, d);
  assert.equal(baseline.rowTrial, undefined);
  assert.deepEqual(baseline.results.frequency.loc, runPlan(items, p, d).results.frequency.loc);
});

test('F/B source analysis combines physical levels, orients short-edge-out and does not double shelf area', () => {
  const items = [item('A', 0, '1F'), item('B', 1, '1B')], d = data(items, [200, 300, 100]);
  const A = analyzePackedShelves(items, items, d);
  assert.equal(A.shelves.length, 1);
  assert.equal(A.shelves[0].level, '1');
  assert.equal(A.shelves[0].areaMm2, 1210 * 750);
});
