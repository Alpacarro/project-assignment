import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeLargeCases } from './large-case-analysis.js'

const hw = (barcode, type, system, cabinet, drawer, name = barcode) => ({ barcode, name, type, system, cabinet, drawer })
const pkg = (code, caseName, dimC, members) => ({ code, caseId: caseName, caseName, caseCode: caseName, shape: 'rectangle', dimA: 600, dimB: 100, dimC, members })

test('counts large cases per class, their hardware, attached patterns and unmatched look-alikes on their shelves', () => {
  const hardware = [
    hw('PC1', 'DEDICATED PROBECARD', 'SPEA DOT400', 'WS8', '5'),
    hw('VP1', 'STANDARD VERTICAL PROBECARD', 'SPEA DOT400', 'WS8', '5'),
    hw('PC2', 'DEDICATED PROBECARD', 'TER uFLEX', 'WS5', '5'),
    hw('KEY', 'DEDICATED PROBECARD', 'TER uFLEX', 'WS5', '5'),
    // Unmatched on the WS8/5 shelf of the FUT case: same tester (fits), other tester (type only), no pattern.
    hw('VP2', 'STANDARD VERTICAL PROBECARD', 'SPEA DOT400', 'WS8', '5'),
    hw('VP3', 'STANDARD VERTICAL PROBECARD', 'TER uFLEX', 'WS8', '5'),
    hw('MB1', 'DEDICATED MOTHERBOARD', 'SPEA DOT400', 'WS8', '5'),
    // Not on a shelf with a large case.
    hw('VP4', 'STANDARD VERTICAL PROBECARD', 'SPEA DOT400', 'WS99', '1'),
  ]
  const packages = [
    pkg('P1', 'FUT', 580, [{ barcode: 'pc1', role: 'primary' }, { barcode: 'VP1', role: 'attached' }]),
    pkg('P2', 'PABC', 550, [{ barcode: 'PC2', role: 'primary' }]),
    pkg('P3', 'Key', 180, [{ barcode: 'KEY', role: 'primary' }]),
  ]
  const r = analyzeLargeCases({ hardware, packages })

  assert.deepEqual(r.classes.map((c) => [c.heightClass, c.cases, c.attached]), [[11, 1, 0], [12, 1, 1]])
  assert.deepEqual(r.classes[1].combos[0], { type: 'DEDICATED PROBECARD', tester: 'SPEA DOT400', count: 1, share: 1 })
  assert.equal(r.classes[1].caseTypes[0].examples[0].attached[0].barcode, 'VP1')
  assert.deepEqual(r.totals, { cases: 2, attached: 1, withAttached: 1, links: 1, shelves: 2, unmatched: 3, likelyAttached: 1 })

  assert.equal(r.attached[0].type, 'STANDARD VERTICAL PROBECARD')
  assert.equal(r.attached[0].sameTesterShare, 1)
  assert.equal(r.attached[0].sameShelfShare, 1)
  assert.deepEqual(r.pairs.map((p) => [p.host, p.item, p.count]), [['DEDICATED PROBECARD', 'STANDARD VERTICAL PROBECARD', 1]])

  const vp = r.leftovers.find((l) => l.type === 'STANDARD VERTICAL PROBECARD')
  assert.deepEqual([vp.unmatched, vp.likelyAttached, vp.typeOnly, vp.recordedPrimary, vp.recordedAttached], [2, 1, 1, 0, 1])
  const mb = r.leftovers.find((l) => l.type === 'DEDICATED MOTHERBOARD')
  assert.deepEqual([mb.unmatched, mb.likelyAttached, mb.attachedType], [1, 0, false])
  assert.equal(r.leftovers.some((l) => l.examples.some((e) => e.barcode === 'VP4' || e.barcode === 'KEY')), false)
})
