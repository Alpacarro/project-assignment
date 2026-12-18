import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { buildSamplePopulation, generateSample, readSavedSample, sampleKey, simpleRandomReference,
  type RetrievalSnapshot, type SamplePlan, type SamplingCaseData, type SamplingHardware } from './matching-sample'

const storageKey = 'ws-hardware-matching-sample-v1'
async function getJson<T>(url: string, method = 'GET'): Promise<T> {
  const response = await fetch(url, { method })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error ?? `Unable to load ${url}: HTTP ${response.status}`)
  return body
}
const message = (error: unknown) => error instanceof Error ? error.message : 'Unable to update matching sample.'
const bandTitle = { smaller: 'Estimated smaller', larger: 'Estimated larger', unknown: 'Unknown size' }

export function MatchingSamplePage({ hardware, inventoryReady, inventoryError, reloadSnapshot }: {
  hardware: SamplingHardware[]; inventoryReady: boolean; inventoryError: string | null; reloadSnapshot: () => Promise<void>
}) {
  const [saved] = useState(() => {
    try {
      const text = localStorage.getItem(storageKey)
      return { plan: text ? readSavedSample(text) : null, error: null }
    } catch (e) { return { plan: null, error: message(e) } }
  })
  const [data, setData] = useState<SamplingCaseData | null>(null)
  const [retrieval, setRetrieval] = useState<RetrievalSnapshot | null>(null)
  const [plan, setPlan] = useState<SamplePlan | null>(saved.plan)
  const [budget, setBudget] = useState(saved.plan?.requested ?? 1000)
  const [seed, setSeed] = useState<string>(() => saved.plan?.seed ?? crypto.randomUUID())
  const [priority, setPriority] = useState(saved.plan ? !!saved.plan.retrievalLoadedAt : true)
  const [error, setError] = useState<string | null>(null)
  const [storageError, setStorageError] = useState<string | null>(saved.error)
  const [busy, setBusy] = useState(false)
  const [loadingRetrieval, setLoadingRetrieval] = useState(false)
  const [query, setQuery] = useState('')
  const [pendingOnly, setPendingOnly] = useState(true)
  const [page, setPage] = useState(1)

  useEffect(() => {
    let active = true
    Promise.all([getJson<SamplingCaseData>('/api/planner/case-data'), getJson<{ snapshot: RetrievalSnapshot | null }>('/api/sampling/retrieval')])
      .then(([cases, counts]) => { if (active) { setData(cases); setRetrieval(counts.snapshot) } })
      .catch(e => { if (active) setError(message(e)) })
    return () => { active = false }
  }, [])

  async function loadRetrieval() {
    setLoadingRetrieval(true); setError(null)
    try {
      const result = await getJson<{ snapshot: RetrievalSnapshot }>('/api/sampling/retrieval/refresh', 'POST')
      setRetrieval(result.snapshot)
    } catch (e) { setError(message(e)) }
    finally { setLoadingRetrieval(false) }
  }
  async function refreshProgress() {
    setBusy(true); setError(null)
    try {
      await reloadSnapshot()
      setData(await getJson<SamplingCaseData>('/api/planner/case-data'))
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  async function generate() {
    setBusy(true); setError(null)
    try {
      const [inventory, cases, counts] = await Promise.all([
        getJson<{ hardware: SamplingHardware[] }>('/api/inventory'), getJson<SamplingCaseData>('/api/planner/case-data'),
        getJson<{ snapshot: RetrievalSnapshot | null }>('/api/sampling/retrieval'),
      ])
      const next = generateSample(inventory.hardware, cases, counts.snapshot, budget, seed, priority)
      localStorage.setItem(storageKey, JSON.stringify(next))
      setStorageError(null); setData(cases); setRetrieval(counts.snapshot); setPlan(next); setPage(1)
      await reloadSnapshot()
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }
  const current = useMemo(() => new Map(hardware.map(h => [sampleKey(h.barcode), h])), [hardware])
  const progress = (members: string[]) => !inventoryReady ? 'Loading inventory' : members.some(b => !current.has(sampleKey(b))) ? 'Not in current inventory'
    : members.every(b => !!current.get(sampleKey(b))?.caseCode) ? 'Matched' : 'To match'
  const population = useMemo(() => data && inventoryReady ? buildSamplePopulation(hardware, data, retrieval) : null, [hardware, data, retrieval, inventoryReady])
  const rows = plan?.rows ?? []
  const completed = rows.filter(r => progress(r.members) === 'Matched').length
  const missing = rows.filter(r => progress(r.members) === 'Not in current inventory').length
  const visible = rows.filter(r => (!pendingOnly || progress(r.members) === 'To match') &&
    `${r.barcode} ${r.name} ${r.type} ${r.system} ${r.cabinet} ${r.band}`.toLowerCase().includes(query.toLowerCase()))
  const pages = Math.max(1, Math.ceil(visible.length / 50)), pageIndex = Math.min(page, pages)
  function exportCsv() {
    if (!plan) return
    const header = ['order', 'barcode', 'name', 'type', 'tester', 'cabinet_at_draw', 'drawer_at_draw', 'slot_at_draw', 'size_band',
      'estimated_litres', 'size_evidence', 'independent_packages', 'last_year_retrievals_at_draw', 'progress', 'members', 'seed',
      'campaign_created', 'retrieval_snapshot', 'stratum', 'stratum_population', 'stratum_sample', 'conditional_draw_probability']
    const content = [header, ...plan.rows.map((r, i) => [i + 1, r.barcode, r.name, r.type, r.system, r.cabinet, r.drawer, r.slot,
      r.band, r.estimatedLitres, r.evidence, r.support, r.lastYear, progress(r.members), r.members.join(';'), plan.seed, plan.createdAt,
      plan.retrievalLoadedAt, r.stratum, r.stratumPopulation, r.stratumSample, r.drawProbability])]
    // Prefix formula-like strings so spreadsheet software treats inventory text as text.
    const quote = (v: unknown) => `"${String(v ?? '').replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""')}"`
    const url = URL.createObjectURL(new Blob(['\uFEFF', content.map(row => row.map(quote).join(',')).join('\r\n')], { type: 'text/csv' }))
    const a = document.createElement('a'); a.href = url; a.download = 'hardware-matching-sample.csv'; a.click(); URL.revokeObjectURL(url)
  }
  return <div className="page sampling-page">
    <div className="page-heading"><div><Link to="/">Back to home</Link><h1>Matching sample</h1></div>
      <button className="secondary-button" disabled={busy} onClick={() => void refreshProgress()}>Refresh matching progress</button></div>
    <p>Match a manageable, randomized subset before estimating the rest. No case assignments or planner locations are changed by sampling.</p>
    {error && <div className="notice error" role="alert">{error}</div>}
    {inventoryError && <div className="notice error" role="alert">{inventoryError} Refresh matching progress to retry.</div>}
    {storageError && <div className="notice error" role="alert">{storageError} Your old list has not been overwritten.</div>}
    <section className="sampling-card" aria-label="Sample controls">
      <h2>1. Choose your matching budget</h2>
      <div className="sampling-controls">
        <label>Number of storage units<input type="number" min="1" max="10000" value={budget} onChange={e => setBudget(Number(e.target.value))} /></label>
        <label>Random seed<input value={seed} onChange={e => setSeed(e.target.value)} /></label>
        <button className="secondary-button" onClick={() => setSeed(crypto.randomUUID())}>New random seed</button>
      </div>
      <p>Target allocation: <b>40% estimated smaller, 40% estimated larger, 20% unknown size</b>. Unavailable quotas are redistributed, with warnings.</p>
      <label><input type="checkbox" checked={priority} onChange={e => setPriority(e.target.checked)} /> Prioritize hardware retrieved in the rolling last 12 months</label>
      <p>Within each size band, aim for 75% with at least one retrieval and 25% without recent evidence. This is not simply a hottest-item list: selection remains random within type/tester/cabinet groups.</p>
      <button className="secondary-button" disabled={loadingRetrieval || busy} onClick={() => void loadRetrieval()}>{loadingRetrieval ? 'Reading Retrieval Lookup (may take several minutes)...' : 'Load / refresh Retrieval Lookup'}</button>
      <p>{retrieval ? `Counts read ${new Date(retrieval.loadedAt).toLocaleString()}; rolling-year cutoff approximately ${new Date(retrieval.periodStart).toLocaleDateString()}. Stored counts do not roll forward until refreshed.` : 'No retrieval snapshot loaded. Load it first, or explicitly turn off retrieval priority.'}
        {' '}Source log synchronization may lag; an absent record is unknown, not evidence of no use. A failed refresh never substitutes invented zero counts.</p>
      {population && <p>Current unmatched units: <b>{population.candidates.length.toLocaleString()}</b>.
        {' '}{(['smaller', 'larger', 'unknown'] as const).map(b => `${bandTitle[b]}: ${population.candidates.filter(c => c.band === b).length.toLocaleString()}`).join(' | ')}</p>}
      <button disabled={busy || loadingRetrieval || !data} onClick={() => void generate()}>{busy ? 'Working...' : plan ? 'Replace list with a new draw' : 'Generate matching list'}</button>
      <p className="muted">The saved list stays fixed as you match hardware. Replacing it removes the previous campaign from this browser; export first if you need to keep it. Same seed + same data/settings gives the same draw.</p>
    </section>
    <details className="sampling-card"><summary>Statistical method, equations and limitations</summary>
      <p><b>Disproportionate stratified random sampling:</b> balance provisional size bands, then recent-use groups, then spread the budget evenly over type × tester × cabinet strata. Small strata stop receiving slots when exhausted. Strata order is seeded-random, so tiny budgets do not always choose alphabetically first groups. Draw without replacement within each stratum using a seeded Fisher-Yates shuffle; randomize final work order.</p>
      <p><b>Size proxy:</b> split at the median catalog envelope volume (each case type gets one vote; geometric midpoint for an even catalog).
        {' '}V = a × b × h / 1,000,000 litres; cylinder storage envelope = diameter² × height, not fluid volume.
        For an unmatched unit use the median envelope of at least 3 independent measured packages of its type/tester, otherwise its type.
        Shared package members never count as independent evidence. Missing or partial dimensions are not repaired silently.
        Mixed-type/tester packages and insufficient evidence remain unknown. The split is a sampling balance, not a proven natural size boundary.</p>
      <p><b>Reference budget only:</b> n₀ = 1.96² × 0.5 × (1 − 0.5) / e²; n = ceil(N × n₀ / (N + n₀ − 1)).
        N is unmatched-unit population, e an absolute proportion margin, 1.96 the normal 95% multiplier, and 0.5 the conservative unknown proportion.
        For the current N, simple-random benchmarks are ±5%: {simpleRandomReference(population?.candidates.length ?? 0, 0.05)},
        {' '}±3%: {simpleRandomReference(population?.candidates.length ?? 0, 0.03)},
        {' '}±2%: {simpleRandomReference(population?.candidates.length ?? 0, 0.02)}.</p>
      <p><b>These confidence margins do not apply to this balanced checklist</b>, individual sizes, mean volume, cabinet capacity or every subgroup.
        Equal-band/coverage allocation deliberately oversamples rare groups. Conditional draw probability within a funded stratum is nₕ/Nₕ (selected units / eligible units).
        Unfunded strata have zero coverage; do not extrapolate raw percentages to the inventory. Existing matches were not a random sample and can bias size proxies.
        After each batch, compare measured size distributions and variation within groups before deciding whether more matching is needed. No fixed budget guarantees that all box types have been discovered.</p>
    </details>
    {plan && <section className="sampling-card">
      <h2>2. Saved matching checklist</h2>
      {!inventoryReady ? <p>Loading inventory before checking matching progress...</p> : <p><b>{rows.length.toLocaleString()}</b> selected of {plan.population.toLocaleString()} eligible units at draw time;
        {' '}<b>{completed}</b> matched; <b>{rows.length - completed - missing}</b> to match; {missing} no longer in inventory.
        {' '}{plan.strataCovered}/{plan.strataTotal} strata covered.</p>}
      <p>Created {new Date(plan.createdAt).toLocaleString()} | Seed: {plan.seed} |
        {' '}Size split at draw: {plan.thresholdLitres?.toFixed(3) ?? 'unknown'} L |
        {' '}Retrieval snapshot at draw: {plan.retrievalLoadedAt ? new Date(plan.retrievalLoadedAt).toLocaleString() : 'priority off'}.</p>
      <p>{(['smaller', 'larger', 'unknown'] as const).map(b => `${bandTitle[b]}: ${rows.filter(r => r.band === b).length}`).join(' | ')}
        {' '}| Recent-use units: {rows.filter(r => (r.lastYear ?? 0) > 0).length}</p>
      {plan.warnings.map(w => <p className="sampling-warning" key={w}>{w}</p>)}
      <div className="sampling-controls"><label>Search list<input value={query} onChange={e => { setQuery(e.target.value); setPage(1) }} /></label>
        <label><input type="checkbox" checked={pendingOnly} onChange={e => { setPendingOnly(e.target.checked); setPage(1) }} /> To match only</label>
        <button className="secondary-button" disabled={!inventoryReady} onClick={exportCsv}>Export full sample CSV</button></div>
      <div className="table-scroll"><table><thead><tr><th>Order</th><th>Barcode / match</th><th>Hardware</th><th>Type / tester</th><th>Current location</th><th>Size proxy</th><th>Last-year retrievals</th><th>Progress</th></tr></thead><tbody>
        {visible.slice((pageIndex - 1) * 50, pageIndex * 50).map(r => {
          const h = current.get(sampleKey(r.barcode))
          return <tr key={r.id}><td>{rows.indexOf(r) + 1}</td><td><Link to={`/add-hardware?barcode=${encodeURIComponent(r.barcode)}`}>{r.barcode}</Link><br />{r.members.length} barcode(s)</td>
            <td>{r.name}</td><td>{r.type}<br />{r.system}</td><td>{h ? `${h.cabinet} / ${h.drawer} / ${h.slot}` : 'No longer in inventory'}</td>
            <td>{bandTitle[r.band]}{r.estimatedLitres !== null && <> ({r.estimatedLitres.toFixed(3)} L)</>}<br />{r.evidence}; n = {r.support}</td>
            <td>{r.lastYear === null ? 'Not in retrieval snapshot / priority off' : r.lastYear}</td><td>{progress(r.members)}</td></tr>
        })}
      </tbody></table></div>
      <div className="sampling-controls"><button className="secondary-button" disabled={pageIndex <= 1} onClick={() => setPage(pageIndex - 1)}>Previous</button>
        <span>Page {pageIndex} of {pages} · {visible.length} matching rows</span><button className="secondary-button" disabled={pageIndex >= pages} onClick={() => setPage(pageIndex + 1)}>Next</button></div>
      <p>List is saved in this browser on this website address. Export CSV for a portable copy. Refresh matching progress after saving case links; completed rows are not silently replaced.</p>
    </section>}
  </div>
}
