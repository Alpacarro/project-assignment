import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import express from 'express'
import { parseRetrievalExport, registerSamplingRetrieval } from './sampling-retrieval.js'

test('validates actual rolling-year counts and keeps missing barcodes absent', () => {
  const snapshot = parseRetrievalExport({ hardware: [{ BARCODE: ' a ', retrievals: { last_year: 4, all_time: 999 } }] }, new Date('2026-11-03T08:00:00Z'))
  assert.equal(snapshot.counts.A, 4)
  assert.equal(snapshot.counts.MISSING, undefined)
  assert.equal(snapshot.periodStart, '2025-11-03T08:00:00.000Z')
  for (const invalid of [{}, { hardware: [{}] }, { hardware: [{ BARCODE: 'A', retrievals: { last_year: -1 } }] },
    { hardware: [{ BARCODE: 'A', retrievals: { all_time: 99 } }] }]) assert.throws(() => parseRetrievalExport(invalid))
  assert.throws(() => parseRetrievalExport({ hardware: [
    { BARCODE: 'A', retrievals: { last_year: 1 } }, { BARCODE: 'a', retrievals: { last_year: 2 } },
  ] }), /Conflicting/)
})

test('local retrieval API persists cache, shares concurrent refreshes and retains counts after failure', async t => {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
  let fail = false, calls = 0
  const source = express()
  source.get('/api/hardware/export/data', (_req, res) => {
    calls++
    setTimeout(() => fail ? res.status(503).json({ error: 'Offline' }) : res.json({ hardware: [{ BARCODE: 'A', retrievals: { last_year: 3 } }] }), 30)
  })
  const sourceServer = source.listen(0, '127.0.0.1')
  await new Promise(resolve => sourceServer.once('listening', resolve))
  const app = express()
  registerSamplingRetrieval(app, db, `http://127.0.0.1:${sourceServer.address().port}`)
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  t.after(() => { server.close(); sourceServer.close(); db.close() })
  const url = `http://127.0.0.1:${server.address().port}/api/sampling/retrieval`
  assert.deepEqual(await (await fetch(url)).json(), { snapshot: null })
  const results = await Promise.all([fetch(`${url}/refresh`, { method: 'POST' }), fetch(`${url}/refresh`, { method: 'POST' })])
  assert.ok(results.every(r => r.ok)); assert.equal(calls, 1)
  const saved = await (await fetch(url)).json()
  assert.equal(saved.snapshot.counts.A, 3)
  fail = true
  const failure = await fetch(`${url}/refresh`, { method: 'POST' })
  assert.equal(failure.status, 502)
  assert.match((await failure.json()).error, /retained/)
  assert.deepEqual(await (await fetch(url)).json(), saved)
  assert.equal(JSON.parse(db.prepare('SELECT value FROM metadata').get().value).counts.A, 3)
})
