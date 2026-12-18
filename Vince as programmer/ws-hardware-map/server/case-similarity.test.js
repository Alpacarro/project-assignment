import assert from 'node:assert/strict'
import test from 'node:test'
import { caseDimensionDifference } from '../src/case-similarity.ts'

const rectangle = (dimA, dimB, dimC) => ({ shape: 'rectangle', dimA, dimB, dimC })
const cylinder = (dimA, dimC) => ({ shape: 'cylinder', dimA, dimB: null, dimC })

test('similar cases accept inclusive 20mm differences and rotated rectangles', () => {
  assert.equal(caseDimensionDifference(rectangle(100, 200, 300), rectangle(320, 80, 220)), 20)
  assert.equal(caseDimensionDifference(rectangle(100, 200, 300), rectangle(300, 100, 200)), 0)
  assert.equal(caseDimensionDifference(rectangle(100, 200, 300), rectangle(100, 200, 320.01)), null)
  assert.equal(caseDimensionDifference(rectangle(100, 200, 300), rectangle(100, 200, 279.99)), null)
})

test('similar cylinders match diameter and thickness without swapping them', () => {
  assert.equal(caseDimensionDifference(cylinder(100, 30), cylinder(120, 10)), 20)
  assert.equal(caseDimensionDifference(cylinder(100, 30), cylinder(30, 100)), null)
  assert.equal(caseDimensionDifference(cylinder(100, 30), cylinder(121, 30)), null)
  assert.equal(caseDimensionDifference(cylinder(100, 30), rectangle(100, 100, 30)), null)
})

test('invalid or incomplete dimensions never produce a similarity match', () => {
  for (const value of [0, -1, NaN, Infinity, null]) {
    assert.equal(caseDimensionDifference(rectangle(100, value, 300), rectangle(100, 200, 300)), null)
    assert.equal(caseDimensionDifference(cylinder(100, value), cylinder(100, 30)), null)
  }
})
