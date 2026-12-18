import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import express from 'express'
import { ASSUMED_SMALL_CASE_ID, averageSmallSize, createSmallShelves, plannerSmallUnits, registerSmallShelves, trayEstimate } from './small-shelves.js'

test('average small size uses Small-class packages only, measured package sizes first', () => {
  const rows = [
    { name: 'Timothy', shape: 'rectangle', dimA: 120, dimB: 110, dimC: 24 },
    { name: 'Timothy', shape: 'rectangle', dimA: 120, dimB: 110, dimC: 24, lengthMm: 140, widthMm: 100, heightMm: 30 },
    { name: 'Yayoi', shape: 'cylinder', dimA: 280, dimB: null, dimC: 60 },
    { name: 'Key', shape: 'rectangle', dimA: 445, dimB: 40, dimC: 180 },
    { name: 'Mike', shape: 'rectangle', dimA: 604, dimB: 264, dimC: 144 },
    { name: 'D-Tiny', shape: 'rectangle', dimA: 205, dimB: 60, dimC: 70 },
  ]
  const average = averageSmallSize(rows)
  assert.equal(average.packages, 3)
  assert.deepEqual([average.lengthMm, average.widthMm, average.heightMm], [(120 + 140 + 280) / 3, (110 + 100 + 280) / 3, (24 + 30 + 60) / 3])
  assert.equal(averageSmallSize(rows.slice(3)), null)
})

test('planner units move whole trays and give tray-less shelves the average small size', () => {
  const average = { packages: 2, lengthMm: 100, widthMm: 80, heightMm: 30, volumeMm3: 240000 }
  const item = (barcode, slot) => ({ barcode, slot })
  const { cases, packages } = plannerSmallUnits([
    { cabinet: 'WS10', drawer: '4', small: [item('A3', '3'), item('A1', '1'), item('A2', '2'), item('A4', '10'), item('A5', '11')], trays: [{ caseId: 4, count: 1 }, { caseId: 31, count: 1 }] },
    { cabinet: 'WS10', drawer: '5', small: [item('B1', '1')], trays: [{ caseId: 4, count: 3 }] },
    { cabinet: 'WS11', drawer: '1', small: [item('C1', '1'), item('C2', '2')], trays: [] },
  ], average, '2026-01-01T00:00:00.000Z')
  const byCode = Object.fromEntries(packages.map((p) => [p.packageCode, p]))
  assert.deepEqual(byCode['SMALL-WS10:4-T1'].members.map((m) => [m.barcode, m.role]), [['A1', 'primary'], ['A2', 'attached'], ['A3', 'attached']])
  assert.deepEqual([byCode['SMALL-WS10:4-T1'].caseId, byCode['SMALL-WS10:4-T2'].caseId], [4, 31])
  assert.deepEqual(byCode['SMALL-WS10:4-T2'].members.map((m) => m.barcode), ['A4', 'A5'])
  // More trays than hardware: empty trays are not planned.
  assert.deepEqual(packages.filter((p) => p.packageCode.startsWith('SMALL-WS10:5')).map((p) => p.members.length), [1])
  assert.deepEqual(packages.filter((p) => p.caseId === ASSUMED_SMALL_CASE_ID).map((p) => p.members[0].barcode), ['C1', 'C2'])
  assert.deepEqual([cases.length, cases[0].dimA, cases[0].dimB, cases[0].dimC], [1, 100, 80, 30])
  assert.equal(new Set(packages.map((p) => p.id)).size, packages.length)
  assert.ok(packages.every((p) => p.id > 0 && p.members.every((m) => m.cabinet && m.drawer)))
  assert.deepEqual(plannerSmallUnits([{ cabinet: 'WS11', drawer: '1', small: [item('C1', '1')], trays: [] }], null), { cases: [], packages: [] })
})

test('averages small hardware over all trays and shares tray volume per item', () => {
  assert.deepEqual(trayEstimate(30, [{ count: 4, volumeMm3: 1000 }, { count: 2, volumeMm3: 3000 }]), { trayCount: 6, averagePerTray: 5, volumePerItemMm3: 10000 / 30 })
  assert.deepEqual(trayEstimate(30, []), { trayCount: 0, averagePerTray: null, volumePerItemMm3: null })
  assert.deepEqual(trayEstimate(0, [{ count: 3, volumeMm3: 1000 }]), { trayCount: 3, averagePerTray: null, volumePerItemMm3: null })
})

