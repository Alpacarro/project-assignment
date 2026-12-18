import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateLayout, buildRoom, walkRoute, cabinetRect } from '../public/lib/room.js';
import { bulkEdit, orderOutlines, rotate90, presetSize, CABINET_PRESETS } from '../public/lib/layout-edit.js';
import { runPlan } from '../public/lib/plan.js';
import { ProjectStore } from '../server/projects.js';

const ACCESS = { access: { walkSpeedMps: 1, carriageMoveSec: 10, pickSec: 0 } };
const cab = (id, name, xMm, yMm, sizeXMm = 1100, sizeYMm = 700, extra = {}) => ({ id, category: 'cabinet', name, xMm, yMm, sizeXMm, sizeYMm, heightMm: 2400, face: 'auto', ...extra });

// 10 × 6 m room; a wall splits it at x = 5000 with a 1 m door at the bottom (y 5000–6000).
const base = () => ({
  schema: 'hwc-layout/1',
  name: 'Placed test room',
  room: { widthMm: 10000, depthMm: 6000 },
  exit: { xMm: 500, yMm: 500, label: 'DESK', inside: true },
  cabinet: { widthMm: 1100, depthMm: 700, heightMm: 2400, shelfThicknessMm: 2, plinthMm: 100 },
  walls: [{ xMm: 4900, yMm: 0, widthMm: 200, depthMm: 5000 }],
  blocks: [],
  placed: [
    cab('a', 'A1', 2000, 0), // against the top wall: only its south side can be opened
    cab('b', 'B1', 7000, 0),
    { id: 'o', category: 'obstacle', name: 'Pillar', xMm: 2000, yMm: 3000, sizeXMm: 500, sizeYMm: 500 },
  ],
});

test('placed cabinets: a layout without blocks is valid and walks go around walls', () => {
  const v = validateLayout(base());
  assert.deepEqual(v.errors, []);
  assert.equal(v.cabinetCount, 2);
  const room = buildRoom(v.layout, ACCESS);
  const a = room.cabinets.find((c) => c.id === 'A1');
  const b = room.cabinets.find((c) => c.id === 'B1');
  assert.equal(a.face, 'S', 'a cabinet against the wall opens away from it');
  assert.ok(a.placed && a.kind === 'fixed' && a.moves === 0);
  assert.deepEqual(cabinetRect(room, a), { x0: 2000, y0: 0, x1: 3100, y1: 700 });
  // B1 is behind the wall: the walk goes down to the door and back up, far longer than the straight line (~7 m).
  assert.ok(b.walkM > 11, `walk to B1 ${b.walkM} m goes through the door`);
  assert.ok(a.walkM < b.walkM);
  const route = walkRoute(room, b);
  assert.deepEqual(route[0], { x: 500, y: 500 });
  assert.ok(route.some((p) => p.y > 5000), 'the route passes the door');
  assert.ok(Math.abs(b.accessSec - (2 * b.walkM + b.pickSec)) < 1e-9);
});

test('placed cabinets: unreachable cabinets, a blocked start and duplicate names are errors', () => {
  const closed = base();
  closed.walls.push({ xMm: 4900, yMm: 5000, widthMm: 200, depthMm: 1000 });
  assert.ok(validateLayout(closed).errors.some((e) => e.includes('B1 cannot be reached')));
  const blockedStart = base();
  blockedStart.exit = { xMm: 2300, yMm: 3200, label: 'DESK', inside: true };
  blockedStart.placed[2] = { id: 'o', category: 'obstacle', name: 'Big', xMm: 0, yMm: 1500, sizeXMm: 4800, sizeYMm: 4500 };
  assert.ok(validateLayout(blockedStart).errors.some((e) => e.includes('start point')));
  const dup = base();
  dup.placed[1].name = 'a1';
  assert.ok(validateLayout(dup).errors.some((e) => e.includes('used twice')));
  const noName = base();
  noName.placed[0].name = '';
  assert.ok(validateLayout(noName).errors.some((e) => e.includes('needs a name')));
  const overlap = base();
  overlap.placed.push(cab('c', 'C1', 2500, 300));
  assert.ok(validateLayout(overlap).warnings.some((w) => w.includes('overlaps')));
});

