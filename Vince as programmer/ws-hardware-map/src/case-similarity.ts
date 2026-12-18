type CaseDimensions = {
  shape: 'rectangle' | 'cylinder'
  dimA: number
  dimB: number | null
  dimC: number
}

export function caseDimensionDifference(left: CaseDimensions, right: CaseDimensions): number | null {
  if (left.shape !== right.shape) return null
  const dimensions = (item: CaseDimensions) => item.shape === 'rectangle'
    ? [item.dimA, item.dimB, item.dimC]
    : [item.dimA, item.dimC]
  const a = dimensions(left)
  const b = dimensions(right)
  if (![...a, ...b].every((value) => value !== null && Number.isFinite(value) && value > 0)) return null
  const validA = a.filter((value): value is number => value !== null)
  const validB = b.filter((value): value is number => value !== null)
  if (left.shape === 'rectangle') {
    validA.sort((x, y) => x - y)
    validB.sort((x, y) => x - y)
  }
  const differences = validA.map((value, index) => Math.abs(value - validB[index]))
  return differences.every((difference) => difference <= 20) ? Math.max(...differences) : null
}
