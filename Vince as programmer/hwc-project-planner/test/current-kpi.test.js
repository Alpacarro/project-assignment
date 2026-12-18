import test from 'node:test';
import assert from 'node:assert/strict';
import { routeCabinets, routeLayout, currentRoomKpis, pathTo, buildLevelGeometry, levelHeight, CURRENT_LEVELS } from '../public/lib/current-kpi.js';
import { emptyCurrentRoomMap } from '../public/lib/current-room.js';
import { DEFAULTS, mergeConfig } from '../public/lib/config.js';

// Desk above the partition (like trace-018); cabinet below it, far left of the partition opening (x 1165–1266).
const desk = { id: 'd', kind: 'other', name: '', name2: '', double: false, notes: 'work desk', x: 906, y: 169, width: 101, height: 54 };
const ws = (over) => ({ id: 'c', kind: 'ws', name: 'WS1', name2: '', double: false, notes: '', x: 300, y: 260, width: 80, height: 40, ...over });
const map = (...cabinets) => ({ ...emptyCurrentRoomMap(), cabinets: [desk, ...cabinets] });

test('route goes around the partition through its opening, never through the wall', () => {
  const walled = routeCabinets(map(ws()));
  const open = routeCabinets(map(ws()), { topPartition: false });
  const [a] = walled.cabinets, [b] = open.cabinets;
  assert.ok(a.oneWayM > b.oneWayM + 3, `${a.oneWayM} vs ${b.oneWayM}`);
  const path = pathTo(walled.grid, walled.fields[a.desk], a.cell);
  const crossing = path.filter((p) => p.y >= 223 && p.y <= 231);
  assert.ok(crossing.length && crossing.every((p) => p.x > 1165 && p.x < 1266));
  // The access cell must be on the room side of the partition, not just above the cabinet in the desk zone.
  assert.ok(path.at(-1).y > 231);
});

test('a double outline routes each half under its own name', () => {
  const { cabinets } = routeCabinets(map(ws({ double: true, name: 'WS1', name2: 'WS2', x: 300, y: 600, width: 160, height: 40 })));
  assert.deepEqual(cabinets.map((c) => c.name), ['WS1', 'WS2']);
  assert.ok(cabinets[0].part.x < cabinets[1].part.x);
  assert.ok(cabinets.every((c) => c.oneWayM > 0));
});

test('retrieval and return are desk → cabinet → desk trips plus pick / put-back time', () => {
  const route = routeCabinets(map(ws()));
  const d = route.cabinets[0].oneWayM;
  const r = { m: 0, y: 10, y3: 30, y5: 50, all: 60 };
  const items = [
    { b: 'B1', cab: 'WS1', status: 'ACTIVE', name: 'LOADBOARD X', r },
    { b: 'B2', cab: 'WS1', status: 'OBSOLETE', name: 'LOADBOARD X', r },
    { b: 'B3', cab: 'WS99', status: 'ACTIVE', name: 'OTHER', r },
  ];
  const cfg = mergeConfig(DEFAULTS, { statusExclude: ['OBSOLETE'], access: { walkSpeedMps: 1.2, pickSec: 15, returnSec: 20 }, frequency: { window: 'last_year' } });
  const k = currentRoomKpis({ map: map(ws()), items, cfg, scope: 'WS1-WS99', route });
  assert.equal(k.totals.active, 2);
  assert.equal(k.totals.located, 1);
  assert.deepEqual(k.totals.notMapped, [['WS99', 1]]);
  assert.ok(Math.abs(k.time.retrievalSec - (2 * d / 1.2 + 15)) < 1e-9);
  assert.ok(Math.abs(k.time.returnSec - (2 * d / 1.2 + 20)) < 1e-9);
  assert.equal(k.time.retrievalsPerYear, 10);
  assert.ok(Math.abs(k.time.metresPerRetrieval - 2 * d) < 1e-9);
});

test('a project room layout keeps hardware at its named cabinet and adds the carriage moves of a mobile block', () => {
  const layout = {
    room: { widthMm: 12000, depthMm: 6000 }, exit: { xMm: 500, yMm: 500, label: 'WORK DESKS', inside: true },
    cabinet: { widthMm: 1100, depthMm: 700, heightMm: 2400 }, walkClearanceMm: 150,
    blocks: [{ id: 'M', type: 'mobile', rowsRun: 'y', originMm: { x: 3000, y: 2000 }, cabinetsPerRow: 1, cabinetWidthMm: 1100, accessEnd: 'min',
      openAisleMm: 1200, closedGapMm: 20, parkedAisle: 0, naming: { prefix: 'WS', start: 1 },
      racks: ['+', '-', '+', '-'].map((faces) => ({ type: 'single', depthMm: 700, faces })) }],
    placed: [{ id: 'j', category: 'cabinet', name: 'J', xMm: 9000, yMm: 2000, sizeXMm: 1150, sizeYMm: 700, heightMm: 2080 }],
  };
  const cfg = mergeConfig(DEFAULTS, { access: { walkSpeedMps: 1.2, pickSec: 15, carriageMoveSec: 25 }, frequency: { window: 'last_year' }, currentRoom: { heightRules: false } });
  const route = routeLayout(layout, cfg);
  assert.deepEqual(route.cabinets.map((c) => c.name).sort(), ['J', 'WS1', 'WS2', 'WS3', 'WS4']);
  const ws3 = route.cabinets.find((c) => c.name === 'WS3');
  assert.equal(ws3.moves, 2);
  const r = { m: 0, y: 4, y3: 0, y5: 0, all: 4 };
  const items = [{ b: 'B1', cab: 'WS3', status: 'ACTIVE', name: 'LB', r }, { b: 'B2', cab: 'J', status: 'ACTIVE', name: 'LB', r }];
  const k = currentRoomKpis({ items, cfg, scope: 'WS1-WS4, J', route });
  assert.equal(k.totals.located, 2);
  const c3 = k.cabinets.find((c) => c.name === 'WS3'), j = k.cabinets.find((c) => c.name === 'J');
  assert.ok(Math.abs(c3.meanRetrievalSec - (2 * ws3.oneWayM / 1.2 + 2 * 25 + 15)) < 1e-9);
  assert.ok(Math.abs(j.meanRetrievalSec - (2 * j.oneWayM / 1.2 + 15)) < 1e-9);
  assert.equal(k.time.carriageMovesPerRetrieval, 1);
  assert.equal(k.time.carriageMovesPerYear, 16);
});

