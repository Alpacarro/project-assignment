import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeCaseRelations } from '../src/case-relations.ts'

const row = (id, barcode, system, type, packageCode, caseCode, caseName) =>
  ({ id, barcode, system, type, packageCode, caseCode, caseName })

test('shared packages count once per relevant tester and type, with unique barcodes', () => {
  const result = summarizeCaseRelations([
    row(1, 'A', 'Tester 1', 'Card', 'P1', 'C1', 'Box'),
    row(2, 'B', 'Tester 1', 'Adapter', 'p1', 'C1', 'Box'),
    row(3, 'C', 'Tester 2', 'Card', 'P1', 'C1', 'Box'),
    row(4, 'a', ' tester 1 ', ' card ', 'p1', 'c1', 'box'),
    row(5, 'D', 'Tester 1', 'Card', 'P2', 'C1', 'Box'),
  ])
  assert.equal(result.packageCount, 2)
  assert.equal(result.hardwareCount, 4)
  assert.deepEqual(result.testers.find((item) => item.tester === 'Tester 1'), {
    tester: 'Tester 1', packages: 2, caseTypes: 1, hardware: 3, unidentified: 0,
  })
  assert.equal(result.rows.find((item) => item.tester === 'Tester 1' && item.hardwareType === 'Card').packages, 2)
  assert.equal(result.rows.find((item) => item.tester === 'Tester 1' && item.hardwareType === 'Adapter').packages, 1)
  assert.equal(result.testers.find((item) => item.tester === 'Tester 2').packages, 1)
  assert.deepEqual(result.cases.find((item) => item.tester === 'Tester 1'), {
    tester: 'Tester 1', caseCode: 'C1', caseName: 'Box', packages: 2, hardware: 3,
  })
})

test('unknown case, tester and hardware type remain visible without inventing case assignments', () => {
  const result = summarizeCaseRelations([
    row(1, 'A', '', '', null, null, null),
    row(2, 'B', '', 'Card', 'P1', null, null),
    row(3, 'C', 'Tester 1', 'Card', 'P2', 'C1', 'Box'),
    row(4, '', 'Tester 1', 'Card', null, null, null),
  ])
  assert.equal(result.packageCount, 1)
  assert.equal(result.hardwareCount, 4)
  assert.equal(result.unidentifiedCount, 3)
  assert.equal(result.testers.find((item) => item.tester === '').unidentified, 2)
  assert.equal(result.rows.find((item) => item.tester === '' && item.hardwareType === 'Card').packages, 0)
  assert.equal(result.rows.find((item) => item.tester === '' && item.hardwareType === '').hardware, 1)
  assert.deepEqual(summarizeCaseRelations([]).rows, [])
})
