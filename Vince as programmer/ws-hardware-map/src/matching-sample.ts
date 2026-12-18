export type SamplingHardware = {
  barcode: string; name: string; type: string; system: string; cabinet: string; drawer: string; slot: string
  packageCode: string | null; packageRole: string | null; caseCode: string | null
}
export type SamplingCaseData = {
  generatedAt: string
  cases: { id: number; shape: string; dimA: number; dimB: number | null; dimC: number }[]
  packages: { id: number; caseId: number | null; lengthMm: number | null; widthMm: number | null; heightMm: number | null
    members: { barcode: string }[] }[]
}
export type RetrievalSnapshot = { version: number; loadedAt: string; periodStart: string; counts: Record<string, number> }
export type SizeBand = 'smaller' | 'larger' | 'unknown'
export type SampleCandidate = {
  id: string; barcode: string; members: string[]; name: string; type: string; system: string
  cabinet: string; drawer: string; slot: string; band: SizeBand; estimatedLitres: number | null
  evidence: string; support: number; lastYear: number | null
}
export type SampleRow = SampleCandidate & { stratum: string; stratumPopulation: number; stratumSample: number; drawProbability: number }
export type SamplePlan = {
  version: 1; seed: string; createdAt: string; requested: number; population: number; thresholdLitres: number | null
  retrievalLoadedAt: string | null; rows: SampleRow[]; warnings: string[]; strataCovered: number; strataTotal: number
}
export const sampleKey = (value: string) => value.trim().toUpperCase()
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
const median = (xs: number[]) => {
  const sorted = xs.slice().sort((a, b) => a - b), mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.sqrt(sorted[mid - 1] * sorted[mid])
}
const groupKey = (type: string, system?: string) => JSON.stringify(system === undefined ? [sampleKey(type)] : [sampleKey(type), sampleKey(system)])

export function buildSamplePopulation(hardware: SamplingHardware[], data: SamplingCaseData, retrieval: RetrievalSnapshot | null) {
  const cases = new Map(data.cases.map(c => [c.id, c]))
  const catalog = data.cases.flatMap(c => {
    const b = c.shape === 'cylinder' ? c.dimA : c.dimB
    return positive(c.dimA) && positive(b) && positive(c.dimC) ? [c.dimA * b * c.dimC / 1e6] : []
  })
  const thresholdLitres = catalog.length ? median(catalog) : null
  const byBarcode = new Map(hardware.map(h => [sampleKey(h.barcode), h]))
  const pairEvidence = new Map<string, Map<number, number>>(), typeEvidence = new Map<string, Map<number, number>>()
  for (const p of data.packages) {
    const raw = [p.lengthMm, p.widthMm, p.heightMm], hasRaw = raw.some(n => n !== null && n !== undefined)
    const c = p.caseId === null ? undefined : cases.get(p.caseId)
    const dims = hasRaw ? raw : c ? [c.dimA, c.shape === 'cylinder' ? c.dimA : c.dimB, c.dimC] : []
    if (dims.length !== 3 || !dims.every(positive)) continue
    const volume = dims.reduce((n, d) => n * d, 1) / 1e6
    const members = p.members.flatMap(m => { const h = byBarcode.get(sampleKey(m.barcode)); return h ? [h] : [] })
    for (const h of members) {
      if (!sampleKey(h.type)) continue
      for (const [map, key] of [[typeEvidence, groupKey(h.type)], [pairEvidence, groupKey(h.type, h.system)]] as const) {
        if (!map.has(key)) map.set(key, new Map())
        map.get(key)!.set(p.id, volume)
      }
    }
  }
  const units = new Map<string, SamplingHardware[]>()
  for (const h of hardware) {
    if (!sampleKey(h.barcode)) continue
    const id = h.packageCode ? `package:${sampleKey(h.packageCode)}` : `barcode:${sampleKey(h.barcode)}`
    if (!units.has(id)) units.set(id, [])
    if (!units.get(id)!.some(m => sampleKey(m.barcode) === sampleKey(h.barcode))) units.get(id)!.push(h)
  }
  const candidates: SampleCandidate[] = []
  for (const [id, members] of units) {
    if (members.some(h => h.caseCode)) continue
    members.sort((a, b) => (a.packageRole === 'primary' ? -1 : b.packageRole === 'primary' ? 1 : sampleKey(a.barcode).localeCompare(sampleKey(b.barcode))))
    const h = members[0]
    const pair = sampleKey(h.type) && sampleKey(h.system) ? pairEvidence.get(groupKey(h.type, h.system)) : undefined
    const type = sampleKey(h.type) ? typeEvidence.get(groupKey(h.type)) : undefined
    const evidence = pair && pair.size >= 3 ? pair : type && type.size >= 3 ? type : null
    const estimatedLitres = evidence ? median([...evidence.values()]) : null
    // Mixed-type packages cannot safely borrow a single member's size estimate.
    const consistent = members.every(m => groupKey(m.type, m.system) === groupKey(h.type, h.system))
    const volume = consistent ? estimatedLitres : null
    const counts = members.map(m => retrieval?.counts[sampleKey(m.barcode)])
    const known = counts.filter((n): n is number => n !== undefined)
    candidates.push({ id, barcode: h.barcode, members: members.map(m => m.barcode), name: h.name, type: h.type, system: h.system,
      cabinet: h.cabinet, drawer: h.drawer, slot: h.slot,
      band: volume !== null && thresholdLitres !== null ? volume <= thresholdLitres ? 'smaller' : 'larger' : 'unknown',
      estimatedLitres: volume, support: consistent ? evidence?.size ?? 0 : 0,
      evidence: !consistent ? 'Unknown: mixed-type/tester package' : evidence ? pair === evidence ? 'Estimated from same type/tester' : 'Estimated from same type' : 'Unknown: fewer than 3 independent measured packages',
      lastYear: known.some(n => n > 0) || known.length === members.length ? known.reduce((n, v) => n + v, 0) : null })
  }
  return { candidates: candidates.sort((a, b) => a.id.localeCompare(b.id)), thresholdLitres }
}