test('cabinet space uses the supplied cabinet dimensions, with the drawing footprint only as a fallback', () => {
  const m = map(ws({ id: 'a', name: 'WS1', name2: 'WS49', double: true }), ws({ id: 'b', name: 'X1', y: 340 }));
  const route = routeCabinets(m);
  const cfg = mergeConfig(DEFAULTS, { statusExclude: [], access: { walkSpeedMps: 1, pickSec: 0 }, frequency: { window: 'last_year' }, currentRoom: { cabinetHeightMm: 1000 } });
  const k = currentRoomKpis({ map: m, items: [], cfg, scope: '*', route });
  const vol = Object.fromEntries(k.cabinets.map((c) => [c.name, c.volumeMm3]));
  assert.equal(vol.WS1, 1100 * 700 * 2400);
  assert.equal(vol.WS49, 1640 * 500 * 1500);
  const fallback = k.cabinets.find((c) => c.name === 'X1');
  assert.ok(Math.abs(vol.X1 - fallback.footprintCm2 * 100 * 1000) < 1e-6);
  assert.equal(k.space.supplied, 2);
  assert.equal(k.space.volumeMm3, vol.WS1 + vol.WS49 + vol.X1);
});

test('shelf height adds vertical time, and a step for a shelf above reach, like the new room', () => {
  const route = routeCabinets(map(ws()));
  const r = { m: 0, y: 10, y3: 30, y5: 50, all: 60 };
  // Sparse shelves fall back to the Mid-size class; a 165 cm operator's eye height is 154.4 cm.
  // WS cabinets are numbered from the top: level 3 is the third shelf from the top (step), 5F is low down.
  const items = [{ b: 'HI', cab: 'WS1', dr: '3', status: 'ACTIVE', name: 'A', r }, { b: 'LO', cab: 'WS1', dr: '5F', status: 'ACTIVE', name: 'B', r }];
  const base = { statusExclude: [], access: { walkSpeedMps: 1.2, pickSec: 15 }, frequency: { window: 'last_year' }, currentRoom: { fitLevels: false } };
  const on = currentRoomKpis({ map: map(ws()), items, cfg: mergeConfig(DEFAULTS, base), scope: 'WS1', route });
  const off = currentRoomKpis({ map: map(ws()), items, cfg: mergeConfig(DEFAULTS, { ...base, currentRoom: { heightRules: false } }), scope: 'WS1', route });
  assert.deepEqual([on.height.floorItems, on.height.stairItems, on.height.assistItems], [1, 1, 0]);
  // WS1–48: 2400 mm, 7 levels from 100 mm, so spacing 2300/7 mm; level lv sits (7 − lv) spacings above the lowest shelf;
  // hand = shelf + min(380 mm grip, spacing).
  const pitch = 2300 / 7, hand = (lv) => (100 + (7 - lv) * pitch + Math.min(380, pitch)) / 10, elbow = 165 * 0.63;
  const expected = (0.04 * Math.abs(hand(3) - elbow) + 45 + 0.04 * Math.abs(hand(5) - elbow)) / 2;
  assert.ok(Math.abs(on.time.heightSecPerRetrieval - expected) < 1e-9);
  assert.ok(Math.abs(on.time.retrievalSec - off.time.retrievalSec - expected) < 1e-9);
  assert.equal(off.height.stairItems, 0);
});

test('existing-cabinet levels are built from the floor: biggest WS number lowest, openings fit the tallest box', () => {
  const entries = [
    { cab: 'WS1', dr: '3', heightMm: 420 }, { cab: 'WS1', dr: '3F', heightMm: 300 },
    { cab: 'WS1', dr: '2', heightMm: 155 },
    { cab: 'WS1', dr: '1', heightMm: null },
    { cab: 'J', dr: '0', heightMm: 250 }, { cab: 'J', dr: '1', heightMm: 95 },
  ];
  const G = buildLevelGeometry(entries);
  const ws = G.get('WS1').levels, j = G.get('J').levels;
  assert.deepEqual([ws.get(3).surfaceMm, ws.get(3).openingMm], [100, 470]);
  assert.deepEqual([ws.get(2).surfaceMm, ws.get(2).openingMm], [570, 210]);
  // Level 1 holds hardware of unknown size, so it gets the default spacing of WS1–48 (2300 mm / 7 levels).
  assert.equal(ws.get(1).surfaceMm, 780);
  assert.ok(Math.abs(ws.get(1).openingMm - 2300 / 7) < 1e-9);
  assert.deepEqual([j.get(0).surfaceMm, j.get(0).openingMm, j.get(1).surfaceMm, j.get(1).openingMm], [100, 300, 400, 150]);
  assert.deepEqual(levelHeight('WS1', '2B', CURRENT_LEVELS, G), { surfaceMm: 570, pitchMm: 210, level: 2, names: 'WS1–48' });
});