test('marks shelves, keeps registered hardware out of the small class and saves trays', async () => {
  const cache = new DatabaseSync(':memory:')
  cache.exec(`
    CREATE TABLE hardware_cases (id INTEGER PRIMARY KEY, name TEXT, box_code TEXT, volume_mm3 REAL);
    INSERT INTO hardware_cases VALUES (1, 'Tray A', 'T1', 2000), (2, 'Tray B', 'T2', 5000);
  `)
  const shelves = {
    'WS10:4': [{ barcode: 'A1', matched: false }, { barcode: 'A2', matched: false }, { barcode: 'A3', matched: false }, { barcode: 'R1', matched: true }],
    'WS10:5': [{ barcode: 'B1', matched: false }],
  }
  const shelfHardware = (cabinet, drawer) => shelves[`${cabinet}:${drawer}`.toUpperCase()] ?? []
  const small = createSmallShelves(cache, shelfHardware)
  const app = express()
  app.use(express.json())
  registerSmallShelves(app, cache, small, shelfHardware)
  const server = app.listen(0)
  const base = `http://127.0.0.1:${server.address().port}/api/small-shelves`
  const send = (method, path, body) => fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  try {
    assert.equal((await send('POST', '', { shelves: [{ cabinet: 'WS99', drawer: '1' }] })).status, 404)
    const created = await send('POST', '', { shelves: [{ cabinet: 'ws10', drawer: '4' }, { cabinet: 'WS10', drawer: '4' }] })
    assert.equal(created.status, 201)
    const [shelf] = await created.json()
    assert.deepEqual([shelf.smallCount, shelf.registeredCount, shelf.averagePerTray], [3, 1, null])

    assert.equal((await send('PUT', '/trays', { cabinet: 'WS10', drawer: '4', trays: [{ caseId: 1, count: 0 }] })).status, 400)
    assert.equal((await send('PUT', '/trays', { cabinet: 'WS10', drawer: '4', trays: [{ caseId: 1, count: 1 }, { caseId: 1, count: 2 }] })).status, 400)
    const saved = await (await send('PUT', '/trays', { cabinet: 'WS10', drawer: '4', trays: [{ caseId: 1, count: 1 }, { caseId: 2, count: 2 }] })).json()
    assert.equal(saved.trayCount, 3)
    assert.equal(saved.averagePerTray, 1)
    assert.equal(saved.volumePerItemMm3, 12000 / 3)

    const members = small.membership()
    assert.deepEqual([...members.keys()].sort(), ['A1', 'A2', 'A3'])
    assert.equal(members.get('A1').smallShelf, 'WS10:4')
    assert.equal(members.get('A1').smallAveragePerTray, 1)

    const detail = await (await fetch(`${base}/shelf?cabinet=WS10&drawer=4`)).json()
    assert.deepEqual(detail.hardware.map((row) => [row.barcode, row.small]), [['A1', true], ['A2', true], ['A3', true], ['R1', false]])

    assert.equal((await send('DELETE', '?cabinet=WS10&drawer=4')).status, 200)
    assert.equal(small.membership().size, 0)
    assert.equal(cache.prepare('SELECT COUNT(*) AS n FROM small_shelf_trays').get().n, 0)

    // One step: picking a shelf and saving its trays marks it; rows of one tray type are added together.
    assert.equal((await send('PUT', '/shelf', { cabinet: 'WS99', drawer: '1', trays: [] })).status, 404)
    assert.equal((await send('PUT', '/shelf', { cabinet: 'WS10', drawer: '5', trays: [{ caseId: 9, count: 1 }] })).status, 400)
    const one = await (await send('PUT', '/shelf', { cabinet: 'ws10', drawer: '5', trays: [{ caseId: 1, count: 1 }, { caseId: 1, count: 2 }] })).json()
    assert.deepEqual([one.cabinet, one.smallCount, one.trayCount, one.trays.length], ['WS10', 1, 3, 1])
    assert.deepEqual(small.plannerShelves(), [{ cabinet: 'WS10', drawer: '5', small: [{ barcode: 'B1', slot: undefined }], trays: [{ caseId: 1, count: 3 }] }])
    const cleared = await (await send('PUT', '/shelf', { cabinet: 'WS10', drawer: '5', trays: [] })).json()
    assert.deepEqual([cleared.trayCount, small.list().length], [0, 1])
  } finally {
    server.close()
  }
})

test('automatic shelves count as small-hardware shelves until saved, and fall back to automatic when unmarked', async () => {
  const cache = new DatabaseSync(':memory:')
  cache.exec(`
    CREATE TABLE hardware_cases (id INTEGER PRIMARY KEY, name TEXT, box_code TEXT, volume_mm3 REAL);
    INSERT INTO hardware_cases VALUES (1, 'Mike', '002', 2000);
  `)
  const shelves = { 'J:3': [{ barcode: 'J1', matched: false }, { barcode: 'J2', matched: true }] }
  const shelfHardware = (cabinet, drawer) => shelves[`${cabinet}:${drawer}`.toUpperCase()] ?? []
  const small = createSmallShelves(cache, shelfHardware, () => [{ cabinet: 'j', drawer: '3' }])
  const app = express()
  app.use(express.json())
  registerSmallShelves(app, cache, small, shelfHardware, () => null, 'J, K, L, O except level 8')
  const server = app.listen(0)
  const base = `http://127.0.0.1:${server.address().port}/api/small-shelves`
  const send = (method, path, body) => fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
  try {
    assert.deepEqual(small.list().map((s) => [s.cabinet, s.drawer, s.auto]), [['J', '3', true]])
    assert.deepEqual([...small.membership().keys()], ['J1'])
    assert.equal((await (await fetch(`${base}/shelf?cabinet=J&drawer=3`)).json()).auto, true)
    assert.equal((await send('DELETE', '?cabinet=J&drawer=3')).status, 409)

    const saved = await (await send('PUT', '/shelf', { cabinet: 'J', drawer: '3', trays: [{ caseId: 1, count: 2 }] })).json()
    assert.deepEqual([saved.auto, saved.trayCount, small.list().length], [false, 2, 1])
    const removed = await (await send('DELETE', '?cabinet=J&drawer=3')).json()
    assert.deepEqual(removed, { removed: true, auto: true })
    assert.deepEqual(small.plannerShelves(), [{ cabinet: 'J', drawer: '3', small: [{ barcode: 'J1', slot: undefined }], trays: [] }])
  } finally {
    server.close()
  }
})