test('a fixed opening side is respected; family faces group cabinets opened along the same line', () => {
  const L = base();
  L.placed[0].face = 'S';
  L.placed.push(cab('c', 'A2', 3100, 0, 1100, 700, { face: 'S' }));
  const room = buildRoom(validateLayout(L).layout, ACCESS);
  const [a1, a2] = ['A1', 'A2'].map((n) => room.cabinets.find((c) => c.id === n));
  assert.equal(a1.faceId, a2.faceId);
  assert.deepEqual([a1.pos, a2.pos], [1, 2]);
  assert.deepEqual(a1.dims, { widthMm: 1100, depthMm: 700, heightMm: 2400 });
});

test('mobile blocks in a grid-routed layout: walk to the aisle mouth around walls, plus carriage moves', () => {
  const L = base();
  L.blocks = [{
    id: 'M', name: 'Mobile', type: 'mobile', rowsRun: 'y', originMm: { x: 6000, y: 3000 }, cabinetsPerRow: 2, cabinetWidthMm: 1100,
    accessEnd: 'min', openAisleMm: 1200, closedGapMm: 20, parkedAisle: 0, naming: { prefix: 'M', start: 1 },
    racks: [{ type: 'single', depthMm: 700, faces: '+' }, { type: 'single', depthMm: 700, faces: '-' }, { type: 'single', depthMm: 700, faces: '+' }, { type: 'single', depthMm: 700, faces: '-' }],
  }];
  L.placed = L.placed.filter((p) => p.id !== 'b');
  const v = validateLayout(L);
  assert.deepEqual(v.errors, []);
  const room = buildRoom(v.layout, ACCESS);
  const m1 = room.cabinets.find((c) => c.id === 'M1');
  const far = room.cabinets.find((c) => c.id === 'M8');
  assert.equal(m1.moves, 0);
  assert.equal(far.moves, 2);
  assert.ok(m1.walkM > 6, 'the walk goes around the wall through the door');
  assert.ok(Math.abs(far.accessSec - (2 * far.walkM + 20)) < 1e-9);
  const route = walkRoute(room, far);
  assert.ok(route.some((p) => p.y > 5000));
  // The first point after the grid path is the aisle mouth of the cabinet's aisle.
  assert.ok(route.at(-2).y <= 3000 && route.at(-1).y > 3000);
});

test('the combined room layout validates, reaches every cabinet and plans', () => {
  const L = JSON.parse(readFileSync(new URL('../public/layouts/hwc-combined-room.json', import.meta.url), 'utf8'));
  const v = validateLayout(L);
  assert.deepEqual(v.errors, []);
  const room = buildRoom(v.layout, ACCESS);
  const names = room.cabinets.map((c) => c.id);
  for (const n of ['WS1', 'WS48', 'WS49', 'WS64', 'WS65', 'WS68', 'WS69', 'WS73', 'WS74', 'J', 'K', 'L', 'O', 'SR1', 'SR44']) assert.ok(names.includes(n), n);
  assert.equal(new Set(names).size, names.length);
  assert.ok(room.cabinets.every((c) => Number.isFinite(c.walkM) && c.walkM > 0));
  const items = Array.from({ length: 40 }, (_, i) => ({ i, b: `B${i}`, name: `Card ${i % 7}`, type: 'PROBE CARD', system: 'ETS88', cab: `WS${1 + (i % 70)}`, dr: '2', status: 'ACTIVE', loc: '', r: { m: 0, y: i % 5, y3: 0, y5: 0, all: i }, slot: '1' }));
  const P = runPlan(items, { layout: L, scope: 'WS1-74, J, K, L, O', settings: {} });
  assert.equal(P.room.cabinets.length, names.length);
  assert.ok(P.results.frequency.cabinets.length === names.length);
});