export function seededRandom(seed: string) {
  let state = 2166136261
  for (const c of seed) state = Math.imul(state ^ c.charCodeAt(0), 16777619)
  return () => {
    state += 0x6D2B79F5
    let t = Math.imul(state ^ state >>> 15, 1 | state)
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t)
    return ((t ^ t >>> 14) >>> 0) / 4294967296
  }
}
function shuffle<T>(xs: T[], random: () => number) {
  const result = xs.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]
  }
  return result
}
function allocate(total: number, capacities: number[], desired: number[]) {
  const counts = capacities.map((n, i) => Math.min(n, desired[i]))
  let left = total - counts.reduce((n, v) => n + v, 0)
  while (left > 0) {
    const open = counts.map((n, i) => n < capacities[i] ? i : -1).filter(i => i >= 0)
    if (!open.length) break
    for (const i of open) { if (left-- <= 0) break; counts[i]++ }
  }
  return counts
}

export function generateSample(hardware: SamplingHardware[], data: SamplingCaseData, retrieval: RetrievalSnapshot | null,
  requested: number, seed: string, useRetrieval: boolean, now = new Date()): SamplePlan {
  if (!Number.isInteger(requested) || requested < 1 || requested > 10000) throw new Error('Choose a whole-number sample size from 1 to 10,000.')
  if (!seed.trim()) throw new Error('A random seed is required.')
  if (useRetrieval && !retrieval) throw new Error('Load Retrieval Lookup first, or explicitly turn off retrieval priority.')
  const { candidates, thresholdLitres } = buildSamplePopulation(hardware, data, useRetrieval ? retrieval : null)
  const total = Math.min(requested, candidates.length), unknown = Math.round(total * 0.2)
  const bands: SizeBand[] = ['smaller', 'larger', 'unknown']
  const groups = bands.map(b => candidates.filter(c => c.band === b))
  const desired = [Math.ceil((total - unknown) / 2), Math.floor((total - unknown) / 2), unknown]
  const quotas = allocate(total, groups.map(g => g.length), desired)
  const warnings: string[] = []
  if (total < requested) warnings.push(`Only ${total} unmatched storage units are available; the requested ${requested} cannot be drawn.`)
  if (quotas.some((n, i) => n !== desired[i])) warnings.push('Size-band shortages required quota redistribution. Equal smaller/larger coverage is not currently achievable at this budget.')
  if (!thresholdLitres) warnings.push('No valid case catalog dimensions: every size is unknown.')
  if (useRetrieval && retrieval && now.getTime() - Date.parse(retrieval.loadedAt) > 86400000) warnings.push('Retrieval snapshot is over 24 hours old. Refresh before generating if you need current rolling-year counts.')
  const random = seededRandom(seed), rows: SampleRow[] = []
  let strataTotal = 0, strataCovered = 0
  for (const [bi, band] of bands.entries()) {
    const group = groups[bi], budget = quotas[bi]
    const pools = useRetrieval ? [group.filter(c => (c.lastYear ?? 0) > 0), group.filter(c => !(c.lastYear && c.lastYear > 0))] : [group]
    const recent = useRetrieval ? Math.round(budget * 0.75) : budget
    const budgets = allocate(budget, pools.map(p => p.length), useRetrieval ? [recent, budget - recent] : [budget])
    if (useRetrieval && budgets[0] !== recent) warnings.push(`${band}: insufficient recent/non-recent units; retrieval quota redistributed.`)
    for (const [pi, pool] of pools.entries()) {
      const strata = new Map<string, SampleCandidate[]>()
      for (const c of pool) {
        const stratum = JSON.stringify([band, useRetrieval ? pi === 0 ? 'recent' : 'not-recent-or-unlisted' : 'all',
          sampleKey(c.type), sampleKey(c.system), sampleKey(c.cabinet)])
        if (!strata.has(stratum)) strata.set(stratum, [])
        strata.get(stratum)!.push(c)
      }
      const cells = shuffle([...strata.entries()].sort(([a], [b]) => a.localeCompare(b)), random)
      const cellQuotas = allocate(budgets[pi], cells.map(([, cs]) => cs.length), cells.map(() => 0))
      strataTotal += cells.length
      for (const [ci, [stratum, cs]] of cells.entries()) {
        const n = cellQuotas[ci]
        if (n) strataCovered++
        for (const c of shuffle(cs, random).slice(0, n)) rows.push({ ...c, stratum, stratumPopulation: cs.length,
          stratumSample: n, drawProbability: n / cs.length })
      }
    }
  }
  if (strataCovered < strataTotal) warnings.push(`${strataTotal - strataCovered} type/tester/cabinet/retrieval/size strata have no selected unit. Increase the budget or use another independent campaign for broader coverage.`)
  return { version: 1, seed, createdAt: now.toISOString(), requested, population: candidates.length, thresholdLitres,
    retrievalLoadedAt: useRetrieval ? retrieval!.loadedAt : null, rows: shuffle(rows, random), warnings, strataCovered, strataTotal }
}

