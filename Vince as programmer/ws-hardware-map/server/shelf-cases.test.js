import assert from 'node:assert/strict'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import express from 'express'
import { isSurveyCabinet, parseShelfLocation, registerShelfCases, shelfCaseUsage } from './shelf-cases.js'

test('survey cabinets are limited to WS1-WS74 and J, K, L, O', () => {
  for (const cabinet of ['WS1', 'WS9', 'WS10', 'WS64', 'WS74', 'J', 'K', 'L', 'O']) assert.equal(isSurveyCabinet(cabinet), true, cabinet)
  for (const cabinet of ['WS0', 'WS75', 'WS01', 'KGU', 'M', 'ws1', '']) assert.equal(isSurveyCabinet(cabinet), false, cabinet)
  assert.deepEqual(parseShelfLocation(' ws12 ', ' 3 '), { cabinet: 'WS12', shelf: '3' })
  assert.throws(() => parseShelfLocation('WS12', '3 F'), /Shelf/)
})

test('shelf case API saves trays with inner cases, replaces, validates and clears', async (t) => {
  const cache = new DatabaseSync(':memory:')
  cache.exec(`CREATE TABLE hardware_cases (id INTEGER PRIMARY KEY, name TEXT, box_code TEXT, shape TEXT,
    dim_a REAL, dim_b REAL, dim_c REAL, volume_mm3 REAL);
    INSERT INTO hardware_cases VALUES (4, 'Mike', '002', 'rectangle', 604, 264, 144, 22963200),
      (5, 'Timothy', '003', 'rectangle', 500, 400, 100, 20000000),
      (41, 'D-Tiny', '040', 'rectangle', 120, 80, 40, 384000),
      (31, 'Slimjim', '029', 'rectangle', 600, 200, 80, 9600000);`)
  const app = express()
  app.use(express.json())
  registerShelfCases(app, cache)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); cache.close() })
  const base = `http://127.0.0.1:${server.address().port}/api/shelf-cases`
  const send = async (path, body, method = 'PUT') => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: response.status, data: response.status === 204 ? null : await response.json() }
  }

  const saved = await send('/ws10/6', {
    completed: true, note: 'checked',
    entries: [
      { caseId: 5, position: 'F' },
      { caseId: 4, position: 'B', contents: [{ caseId: 41 }] },
    ],
  })
  assert.equal(saved.status, 200)
  assert.equal(saved.data.survey.completed, true)
  assert.equal(saved.data.entries.length, 2)
  assert.equal(saved.data.entries[0].quantity, 1, 'omitted quantity is stored as 1')
  assert.equal(saved.data.entries[1].isTray, true)
  assert.equal(saved.data.entries[1].contents[0].caseName, 'D-Tiny')
  assert.equal(saved.data.entries[1].contents[0].quantity, 1)
  assert.equal(shelfCaseUsage(cache, 41), 1)

  const listed = (await send('', undefined, 'GET')).data
  assert.deepEqual(listed.trayCaseNames, ['MIKE', 'SLIMJIM', 'CARGO'])
  assert.equal(listed.entries.length, 2)
  assert.equal(listed.surveys[0].cabinet, 'WS10')

  const replaced = await send('/WS10/6', { entries: [{ caseId: 31, quantity: 1 }] })
  assert.equal(replaced.data.entries.length, 1)
  assert.equal(replaced.data.survey.completed, false)
  assert.equal(shelfCaseUsage(cache, 41), 0)

  for (const [path, body] of [
    ['/KGU/1', { entries: [] }],
    ['/WS10/6', { entries: [{ caseId: 999, quantity: 1 }] }],
    ['/WS10/6', { entries: [{ caseId: 5, quantity: 0 }] }],
    ['/WS10/6', { entries: [{ caseId: 5, quantity: 1, position: 'X' }] }],
    ['/WS10/6', { entries: [{ caseId: 5, quantity: 1, contents: [{ caseId: 41, quantity: 1 }] }] }],
    ['/WS10/6', { entries: [{ caseId: 4, quantity: 1, contents: [{ caseId: 31, quantity: 1 }] }] }],
    ['/WS10/6', { entries: [{ caseId: 5 }, { caseId: 5 }] }],
    ['/WS10/6', { entries: [{ caseId: 4, contents: [{ caseId: 41 }, { caseId: 41 }] }] }],
  ]) assert.equal((await send(path, body)).status, 400, JSON.stringify(body))
  assert.equal((await send('/WS10/7', { entries: [{ caseId: 5, position: 'F' }, { caseId: 5, position: 'B' }] })).status, 200, 'same type may sit front and back')
  assert.equal((await send('/WS10/7', { entries: [{ caseId: 4, contents: [{ caseId: 41 }] }, { caseId: 4, contents: [] }] })).status, 200, 'several trays of one type allowed')
  assert.equal((await send('/WS10/7', undefined, 'DELETE')).status, 204)
  assert.equal((await send('', undefined, 'GET')).data.entries.length, 1, 'invalid saves leave data unchanged')

  assert.equal((await send('/WS10/6', undefined, 'DELETE')).status, 204)
  const cleared = (await send('', undefined, 'GET')).data
  assert.deepEqual([cleared.entries.length, cleared.surveys.length], [0, 0])
})
