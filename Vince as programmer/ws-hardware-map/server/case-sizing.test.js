import assert from 'node:assert/strict'
import test from 'node:test'
import { caseHeightCategory, caseHeightClass, groupCasesByHeight, heightClassLabel, sortCaseTypes } from '../src/case-sizing.ts'

test('height classes use inclusive upper boundaries in 50 mm bands', () => {
  for (const [height, expected] of [[0.1, 1], [24, 1], [50, 1], [50.01, 2], [100, 2], [100.01, 3], [620, 13]]) {
    assert.equal(caseHeightClass(height), expected)
  }
  assert.equal(heightClassLabel(caseHeightClass(50)), 'H1: >0 to 50 mm')
  assert.equal(heightClassLabel(caseHeightClass(50.01)), 'H2: >50 to 100 mm')
  for (const height of [null, 0, -1, NaN, Infinity]) {
    assert.equal(caseHeightClass(height), null)
  }
})

test('width and length never change the rectangular case class', () => {
  const cases = [
    { shape: 'rectangle', dimA: 100, dimB: 50, dimC: 150 },
    { shape: 'rectangle', dimA: 800, dimB: 600, dimC: 150 },
  ]
  assert.deepEqual(cases.map(caseHeightCategory), [3, 3])
})
test('size sorting is numeric, breaks ties by code, and does not mutate the catalog', () => {
  const cases = [
    { id: 1, boxCode: '010', dimC: 50, volumeMm3: 1000 },
    { id: 2, boxCode: '002', dimC: 50, volumeMm3: 3000 },
    { id: 3, boxCode: '003', dimC: 150, volumeMm3: 2000 },
  ]
  const codes = (sort) => sortCaseTypes(cases, sort).map((item) => item.boxCode)
  assert.deepEqual(codes('height-asc'), ['002', '010', '003'])
  assert.deepEqual(codes('height-desc'), ['003', '002', '010'])
  assert.deepEqual(codes('volume-asc'), ['010', '003', '002'])
  assert.deepEqual(codes('volume-desc'), ['002', '003', '010'])
  assert.deepEqual(codes('code'), ['002', '003', '010'])
  assert.deepEqual(cases.map((item) => item.id), [1, 2, 3])
})

test('missing and invalid measurements sort last in either direction', () => {
  const cases = [null, 0, -1, NaN, Infinity, 100, 50].map((value, index) => ({
    id: index, boxCode: String(index), dimC: value, volumeMm3: value,
  }))
  for (const sort of ['height-asc', 'volume-asc']) {
    assert.deepEqual(sortCaseTypes(cases, sort).map((item) => item.id), [6, 5, 0, 1, 2, 3, 4])
  }
  for (const sort of ['height-desc', 'volume-desc']) {
    assert.deepEqual(sortCaseTypes(cases, sort).map((item) => item.id), [5, 6, 0, 1, 2, 3, 4])
  }
})

test('visualization groups preserve every case, put Small first, then H bands, and unknown heights last', () => {
  const cases = [100, null, 150.1, 50, 0, 620, 150].map((dimC, id) => ({
    id, boxCode: String(id), name: `Case ${id}`, shape: 'rectangle', dimC, volumeMm3: 1000,
  }))
  const groups = groupCasesByHeight(cases)
  assert.deepEqual(groups.map((group) => [group.heightClass, group.cases.map((item) => item.id)]), [
    ['small', [3, 0]], [3, [6]], [4, [2]], [13, [5]], [null, [1, 4]],
  ])
  assert.equal(groups.reduce((sum, group) => sum + group.cases.length, 0), cases.length)
  assert.deepEqual(groupCasesByHeight([]), [])
  assert.deepEqual(cases.map((item) => item.id), [0, 1, 2, 3, 4, 5, 6])
})

test('cylinders up to 100 mm are Small; thicker cylinders form one Cylindrical class', () => {
  const heights = [30, 50, 50.01, 100, 100.01, 620, null, 0, NaN]
  const cases = heights.map((dimC, id) => ({ id, boxCode: String(id), name: `Round ${id}`, shape: 'cylinder', dimC, volumeMm3: 1000 }))
  assert.deepEqual(cases.map(caseHeightCategory), ['small', 'small', 'small', 'small', 'cylinder', 'cylinder', null, null, null])
  assert.equal(heightClassLabel('cylinder'), 'Cylindrical: thickness >100 mm')
  assert.match(heightClassLabel('small'), /^Small: H1–H2, up to 100 mm/)
})

test('tray boxes and D-series cases are separate classes, whatever their height', () => {
  const named = (name, dimC, shape = 'rectangle') => caseHeightCategory({ name, shape, dimC })
  assert.deepEqual(['Mike', ' slimjim ', 'CARGO'].map((n) => named(n, 300)), ['tray', 'tray', 'tray'])
  assert.deepEqual(['D-Box i', 'D-Tiny', 'Micro-D', 'DDX', 'Jamal-D', 'Preedee (D)'].map((n) => named(n, 40)), Array(6).fill('d'))
  assert.equal(named('D-Box ii', null), 'd')
  assert.deepEqual(['Donald', 'Edison', 'Denny', 'Cargo box'].map((n) => named(n, 400)), [8, 8, 8, 8])
  const groups = groupCasesByHeight([
    { id: 1, boxCode: '1', name: 'Mike', shape: 'rectangle', dimC: 80, volumeMm3: 1 },
    { id: 2, boxCode: '2', name: 'D-Tiny', shape: 'rectangle', dimC: 30, volumeMm3: 1 },
    { id: 3, boxCode: '3', name: 'Soba', shape: 'cylinder', dimC: 110, volumeMm3: 1 },
    { id: 4, boxCode: '4', name: 'Bob', shape: 'rectangle', dimC: 300, volumeMm3: 1 },
    { id: 5, boxCode: '5', name: 'Key', shape: 'rectangle', dimC: 20, volumeMm3: 1 },
  ])
  assert.deepEqual(groups.map((g) => g.heightClass), ['small', 6, 'cylinder', 'd', 'tray'])
})