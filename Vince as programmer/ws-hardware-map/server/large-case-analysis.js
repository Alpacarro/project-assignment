// Large-case analysis for the Documentation status page: how many large cases of each case class are identified,
// which hardware type and tester go into them, which hardware is attached inside them, and which unmatched
// hardware left on their shelves looks like attached hardware.
import { caseHeightCategory, heightClassLabel } from '../src/case-sizing.ts'

// The catalog has no case types between 270 mm (Silver platty) and 493 mm (baby PABC), so "large" starts at H10
// (more than 450 mm tall).
export const LARGE_MIN_CLASS = 10
const EXAMPLES = 3

const key = (value) => String(value ?? '').trim().toUpperCase()
const shelfOf = (row) => (row && key(row.cabinet) && key(row.drawer) ? `${key(row.cabinet)}:${key(row.drawer)}` : null)

export const isLargeClass = (category) => typeof category === 'number' && category >= LARGE_MIN_CLASS

function tally(map, k, n = 1) { map.set(k, (map.get(k) ?? 0) + n) }
const ranked = (map, total) => [...map].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
  .map(([label, count]) => ({ label, count, share: total ? count / total : 0 }))

/**
 * `hardware`: every known hardware (Maxim HWCDB and ADI-only), `{ barcode, name, type, system, cabinet, drawer }`.
 * `packages`: `{ code, caseId, caseName, caseCode, shape, dimA, dimB, dimC, members: [{ barcode, role }] }`.
 * A package is one physical case. Locations are the recorded hardware locations (cabinet:drawer).
 */
