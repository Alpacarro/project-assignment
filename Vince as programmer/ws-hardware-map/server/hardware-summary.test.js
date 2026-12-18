import assert from 'node:assert/strict'
import test from 'node:test'
import { allHardwareSummaryFilters, filterSummaryHardware, isSummaryPresetCabinet, summarizeHardware } from '../src/hardware-summary.ts'

const row = (barcode, type, system, cabinet) => ({ barcode, name: `Hardware ${barcode}`, type, system, cabinet, location: 'HARDWARE CONTROL' })
const hardware = [
  row('A', 'PROBE CARD', 'EAGLE ETS88', 'WS1'),
  row('B', 'PROBE CARD', 'EAGLE ETS88', 'J'),
  row('C', 'ALIGNMENT PLATE', 'EAGLE ETS88', 'NEW'),
  row('D', 'PROBE CARD', 'TMT M310', 'K'),
  row('E', 'OTHER', 'EAGLE ETS88', 'NEW T'),
  row('F', 'OTHER', 'TMT M310', 'WS+5'),
]

test('summary counts distinct types separately from records and preserves matrix totals', () => {
  const summary = summarizeHardware(hardware)
  assert.equal(summary.total, 6)
  assert.equal(summary.hardwareTypeCount, 3)
  assert.equal(summary.testerTypeCount, 2)
  assert.deepEqual(summary.testers, [
    { tester: 'EAGLE ETS88', total: 4, hardwareTypeCount: 3 },
    { tester: 'TMT M310', total: 2, hardwareTypeCount: 2 },
  ])
  const probe = summary.types.find((item) => item.type === 'PROBE CARD')
  assert.equal(probe.total, 3)
  assert.equal(probe.testerCounts.get('EAGLE ETS88'), 2)
  assert.equal(probe.testerCounts.get('TMT M310'), 1)
  assert.equal(summary.types.reduce((sum, item) => sum + item.total, 0), summary.total)
  for (const tester of summary.testers) {
    assert.equal(summary.types.reduce((sum, item) => sum + (item.testerCounts.get(tester.tester) ?? 0), 0), tester.total)
  }
})

test('ETS88 plus the requested cabinet preset excludes other testers and near-match cabinets', () => {
  const cabinets = [...new Set(hardware.map((item) => item.cabinet))].filter(isSummaryPresetCabinet)
  const filtered = filterSummaryHardware(hardware, { ...allHardwareSummaryFilters, testers: ['EAGLE ETS88'], cabinets })
  assert.deepEqual(filtered.map((item) => item.barcode), ['A', 'B', 'C'])
  assert.equal(summarizeHardware(filtered).hardwareTypeCount, 2)
  assert.equal(summarizeHardware(filtered).testerTypeCount, 1)
  for (const value of ['NEW', 'WS', 'WS1', 'WS74', 'J', 'K', 'L', 'O']) assert.equal(isSummaryPresetCabinet(value), true)
  for (const value of ['NEW T', 'WS+5', 'WS0', 'WS75', 'WS100', 'J5', 'JA', 'BOX']) assert.equal(isSummaryPresetCabinet(value), false)
})

test('filters OR multiple values within a field and AND across fields, with explicit empty selections', () => {
  const filtered = filterSummaryHardware(hardware, { types: ['PROBE CARD', 'ALIGNMENT PLATE'], testers: ['EAGLE ETS88'], cabinets: ['WS1', 'NEW'], search: 'hardware' })
  assert.deepEqual(filtered.map((item) => item.barcode), ['A', 'C'])
  assert.deepEqual(filterSummaryHardware(hardware, { ...allHardwareSummaryFilters, testers: [] }), [])
  assert.deepEqual(filterSummaryHardware(hardware, { ...allHardwareSummaryFilters, search: ' hArDwArE b ' }).map((item) => item.barcode), ['B'])
  assert.equal(filterSummaryHardware(hardware, allHardwareSummaryFilters).length, hardware.length)
})

test('unknown labels remain counted as records, not invented distinct tester or hardware types', () => {
  const summary = summarizeHardware([row('A', ' PROBE CARD ', ' EAGLE ETS88 ', 'WS1'), row('B', ' ', '', 'WS1'), row('C', 'PROBE CARD', '', 'WS1')])
  assert.equal(summary.total, 3)
  assert.equal(summary.hardwareTypeCount, 1)
  assert.equal(summary.testerTypeCount, 1)
  assert.equal(summary.unknownHardwareTypes, 1)
  assert.equal(summary.unknownTesters, 2)
  assert.equal(summary.testers.find((item) => item.tester === '').total, 2)
  const empty = summarizeHardware([])
  assert.equal(empty.total, 0)
  assert.equal(empty.hardwareTypeCount, 0)
  assert.equal(empty.testerTypeCount, 0)
  assert.deepEqual(empty.types, [])
})
