import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyCurrentRoomMap, validateCurrentRoomMap, inventoryByCabinet, matchingInventory, cabinetNames, halves, isEmptyLegacyMap,
  tracedOutlinesToAdd, outlineCm, DRAWING_WIDTH } from '../public/lib/current-room.js';

const box = (over = {}) => ({ id: 'one', kind: 'ws', name: 'WS1', notes: '', x: 10, y: 20, width: 30, height: 40, ...over });
const map = (cabinets) => ({ ...emptyCurrentRoomMap(), cabinets });

test('current-room maps validate outlines, categories and unique normalized WS names', () => {
  assert.equal(validateCurrentRoomMap(map([box(), box({ id: 'two', kind: 'other', name: '' })])).cabinets.length, 2);
  assert.throws(() => validateCurrentRoomMap(map([box(), box({ id: 'two', name: ' ws1 ' })])), /assigned more than once/);
  assert.throws(() => validateCurrentRoomMap(map([box(), box()])), /duplicate ID/);
  assert.throws(() => validateCurrentRoomMap(map([box({ kind: 'ws', name: '  ' })])), /needs a Hardware Map/);
  for (const change of [{ x: -1 }, { width: 2 }, { height: Infinity }, { x: DRAWING_WIDTH - 20, width: 30 }, { kind: 'other-dept' }, { double: 'yes' }]) {
    assert.throws(() => validateCurrentRoomMap(map([box(change)])));
  }
  assert.throws(() => validateCurrentRoomMap({ ...map([]), drawing: 'different' }), /wrong drawing/);
});

test('double cabinets need two unique names, split across the longer side and match both inventories', () => {
  const wide = box({ double: true, name: 'WS1', name2: 'ws2', width: 78, height: 40 });
  assert.equal(validateCurrentRoomMap(map([wide])).cabinets.length, 1);
  assert.deepEqual(cabinetNames(wide), ['WS1', 'WS2']);
  assert.deepEqual(halves(wide).map((h) => [h.x, h.width]), [[10, 39], [49, 39]]);
  assert.deepEqual(halves(box({ width: 40, height: 78 })).map((h) => [h.y, h.height]), [[20, 39], [59, 39]]);
  assert.throws(() => validateCurrentRoomMap(map([box({ double: true, name2: '', width: 78 })])), /right half\) needs a Hardware Map/);
  assert.throws(() => validateCurrentRoomMap(map([box({ double: true, name2: '', height: 78 })])), /bottom half\) needs a Hardware Map/);
  assert.throws(() => validateCurrentRoomMap(map([box({ double: true, name2: 'WS1' })])), /assigned more than once/);
  assert.throws(() => validateCurrentRoomMap(map([wide, box({ id: 'two', name: 'WS2', x: 200 })])), /assigned more than once/);
  assert.deepEqual(cabinetNames(box({ name2: 'WS9' })), ['WS1'], 'the second name is ignored unless double');
  assert.deepEqual(cabinetNames(box({ kind: 'other', double: true, name2: 'WS2' })), []);
  const groups = inventoryByCabinet([{ cab: 'WS1', b: 'A' }, { cab: 'WS2', b: 'B' }, { cab: 'WS3', b: 'C' }]);
  assert.deepEqual(matchingInventory(wide, groups).map((i) => i.b), ['A', 'B']);
});

test('an empty map from the old screenshot is replaceable; one with outlines is refused instead of misplaced', () => {
  const legacy = { ...emptyCurrentRoomMap(), drawing: 'b1l1-ww50-supplied-image', width: 1020, height: 759 };
  assert.ok(isEmptyLegacyMap(legacy));
  assert.ok(!isEmptyLegacyMap({ ...legacy, cabinets: [box()] }));
  assert.throws(() => validateCurrentRoomMap({ ...legacy, cabinets: [box()] }), /earlier screenshot/);
});

test('the traced PDF outlines form a valid map and are only added once', () => {
  const trace = JSON.parse(readFileSync(new URL('../public/current-room-trace.json', import.meta.url)));
  const added = tracedOutlinesToAdd(emptyCurrentRoomMap(), trace);
  assert.equal(added.length, trace.outlines.length);
  const full = validateCurrentRoomMap(map(added));
  assert.deepEqual(tracedOutlinesToAdd(full, trace), []);
  const standard = added.filter((c) => c.double);
  assert.ok(standard.length > 50);
  for (const c of standard) {
    const { width, height } = outlineCm(c);
    assert.ok(Math.abs(Math.max(width, height) - 117) < 5 && Math.abs(Math.min(width, height) - 60) < 4, `${c.id} is about 117 × 60 cm`);
  }
  const kept = { ...added[0], kind: 'ws', name: 'J' };
  assert.equal(tracedOutlinesToAdd(map([kept]), trace).length, trace.outlines.length - 1);
});

test('inventory preview matches exact normalized WS cabinet names, never other departments', () => {
  const groups = inventoryByCabinet([{ cab: 'ws1', b: 'A' }, { cab: ' WS1 ', b: 'B' }, { cab: 'WS10', b: 'C' }, { cab: '', b: 'D' }]);
  assert.deepEqual(matchingInventory(box({ name: ' ws1 ' }), groups).map((i) => i.b), ['A', 'B']);
  assert.deepEqual(matchingInventory(box({ name: 'WS10' }), groups).map((i) => i.b), ['C']);
  assert.deepEqual(matchingInventory(box({ kind: 'other' }), groups), []);
  assert.deepEqual(matchingInventory(box({ kind: 'unknown' }), groups), []);
  assert.deepEqual(matchingInventory(box({ name: 'WS2' }), groups), []);
});

test('bulk naming: ranges expand, outlines are ordered by rows or columns, doubles take two names', async () => {
  const { expandNames, namingOrder, assignNames } = await import('../public/lib/current-room.js');
  assert.deepEqual(expandNames('WS1-3, J\nK WS10-WS8'), ['WS1', 'WS2', 'WS3', 'J', 'K', 'WS10', 'WS9', 'WS8']);
  assert.deepEqual(expandNames(''), []);
  assert.throws(() => expandNames('WS1-9999'), /too long/);
  // Two rows; the second row's outlines are slightly misaligned vertically but still one row.
  const cells = [
    box({ id: 'b2', x: 100, y: 105 }), box({ id: 'a2', x: 100, y: 10 }), box({ id: 'a1', x: 10, y: 10 }), box({ id: 'b1', x: 10, y: 112 }),
  ];
  assert.deepEqual(namingOrder(cells).map((c) => c.id), ['a1', 'a2', 'b1', 'b2']);
  assert.deepEqual(namingOrder(cells, 'rows-rtl').map((c) => c.id), ['a2', 'a1', 'b2', 'b1']);
  assert.deepEqual(namingOrder(cells, 'columns').map((c) => c.id), ['a1', 'b1', 'a2', 'b2']);
  const named = assignNames([box({ id: 'x', double: true }), box({ id: 'y' })], ['WS1', 'WS2', 'WS3']);
  assert.deepEqual(named.map((c) => [c.name, c.name2]), [['WS1', 'WS2'], ['WS3', '']]);
  assert.throws(() => assignNames([box({ double: true })], ['WS1']), /need 2 names/);
});