export function analyzeLargeCases({ hardware, packages }) {
  const byBarcode = new Map(hardware.map((row) => [key(row.barcode), row]))
  const packed = new Set(packages.flatMap((p) => p.members.map((m) => key(m.barcode))))
  const unknown = { name: '', type: 'Not in inventory', system: 'Unknown', cabinet: '', drawer: '' }
  const describe = (barcode) => ({ barcode, ...(byBarcode.get(key(barcode)) ?? unknown) })

  const large = []
  for (const p of packages) {
    const category = caseHeightCategory({ name: p.caseName, shape: p.shape, dimC: p.dimC })
    if (!isLargeClass(category)) continue
    const primary = p.members.find((m) => m.role === 'primary')
    large.push({ ...p, category, primary: primary ? describe(primary.barcode) : null,
      attached: p.members.filter((m) => m.role === 'attached').map((m) => describe(m.barcode)) })
  }

  // 1 + 2. Cases per class and case type, and the type / tester of the hardware they hold.
  const classes = new Map()
  for (const p of large) {
    let c = classes.get(p.category)
    if (!c) classes.set(p.category, c = { heightClass: p.category, label: heightClassLabel(p.category), cases: 0, hardware: 0, attached: 0,
      caseTypes: new Map(), types: new Map(), testers: new Map(), combos: new Map() })
    c.cases++; c.hardware += 1 + p.attached.length; c.attached += p.attached.length
    let t = c.caseTypes.get(p.caseId)
    if (!t) c.caseTypes.set(p.caseId, t = { caseId: p.caseId, name: p.caseName, code: p.caseCode, dims: [p.dimA, p.dimB, p.dimC], cases: 0,
      attached: 0, types: new Map(), testers: new Map(), examples: [] })
    t.cases++; t.attached += p.attached.length
    const type = p.primary?.type || 'Unknown', tester = p.primary?.system || 'Unknown'
    tally(t.types, type); tally(t.testers, tester); tally(c.types, type); tally(c.testers, tester); tally(c.combos, `${type}\u0000${tester}`)
    // Prefer examples with attached hardware, so the contents of a case are visible.
    t.examples.push({ code: p.code, primary: p.primary, attached: p.attached })
  }
  const classRows = [...classes.values()].sort((a, b) => a.heightClass - b.heightClass).map((c) => ({
    heightClass: c.heightClass, label: c.label, cases: c.cases, hardware: c.hardware, attached: c.attached,
    types: ranked(c.types, c.cases), testers: ranked(c.testers, c.cases),
    combos: ranked(c.combos, c.cases).map(({ label, ...rest }) => { const [type, tester] = label.split('\u0000'); return { type, tester, ...rest } }),
    caseTypes: [...c.caseTypes.values()].sort((a, b) => b.cases - a.cases || String(a.code).localeCompare(String(b.code))).map((t) => ({
      caseId: t.caseId, name: t.name, code: t.code, dims: t.dims, cases: t.cases, attached: t.attached,
      types: ranked(t.types, t.cases), testers: ranked(t.testers, t.cases),
      examples: t.examples.sort((a, b) => b.attached.length - a.attached.length || String(a.code).localeCompare(String(b.code))).slice(0, EXAMPLES),
    })),
  }))

  // 3. Attached hardware recorded in any package, and how it relates to the primary hardware of its case.
  const links = packages.flatMap((p) => {
    const primary = p.members.find((m) => m.role === 'primary')
    const host = primary ? describe(primary.barcode) : null
    const category = caseHeightCategory({ name: p.caseName, shape: p.shape, dimC: p.dimC })
    return p.members.filter((m) => m.role === 'attached').map((m) => ({ host, item: describe(m.barcode), large: isLargeClass(category), caseName: p.caseName }))
  })
  const attachedTypes = new Map()
  const pairs = new Map()
  for (const l of links) {
    let a = attachedTypes.get(l.item.type)
    if (!a) attachedTypes.set(l.item.type, a = { type: l.item.type, links: 0, inLarge: 0, sameTester: 0, sameShelf: 0, hosts: new Map(), testers: new Map(), examples: [] })
    a.links++
    if (l.large) a.inLarge++
    if (l.host && key(l.host.system) === key(l.item.system)) a.sameTester++
    if (l.host && shelfOf(l.host) && shelfOf(l.host) === shelfOf(l.item)) a.sameShelf++
    tally(a.hosts, l.host?.type || 'Unknown'); tally(a.testers, l.item.system || 'Unknown')
    if (a.examples.length < EXAMPLES) a.examples.push({ name: l.item.name, host: l.host?.name ?? '', caseName: l.caseName })
    if (l.host) tally(pairs, `${key(l.host.type)}\u0000${key(l.item.type)}`)
  }
  const attachedRows = [...attachedTypes.values()].sort((a, b) => b.links - a.links || a.type.localeCompare(b.type)).map((a) => ({
    type: a.type, links: a.links, inLarge: a.inLarge, sameTesterShare: a.sameTester / a.links, sameShelfShare: a.sameShelf / a.links,
    hosts: ranked(a.hosts, a.links), testers: ranked(a.testers, a.links), examples: a.examples,
  }))

  // Unmatched hardware still on the shelves that hold large cases. It "fits the attached pattern" when its type
  // has been recorded as attached to the primary type of a large case on the same shelf, with the same tester.
  const hostsByShelf = new Map()
  for (const p of large) {
    const s = shelfOf(p.primary)
    if (!s) continue
    if (!hostsByShelf.has(s)) hostsByShelf.set(s, [])
    hostsByShelf.get(s).push(p)
  }
  const leftovers = new Map()
  const roleCounts = new Map()
  for (const p of packages) for (const m of p.members) {
    const type = describe(m.barcode).type
    if (!roleCounts.has(type)) roleCounts.set(type, { primary: 0, attached: 0 })
    roleCounts.get(type)[m.role === 'attached' ? 'attached' : 'primary']++
  }
  let unmatchedTotal = 0, likelyTotal = 0
  for (const row of hardware) {
    const s = shelfOf(row)
    if (!s || !hostsByShelf.has(s) || packed.has(key(row.barcode))) continue
    unmatchedTotal++
    const hosts = hostsByShelf.get(s).filter((p) => pairs.has(`${key(p.primary.type)}\u0000${key(row.type)}`))
    const likely = hosts.some((p) => key(p.primary.system) === key(row.system))
    if (likely) likelyTotal++
    let g = leftovers.get(row.type)
    if (!g) leftovers.set(row.type, g = { type: row.type, unmatched: 0, likelyAttached: 0, typeOnly: 0, testers: new Map(), shelves: new Set(), examples: [] })
    g.unmatched++
    if (likely) g.likelyAttached++
    else if (hosts.length) g.typeOnly++
    tally(g.testers, row.system || 'Unknown')
    g.shelves.add(s)
    if (g.examples.length < EXAMPLES) g.examples.push({ barcode: row.barcode, name: row.name, shelf: s.replace(':', '/'), likely })
  }
  const leftoverRows = [...leftovers.values()].sort((a, b) => b.unmatched - a.unmatched || a.type.localeCompare(b.type)).map((g) => ({
    type: g.type, unmatched: g.unmatched, likelyAttached: g.likelyAttached, typeOnly: g.typeOnly, attachedType: attachedTypes.has(g.type),
    recordedPrimary: roleCounts.get(g.type)?.primary ?? 0, recordedAttached: roleCounts.get(g.type)?.attached ?? 0,
    shelves: g.shelves.size, testers: ranked(g.testers, g.unmatched), examples: g.examples,
  }))

  return {
    largeMinClass: LARGE_MIN_CLASS,
    totals: { cases: large.length, attached: large.reduce((n, p) => n + p.attached.length, 0), withAttached: large.filter((p) => p.attached.length).length,
      links: links.length, shelves: hostsByShelf.size, unmatched: unmatchedTotal, likelyAttached: likelyTotal },
    classes: classRows,
    attached: attachedRows,
    pairs: ranked(pairs, links.length).map(({ label, ...rest }) => { const [host, item] = label.split('\u0000'); return { host, item, ...rest } }),
    leftovers: leftoverRows,
  }
}