test('Room 1 as it is now: "as stored" keeps every barcode in its recorded cabinet and level', () => {
  const L = JSON.parse(readFileSync(new URL('../public/layouts/hwc-room-1-as-is.json', import.meta.url), 'utf8'));
  const r = { m: 0, y: 2, y3: 0, y5: 0, all: 2 };
  const it = (i, cab, dr) => ({ i, b: `B${i}`, name: `Card ${i % 5}`, type: 'PROBE CARD', system: 'ETS88', cab, dr, status: 'ACTIVE', loc: '', r, slot: '1' });
  const items = [it(0, 'WS1', '3'), it(1, 'WS48', '1'), it(2, 'WS49', '2F'), it(3, 'WS65', '5'), it(4, 'J', '0'), it(5, 'O', ''), it(6, 'WS70', '1'), it(7, 'WS49', '2B'), it(8, 'WS1', '1')];
  const P = runPlan(items, { layout: L, scope: 'WS1-70, J, K, L, O', settings: { planning: { asStored: true } } });
  const A = P.results.asis;
  assert.ok(A && P.results.frequency && P.results.family);
  const at = (i) => { const c = A.cabinets[A.loc.cab[i]]; return `${c.id}/${c.shelves[A.loc.shelf[i]].code}`; };
  for (const x of [...items.slice(0, 6), items[7]]) assert.equal(at(x.i), `${x.cab}/${x.dr}`);
  // Front and back codes of one level are separate positions at the same height.
  assert.notEqual(A.loc.shelf[2], A.loc.shelf[7]);
  assert.equal(A.cabinets[A.loc.cab[2]].shelves[A.loc.shelf[2]].surfaceMm, A.cabinets[A.loc.cab[7]].shelves[A.loc.shelf[7]].surfaceMm);
  assert.equal(A.status[6], 'overflow');
  // Levels are built from the floor: in WS cabinets the biggest recorded number is the lowest shelf (level 1 above it);
  // J/K/L/O start with level 0.
  const surf = (i) => A.cabinets[A.loc.cab[i]].shelves[A.loc.shelf[i]].surfaceMm;
  assert.equal(surf(0), 100);
  assert.ok(surf(8) > surf(0), 'WS1 level 1 above WS1 level 3');
  assert.equal(surf(4), 100);
  assert.ok(A.space.availableMm3 > 0 && A.space.usedMm3 > 0);
  assert.equal(P.room.cabinets.find((c) => c.id === 'WS1').blockType, 'mobile');
});

test('layout editor helpers: presets, rotation, naming order and bulk edits', () => {
  const p = CABINET_PRESETS.find((x) => x.id === 'jklo');
  assert.deepEqual(presetSize(p, 'N'), { sizeXMm: 1150, sizeYMm: 700 });
  assert.deepEqual(presetSize(p, 'E'), { sizeXMm: 700, sizeYMm: 1150 });
  const r = rotate90({ id: 'x', xMm: 0, yMm: 0, sizeXMm: 1000, sizeYMm: 400, face: 'N' });
  assert.deepEqual([r.xMm, r.yMm, r.sizeXMm, r.sizeYMm, r.face], [300, -300, 400, 1000, 'E']);
  const list = [cab('1', '', 2200, 0), cab('2', '', 0, 50), cab('3', '', 1100, 2000), cab('4', '', 0, 2000)];
  assert.deepEqual(orderOutlines(list, 'rows').map((o) => o.id), ['2', '1', '4', '3']);
  assert.deepEqual(orderOutlines(list, 'rows-rtl').map((o) => o.id), ['1', '2', '3', '4']);
  assert.deepEqual(orderOutlines(list, 'columns').map((o) => o.id), ['2', '4', '3', '1']);
  const named = bulkEdit(list, ['1', '2', '3'], { names: 'WS10-12', order: 'rows', dx: 100, heightMm: '1500' });
  assert.deepEqual(named.map((o) => [o.id, o.name, o.xMm, o.heightMm]), [['1', 'WS11', 2300, 1500], ['2', 'WS10', 100, 1500], ['3', 'WS12', 1200, 1500], ['4', '', 0, 2400]]);
  assert.throws(() => bulkEdit(list, ['1', '2'], { names: 'WS1' }), /need 2 names/);
  const preset = bulkEdit([cab('t', 'T', 0, 0, 700, 1100, { face: 'E' })], ['t'], { preset: 'ws65' });
  assert.deepEqual([preset[0].sizeXMm, preset[0].sizeYMm, preset[0].heightMm], [750, 1210, 2400]);
});

test('project home-page order puts ordered projects first', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'hwc-order-'));
  try {
    const store = new ProjectStore(dir, null);
    const layout = base();
    await store.create({ id: 'first-made', name: 'Made first', layout });
    await store.create({ id: 'pinned', name: 'Room 1', layout, order: 0 });
    assert.deepEqual((await store.list()).map((p) => p.id), ['pinned', 'first-made']);
    await assert.rejects(store.create({ name: 'Bad', layout, order: -1 }), /order/);
    await store.update('pinned', { order: null });
    assert.deepEqual((await store.list()).map((p) => p.id), ['first-made', 'pinned']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
