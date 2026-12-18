export const HEIGHT_CLASS_STEP_MM = 50

export const caseSortOptions = [
  { value: 'code', label: 'Box code' },
  { value: 'height-asc', label: 'Height: shortest first' },
  { value: 'height-desc', label: 'Height: tallest first' },
  { value: 'volume-asc', label: 'Volume: smallest first' },
  { value: 'volume-desc', label: 'Volume: largest first' },
] as const

export type CaseSort = typeof caseSortOptions[number]['value']

type SizedCase = {
  id: number
  boxCode: string
  dimC: number | null
  volumeMm3: number | null
}

function isPositiveMeasurement(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0
}

export function caseHeightClass(heightMm: number | null): number | null {
  return isPositiveMeasurement(heightMm) ? Math.ceil(heightMm / HEIGHT_CLASS_STEP_MM) : null
}

export type CaseHeightCategory = number | 'small' | 'tray' | 'd' | 'cylinder' | null

export const SMALL_MAX_MM = 2 * HEIGHT_CLASS_STEP_MM
export const TRAY_BOX_NAMES = ['Mike', 'Slimjim', 'Cargo'] as const

const trayNames = new Set(TRAY_BOX_NAMES.map((name) => name.toLowerCase()))
export const isTrayBox = (name: string | null | undefined) => trayNames.has(String(name ?? '').trim().toLowerCase())
// A standalone capital D: "D-Box", "D-Tiny", "Micro-D", "DDX", "Jamal-D", but not "Donald" or "Edison".
export const isDCase = (name: string | null | undefined) => /(^|[^A-Za-z])D([^a-z]|$)/.test(String(name ?? ''))

/**
 * Case class, checked in this order: tray box (Mike, Slimjim, Cargo) → D class (name with a standalone D) →
 * Small (height up to 100 mm, H1–H2, cylinders included) → Cylindrical (thicker cylinders) → H3 and above.
 */
export function caseHeightCategory(item: { name?: string | null, shape: 'rectangle' | 'cylinder', dimC: number | null }): CaseHeightCategory {
  if (isTrayBox(item.name)) return 'tray'
  if (isDCase(item.name)) return 'd'
  const heightClass = caseHeightClass(item.dimC)
  if (heightClass === null) return null
  if (heightClass <= 2) return 'small'
  return item.shape === 'cylinder' ? 'cylinder' : heightClass
}

export function heightClassLabel(heightClass: CaseHeightCategory): string {
  if (heightClass === null) return 'Unclassified (missing or invalid height)'
  if (heightClass === 'small') return `Small: H1–H2, up to ${SMALL_MAX_MM} mm (incl. small cylinders)`
  if (heightClass === 'tray') return `Tray box: ${TRAY_BOX_NAMES.join(', ')} (other cases go inside)`
  if (heightClass === 'd') return 'D class: D-series cases'
  if (heightClass === 'cylinder') return `Cylindrical: thickness >${SMALL_MAX_MM} mm`
  const lower = (heightClass - 1) * HEIGHT_CLASS_STEP_MM
  return `H${heightClass}: >${lower} to ${heightClass * HEIGHT_CLASS_STEP_MM} mm`
}

export function sortCaseTypes<T extends SizedCase>(cases: readonly T[], sort: CaseSort): T[] {
  return [...cases].sort((a, b) => {
    if (sort !== 'code') {
      const left = sort.startsWith('height') ? a.dimC : a.volumeMm3
      const right = sort.startsWith('height') ? b.dimC : b.volumeMm3
      const leftValid = isPositiveMeasurement(left)
      const rightValid = isPositiveMeasurement(right)
      if (leftValid !== rightValid) return leftValid ? -1 : 1
      if (leftValid && rightValid && left !== right) {
        return sort.endsWith('desc') ? right - left : left - right
      }
    }
    return a.boxCode.localeCompare(b.boxCode, undefined, { numeric: true }) || a.id - b.id
  })
}

export function groupCasesByHeight<T extends SizedCase & { name?: string | null, shape: 'rectangle' | 'cylinder' }>(cases: readonly T[]): { heightClass: CaseHeightCategory, cases: T[] }[] {
  const groups = new Map<CaseHeightCategory, T[]>()
  for (const item of sortCaseTypes(cases, 'height-asc')) {
    const heightClass = caseHeightCategory(item)
    const group = groups.get(heightClass)
    if (group) group.push(item)
    else groups.set(heightClass, [item])
  }
  // Small first, then H3 upwards, then the shape/name classes, unclassified last.
  const special: Record<string, number> = { small: 0, cylinder: 1e6, d: 1e6 + 1, tray: 1e6 + 2 }
  const rank = (category: CaseHeightCategory) => category === null ? Infinity : typeof category === 'number' ? category : special[category]
  return [...groups].sort(([a], [b]) => rank(a) - rank(b)).map(([heightClass, members]) => ({ heightClass, cases: members }))
}
