import assert from 'node:assert/strict'
import test from 'node:test'
import { buildSamplePopulation, generateSample, readSavedSample, simpleRandomReference } from '../src/matching-sample.ts'

const now = new Date('2026-11-03T08:30:00Z')
const hardware = (barcode, type = 'BOARD', system = 'TMT', cabinet = 'WS1') => ({
  barcode, type, system, cabinet, drawer: '1', slot: '1', name: `${type}/BOARD`,
  packageCode: null, packageRole: null, caseCode: null,
})
const catalog = [
  { id: 1, shape: 'rectangle', dimA: 100, dimB: 100, dimC: 100 },
  { id: 2, shape: 'rectangle', dimA: 1000, dimB: 1000, dimC: 1000 },
]
function fixtures() {
  const items = [], packages = [], counts = {}
  for (const [type, caseId] of [['SMALL', 1], ['BIG', 2]]) {
    for (let i = 0; i < 3; i++) {
      const h = hardware(`${type}-KNOWN-${i}`, type)
      h.packageCode = h.barcode; h.packageRole = 'primary'; h.caseCode = String(caseId)
      items.push(h)
      packages.push({ id: packages.length + 1, caseId, members: [{ barcode: h.barcode }] })
    }
  }
  for (const type of ['SMALL', 'BIG', 'UNKNOWN']) for (let i = 0; i < 100; i++) {
    const h = hardware(`${type}-${i}`, type, 'TMT', `WS${i % 5 + 1}`)
    items.push(h); counts[h.barcode] = i % 2 ? 10 : 0
  }
  return { items, data: { generatedAt: now.toISOString(), cases: catalog, packages },
    retrieval: { version: 1, loadedAt: now.toISOString(), periodStart: '2025-11-03T08:30:00Z', counts } }
}

test('exact budget, equal predicted sizes, unknown reserve and recent-use quota; unique selected units', () => {
  const { items, data, retrieval } = fixtures()
  const plan = generateSample(items, data, retrieval, 100, 'repeatable', true, now)
  assert.equal(plan.rows.length, 100)
  assert.equal(new Set(plan.rows.map(r => r.id)).size, 100)
  assert.deepEqual(['smaller', 'larger', 'unknown'].map(b => plan.rows.filter(r => r.band === b).length), [40, 40, 20])
  assert.equal(plan.rows.filter(r => r.lastYear > 0).length, 75)
  assert.ok(plan.rows.every(r => !r.barcode.includes('-KNOWN-')))
  assert.ok(plan.rows.every(r => r.drawProbability === r.stratumSample / r.stratumPopulation))
  assert.equal(plan.strataCovered, plan.strataTotal)
})

test('draws are repeatable, order independent, seed-sensitive, and never mutate input', () => {
  const { items, data, retrieval } = fixtures(), before = JSON.stringify({ items, data, retrieval })
  const a = generateSample(items, data, retrieval, 100, 'alpha', true, now)
  const b = generateSample(items.toReversed(), data, retrieval, 100, 'alpha', true, now)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a.rows, generateSample(items, data, retrieval, 100, 'beta', true, now).rows)
  assert.equal(JSON.stringify({ items, data, retrieval }), before)
  assert.deepEqual(readSavedSample(JSON.stringify(a)), a)
})

test('evidence counts independent packages, falls back to type, and never learns from partial measurements', () => {
  const { items, data } = fixtures()
  const h = hardware('NEW', 'SMALL', 'OTHER')
  let c = buildSamplePopulation([...items, h], data, null).candidates.find(c => c.barcode === 'NEW')
  assert.equal(c.support, 3); assert.equal(c.band, 'smaller'); assert.equal(c.evidence, 'Estimated from same type')
  data.packages[0].lengthMm = 1
  c = buildSamplePopulation([...items, h], data, null).candidates.find(c => c.barcode === 'NEW')
  assert.equal(c.band, 'unknown'); assert.equal(c.support, 0)
  data.packages[0].lengthMm = null
  data.packages = data.packages.slice(0, 1)
  for (let i = 0; i < 10; i++) {
    const h = hardware(`DUP-${i}`, 'SMALL'); h.packageCode = 'SHARED'; h.caseCode = '1'; items.push(h)
    data.packages[0].members.push({ barcode: h.barcode })
  }
  assert.equal(buildSamplePopulation(items, data, null).candidates.find(c => c.type === 'SMALL').band, 'unknown')
})