export function simpleRandomReference(population: number, error: number) {
  if (population < 1) return 0
  const n0 = 1.96 ** 2 * 0.25 / error ** 2
  return Math.ceil(population * n0 / (population + n0 - 1))
}

export function readSavedSample(text: string): SamplePlan {
  const value = JSON.parse(text)
  const nonnegativeInteger = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0
  const date = (d: unknown) => typeof d === 'string' && Number.isFinite(Date.parse(d))
  if (value?.version !== 1 || typeof value.seed !== 'string' || typeof value.createdAt !== 'string' ||
    !date(value.createdAt) || !nonnegativeInteger(value.population) ||
    !Number.isInteger(value.requested) || value.requested < 1 || value.requested > 10000 ||
    !nonnegativeInteger(value.strataCovered) || !nonnegativeInteger(value.strataTotal) ||
    value.strataCovered > value.strataTotal || !(value.thresholdLitres === null || positive(value.thresholdLitres)) ||
    !(value.retrievalLoadedAt === null || date(value.retrievalLoadedAt)) ||
    !Array.isArray(value.rows) || value.rows.length > value.requested || value.rows.length > value.population ||
    !Array.isArray(value.warnings) || !value.warnings.every((w: unknown) => typeof w === 'string') ||
    value.rows.some((r: SampleRow) => !r || typeof r.barcode !== 'string' || typeof r.id !== 'string' ||
      ![r.name, r.type, r.system, r.cabinet, r.drawer, r.slot, r.stratum, r.evidence].every(s => typeof s === 'string') ||
      !Array.isArray(r.members) || !r.members.length || !r.members.every(m => typeof m === 'string') ||
      !['smaller', 'larger', 'unknown'].includes(r.band) || !positive(r.drawProbability) || r.drawProbability > 1 ||
      !(r.estimatedLitres === null || positive(r.estimatedLitres)) || !nonnegativeInteger(r.support) ||
      !(r.lastYear === null || nonnegativeInteger(r.lastYear)) ||
      !nonnegativeInteger(r.stratumPopulation) || !nonnegativeInteger(r.stratumSample) ||
      r.stratumSample < 1 || r.stratumSample > r.stratumPopulation ||
      r.drawProbability !== r.stratumSample / r.stratumPopulation) ||
    new Set(value.rows.map((r: SampleRow) => r.id)).size !== value.rows.length) {
    throw new Error('The saved matching sample is invalid. Generate a new list to replace it.')
  }
  return value
}
