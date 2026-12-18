export type CaseRelationHardware = {
  id: number
  barcode: string
  type: string
  system: string
  packageCode: string | null
  caseName: string | null
  caseCode: string | null
}

type RelationGroup = {
  tester: string
  caseName: string
  caseCode: string
  hardwareType: string
  packages: Set<string>
  hardware: Set<string>
}

const key = (value: string | null | undefined) => (value ?? '').trim().toUpperCase()
const compare = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

export function summarizeCaseRelations(hardware: readonly CaseRelationHardware[]) {
  const groups = new Map<string, RelationGroup>()
  const cases = new Map<string, Omit<RelationGroup, 'hardwareType'>>()
  const testers = new Map<string, { tester: string, packages: Set<string>, caseTypes: Set<string>, hardware: Set<string>, unidentified: Set<string> }>()
  const allPackages = new Set<string>()
  const allHardware = new Set<string>()
  const unidentified = new Set<string>()

  for (const item of hardware) {
    const tester = item.system.trim()
    const type = item.type.trim()
    const caseName = (item.caseName ?? '').trim()
    const caseCode = (item.caseCode ?? '').trim()
    const packageId = key(item.packageCode)
    const hasCase = Boolean(packageId && (caseName || caseCode))
    const hardwareId = key(item.barcode) || `RECORD:${item.id}`
    const testerKey = key(tester)
    const caseKey = hasCase ? JSON.stringify([key(caseCode), key(caseName)]) : ''
    const groupKey = JSON.stringify([testerKey, caseKey, key(type)])
    const testerCaseKey = JSON.stringify([testerKey, caseKey])

    let testerRow = testers.get(testerKey)
    if (!testerRow) {
      testerRow = { tester, packages: new Set(), caseTypes: new Set(), hardware: new Set(), unidentified: new Set() }
      testers.set(testerKey, testerRow)
    }
    let group = groups.get(groupKey)
    if (!group) {
      group = { tester, caseName: hasCase ? caseName : '', caseCode: hasCase ? caseCode : '', hardwareType: type, packages: new Set(), hardware: new Set() }
      groups.set(groupKey, group)
    }
    let caseRow = cases.get(testerCaseKey)
    if (!caseRow) {
      caseRow = { tester, caseName: hasCase ? caseName : '', caseCode: hasCase ? caseCode : '', packages: new Set(), hardware: new Set() }
      cases.set(testerCaseKey, caseRow)
    }
    testerRow.hardware.add(hardwareId)
    group.hardware.add(hardwareId)
    caseRow.hardware.add(hardwareId)
    allHardware.add(hardwareId)
    if (hasCase) {
      testerRow.packages.add(packageId)
      testerRow.caseTypes.add(caseKey)
      group.packages.add(packageId)
      caseRow.packages.add(packageId)
      allPackages.add(packageId)
    } else {
      testerRow.unidentified.add(hardwareId)
      unidentified.add(hardwareId)
    }
  }

  return {
    hardwareCount: allHardware.size,
    packageCount: allPackages.size,
    unidentifiedCount: unidentified.size,
    testers: [...testers.values()].sort((a, b) => compare(a.tester, b.tester)).map((row) => ({
      tester: row.tester,
      packages: row.packages.size,
      caseTypes: row.caseTypes.size,
      hardware: row.hardware.size,
      unidentified: row.unidentified.size,
    })),
    cases: [...cases.values()].sort((a, b) =>
      compare(a.tester, b.tester) || compare(a.caseCode, b.caseCode) || compare(a.caseName, b.caseName)
    ).map((row) => ({
      tester: row.tester,
      caseName: row.caseName,
      caseCode: row.caseCode,
      packages: row.packages.size,
      hardware: row.hardware.size,
    })),
    rows: [...groups.values()].sort((a, b) =>
      compare(a.tester, b.tester) || compare(a.caseCode, b.caseCode) || compare(a.caseName, b.caseName) || compare(a.hardwareType, b.hardwareType)
    ).map((row) => ({
      tester: row.tester,
      caseName: row.caseName,
      caseCode: row.caseCode,
      hardwareType: row.hardwareType,
      packages: row.packages.size,
      hardware: row.hardware.size,
    })),
  }
}
