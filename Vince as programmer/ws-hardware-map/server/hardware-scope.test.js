import assert from 'node:assert/strict'
import test from 'node:test'
import { inHardwareScope, isAutoSmallShelf } from './hardware-scope.js'

test('scope is WS1-WS74, J, K, L, O and NEW', () => {
  for (const cabinet of ['WS1', 'ws9', ' WS74 ', 'J', 'k', 'L', 'O', 'NEW', 'new']) assert.equal(inHardwareScope(cabinet), true, cabinet)
  for (const cabinet of ['WS0', 'WS75', 'WS01', 'WS', 'WS+5', 'KGU', 'KGU1', 'BOX', 'NEW T', 'S', '']) assert.equal(inHardwareScope(cabinet), false, cabinet)
})

test('J, K, L, O shelves other than level 8 are automatically small', () => {
  for (const [cabinet, drawer] of [['J', '1'], ['K', '0'], ['L', '9'], ['O', 'O'], ['o', 'o'], ['J', '7F']]) assert.equal(isAutoSmallShelf(cabinet, drawer), true, `${cabinet}:${drawer}`)
  for (const [cabinet, drawer] of [['J', '8'], ['O', '8F'], ['K', '08'], ['J', ''], ['WS10', '1'], ['NEW', '2']]) assert.equal(isAutoSmallShelf(cabinet, drawer), false, `${cabinet}:${drawer}`)
})
