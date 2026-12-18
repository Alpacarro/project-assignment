export type SummaryHardware = {
  barcode: string
  name: string
  type: string
  system: string
  cabinet: string
  location: string
}

export type HardwareSummaryFilters = {
  types: string[] | null
  testers: string[] | null
  cabinets: string[] | null
  search: string
}

export const allHardwareSummaryFilters: HardwareSummaryFilters = { types: null, testers: null, cabinets: null, search: '' }

export function isSummaryPresetCabinet(cabinet: string): boolean {
  const value = cabinet.trim().toUpperCase()
  return ['NEW', 'WS', 'J', 'K', 'L', 'O'].includes(value) || /^WS([1-9]|[1-6][0-9]|7[0-4])$/.test(value)
}

export function filterSummaryHardware<T extends SummaryHardware>(hardware: readonly T[], filters: HardwareSummaryFilters): T[] {
  const types = filters.types === null ? null : new Set(filters.types)
  const testers = filters.testers === null ? null : new Set(filters.testers)
  const cabinets = filters.cabinets === null ? null : new Set(filters.cabinets)
  const search = filters.search.trim().toLowerCase()
  return hardware.filter((item) =>
    (types === null || types.has(item.type.trim())) &&
    (testers === null || testers.has(item.system.trim())) &&
    (cabinets === null || cabinets.has(item.cabinet.trim())) &&
    (!search || [item.barcode, item.name, item.type, item.system, item.cabinet, item.location].some((value) => value.toLowerCase().includes(search))))
}

export function summarizeHardware(hardware: readonly SummaryHardware[]) {
  const testers = new Map<string, { tester: string, total: number, types: Set<string> }>()
  const types = new Map<string, { type: string, total: number, testerCounts: Map<string, number> }>()
  let unknownHardwareTypes = 0
  let unknownTesters = 0
  for (const item of hardware) {
    const type = item.type.trim()
    const tester = item.system.trim()
    if (!type) unknownHardwareTypes++
    if (!tester) unknownTesters++
    let testerRow = testers.get(tester)
    if (!testerRow) {
      testerRow = { tester, total: 0, types: new Set() }
      testers.set(tester, testerRow)
    }
    testerRow.total++
    if (type) testerRow.types.add(type)
    let typeRow = types.get(type)
    if (!typeRow) {
      typeRow = { type, total: 0, testerCounts: new Map() }
      types.set(type, typeRow)
    }
    typeRow.total++
    typeRow.testerCounts.set(tester, (typeRow.testerCounts.get(tester) ?? 0) + 1)
  }
  const compare = (a: string, b: string) => a === '' ? (b === '' ? 0 : 1) : b === '' ? -1 : a.localeCompare(b, undefined, { numeric: true })
  return {
    total: hardware.length,
    hardwareTypeCount: [...types.keys()].filter(Boolean).length,
    testerTypeCount: [...testers.keys()].filter(Boolean).length,
    unknownHardwareTypes,
    unknownTesters,
    testers: [...testers.values()].sort((a, b) => compare(a.tester, b.tester)).map((row) => ({ tester: row.tester, total: row.total, hardwareTypeCount: row.types.size })),
    types: [...types.values()].sort((a, b) => compare(a.type, b.type)),
  }
}