test('shared unmatched packages appear once, mixed members stay unknown and matched packages are excluded', () => {
  const { items, data, retrieval } = fixtures()
  const a = hardware('SHARED-A', 'SMALL'), b = hardware('SHARED-B', 'BIG')
  a.packageCode = b.packageCode = 'HWP-X'; b.packageRole = 'primary'
  retrieval.counts['SHARED-A'] = 1; retrieval.counts['SHARED-B'] = 3
  let candidates = buildSamplePopulation([...items, a, b], data, retrieval).candidates
  const c = candidates.find(c => c.id === 'package:HWP-X')
  assert.equal(c.members.length, 2); assert.equal(c.barcode, 'SHARED-B')
  assert.equal(c.band, 'unknown'); assert.equal(c.lastYear, 4)
  delete retrieval.counts['SHARED-A']; retrieval.counts['SHARED-B'] = 0
  assert.equal(buildSamplePopulation([...items, a, b], data, retrieval).candidates.find(c => c.id === 'package:HWP-X').lastYear, null)
  b.caseCode = '1'
  candidates = buildSamplePopulation([...items, a, b], data, retrieval).candidates
  assert.ok(!candidates.some(c => c.id === 'package:HWP-X'))
})

test('all unknown, scarcity, tiny and exhausted populations produce exact feasible counts with explicit warnings', () => {
  const { items, data } = fixtures()
  for (const n of [1, 2, 3, 5, 400]) {
    const plan = generateSample(items, { ...data, cases: [], packages: [] }, null, n, 'tiny', false, now)
    assert.equal(plan.rows.length, Math.min(n, items.length - 6))
    assert.ok(plan.rows.every(r => r.band === 'unknown' && r.lastYear === null))
    assert.ok(plan.warnings.length > 0)
  }
  assert.equal(generateSample([], data, null, 100, 'empty', false, now).rows.length, 0)
})

test('unknown retrieval matches are not silently zeroed and stale snapshots are marked', () => {
  const { items, data, retrieval } = fixtures()
  delete retrieval.counts['SMALL-0']
  const c = buildSamplePopulation(items, data, retrieval).candidates.find(c => c.barcode === 'SMALL-0')
  assert.equal(c.lastYear, null)
  retrieval.loadedAt = '2026-10-01T00:00:00Z'
  assert.ok(generateSample(items, data, retrieval, 100, 'a', true, now).warnings.some(w => w.includes('24 hours')))
  assert.throws(() => generateSample(items, data, null, 100, 'a', true, now), /Load Retrieval/)
})

test('invalid input and corrupted saved samples fail explicitly; SRS finite-population references are correct', () => {
  const { items, data } = fixtures()
  for (const n of [0, -1, 1.5, 10001, NaN]) assert.throws(() => generateSample(items, data, null, n, 'a', false, now))
  assert.throws(() => generateSample(items, data, null, 10, ' ', false, now))
  assert.throws(() => readSavedSample('{}'))
  const saved = generateSample(items, data, null, 10, 'a', false, now)
  saved.rows[0].estimatedLitres = undefined
  assert.throws(() => readSavedSample(JSON.stringify(saved)))
  assert.equal(simpleRandomReference(20000, 0.05), 377)
  assert.equal(simpleRandomReference(0, 0.05), 0)
})

test('within-stratum random draws do not repeatedly pick the same alphabetical subset', () => {
  const items = Array.from({ length: 10 }, (_, i) => hardware(`B${i}`))
  const data = { generatedAt: now.toISOString(), cases: catalog, packages: [] }
  const hits = new Map(items.map(h => [h.barcode, 0]))
  for (let seed = 0; seed < 1000; seed++) {
    const plan = generateSample(items, data, null, 2, String(seed), false, now)
    for (const r of plan.rows) hits.set(r.barcode, hits.get(r.barcode) + 1)
  }
  assert.ok([...hits.values()].every(n => n > 150 && n < 250), JSON.stringify([...hits]))
})
