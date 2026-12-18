// Cabinets the Hardware Map works with for now: WS1–WS74, J, K, L, O and NEW. Hardware in any other cabinet is
// left out of the website lists, documentation status, analyses and shelf pickers (the inventory table keeps it).

export const SCOPE_LABEL = 'WS1–WS74, J, K, L, O and NEW'
const LETTER_CABINETS = new Set(['J', 'K', 'L', 'O'])
const key = (value) => String(value ?? '').trim().toUpperCase()
// "2F" and "2B" are the front and back of shelf 2.
const physicalLevel = (drawer) => key(drawer).replace(/^0*(\d{1,2})[FB]$/, '$1').replace(/^0+(\d)/, '$1')

export function inHardwareScope(cabinet) {
  const c = key(cabinet)
  if (LETTER_CABINETS.has(c) || c === 'NEW') return true
  const match = /^WS([1-9]\d*)$/.exec(c)
  return !!match && Number(match[1]) <= 74
}

// Level 8 of J, K, L and O is identified hardware; everything else in those cabinets counts as small hardware.
export const AUTO_SMALL_RULE = 'J, K, L, O: every shelf except level 8'

/** True for a J/K/L/O shelf (any drawer value, e.g. "O") other than level 8 (8, 8F, 8B). */
export function isAutoSmallShelf(cabinet, drawer) {
  return LETTER_CABINETS.has(key(cabinet)) && key(drawer) !== '' && physicalLevel(drawer) !== '8'
}
