import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Boxes, CheckCircle2, Plus, Save, Trash } from 'lucide-react'

type ShelfSurveyHardware = { cabinet: string; drawer: string; caseName: string | null; trayCaseName: string | null }
type SurveyCase = { id: number; name: string; boxCode: string; shape: 'rectangle' | 'cylinder'; dimA: number; dimB: number | null; dimC: number; volumeMm3: number }
type Position = '' | 'F' | 'B'
type InnerEntry = { caseId: number; caseName: string; caseCode: string; quantity: number; note: string; volumeMm3: number }
type ShelfEntry = InnerEntry & { id: number; cabinet: string; shelf: string; position: Position; isTray: boolean; contents: InnerEntry[] }
type Survey = { cabinet: string; shelf: string; completed: boolean; note: string; updatedAt: string }
type ShelfData = { trayCaseNames: string[]; surveys: Survey[]; entries: ShelfEntry[] }
type DraftInner = { key: string; caseId: number; quantity: number }
type DraftEntry = DraftInner & { position: Position; note: string; contents: DraftInner[] }

const surveyCabinets = [...Array.from({ length: 74 }, (_, index) => `WS${index + 1}`), 'J', 'K', 'L', 'O']
const surveyCabinetSet = new Set(surveyCabinets)
const shelfKeyPattern = /^[A-Z0-9:-]{1,12}$/
const smallTrayCaseNames = ['D-TINY', 'MICRO-D', 'DDX']
const positionLabel: Record<Position, string> = { '': 'Whole shelf', F: 'Front', B: 'Back' }
const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Unable to update shelf cases.'
const newKey = () => crypto.randomUUID()

/** Inventory drawers such as 6F/6B are the front and back of one physical shelf 6. */
function physicalShelf(drawer: string) {
  const value = drawer.trim().toUpperCase()
  const match = /^(\d+)([FB])$/.exec(value)
  return match ? { shelf: match[1], side: match[2] as Position } : { shelf: value, side: '' as Position }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = response.status === 204 ? null : await response.json()
  if (!response.ok) throw new Error(body?.error ?? `Request failed: HTTP ${response.status}`)
  return body as T
}

function useShelfData() {
  const [data, setData] = useState<ShelfData | null>(null)
  const [cases, setCases] = useState<SurveyCase[]>([])
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let active = true
    Promise.all([requestJson<ShelfData>('/api/shelf-cases'), requestJson<SurveyCase[]>('/api/cases')])
      .then(([shelfData, caseList]) => { if (active) { setData(shelfData); setCases(caseList); setError(null) } })
      .catch((reason) => { if (active) setError(errorText(reason)) })
    return () => { active = false }
  }, [version])
  return { data, cases, error, reload: () => setVersion((value) => value + 1) }
}

type ShelfInfo = { shelf: string; sides: Set<Position>; hardware: number; survey: Survey | undefined; entries: ShelfEntry[]; manual: boolean }

function buildShelves(cabinet: string, hardware: ShelfSurveyHardware[], data: ShelfData | null, extra: string[] = []) {
  const shelves = new Map<string, ShelfInfo>()
  const ensure = (shelf: string, manual = false) => {
    if (!shelfKeyPattern.test(shelf)) return null
    let info = shelves.get(shelf)
    if (!info) { info = { shelf, sides: new Set(), hardware: 0, survey: undefined, entries: [], manual }; shelves.set(shelf, info) }
    return info
  }
  for (const item of hardware) {
    if (item.cabinet.trim().toUpperCase() !== cabinet) continue
    const { shelf, side } = physicalShelf(item.drawer)
    const info = ensure(shelf)
    if (!info) continue
    info.hardware += 1
    if (side) info.sides.add(side)
  }
  for (const survey of data?.surveys ?? []) if (survey.cabinet === cabinet) { const info = ensure(survey.shelf, true); if (info) info.survey = survey }
  for (const entry of data?.entries ?? []) if (entry.cabinet === cabinet) ensure(entry.shelf, true)?.entries.push(entry)
  for (const shelf of extra) ensure(shelf, true)
  return [...shelves.values()].sort((a, b) => byNumber(a.shelf, b.shelf))
}

function caseLabel(item: SurveyCase) {
  const size = item.shape === 'rectangle' ? `${item.dimA}×${item.dimB}×${item.dimC}` : `⌀${item.dimA}×${item.dimC}`
  return `${item.boxCode} · ${item.name} (${size} mm)`
}

function entrySummary(entries: ShelfEntry[]) {
  if (entries.length === 0) return 'No cases recorded'
  return entries.map((entry) => `${entry.caseName}${entry.contents.length ? ` [${entry.contents.map((item) => item.caseName).join(', ')}]` : ''}`).join(', ')
}

export function ShelfCasesPage({ hardware }: { hardware: ShelfSurveyHardware[] }) {
  const { data, error } = useShelfData()
  const groups = [
    { title: 'WS1-WS48', cabinets: surveyCabinets.slice(0, 48) },
    { title: 'WS49-WS64', cabinets: surveyCabinets.slice(48, 64) },
    { title: 'WS65-WS74', cabinets: surveyCabinets.slice(64, 74) },
    { title: 'J, K, L, O', cabinets: surveyCabinets.slice(74) },
  ]
  const shelvesByCabinet = useMemo(() => new Map(surveyCabinets.map((cabinet) => [cabinet, buildShelves(cabinet, hardware, data)])), [hardware, data])
  const totals = [...shelvesByCabinet.values()].flat().reduce((sum, shelf) => ({ shelves: sum.shelves + 1, done: sum.done + (shelf.survey?.completed ? 1 : 0), recorded: sum.recorded + (shelf.entries.length ? 1 : 0) }), { shelves: 0, done: 0, recorded: 0 })
  return <div className="page">
    <div className="page-heading"><h1>Shelf case survey</h1></div>
    <div className="notice"><Boxes size={18} /><span>Pick a cabinet, then a shelf, and record which case types sit on it. Tray boxes (Mike, Slimjim, Cargo) can hold the small cases inside them. Shelves come from the current inventory drawers; F/B drawers are the front and back of one shelf.</span></div>
    {error && <div className="notice error">{error}</div>}
    <div className="summary-line shelf-survey-summary"><strong>{totals.recorded}</strong> of {totals.shelves} shelves have cases recorded <span /> <strong>{totals.done}</strong> marked complete</div>
    {groups.map((group) => <section className="shelf-survey-group" key={group.title}>
      <h2>{group.title}</h2>
      <div className="shelf-cabinet-grid">{group.cabinets.map((cabinet) => {
        const shelves = shelvesByCabinet.get(cabinet) ?? []
        const done = shelves.filter((shelf) => shelf.survey?.completed).length
        const recorded = shelves.filter((shelf) => shelf.entries.length).length
        const state = shelves.length > 0 && done === shelves.length ? 'complete' : recorded > 0 ? 'started' : ''
        return <Link className={`shelf-cabinet ${state}`} to={`/shelf-cases/${cabinet}`} key={cabinet}>
          <strong>{cabinet}</strong><span>{shelves.length} shelves</span><small>{recorded} recorded · {done} done</small>
        </Link>
      })}</div>
    </section>)}
  </div>
}

export function ShelfCabinetPage({ hardware }: { hardware: ShelfSurveyHardware[] }) {
  const cabinet = decodeURIComponent(useParams().cabinetName ?? '').toUpperCase()
  const navigate = useNavigate()
  const { data, error } = useShelfData()
  const [newShelf, setNewShelf] = useState('')
  const shelves = useMemo(() => buildShelves(cabinet, hardware, data), [cabinet, hardware, data])
  if (!surveyCabinetSet.has(cabinet)) return <div className="page"><div className="notice error">Cabinet {cabinet} is not part of the shelf survey (WS1-WS74, J, K, L, O).</div><Link className="back-button" to="/shelf-cases"><ArrowLeft size={17} /> All cabinets</Link></div>
  const shelfInput = newShelf.trim().toUpperCase()
  const validNewShelf = shelfKeyPattern.test(shelfInput)
  return <div className="page">
    <div className="page-heading"><h1>Cabinet {cabinet} shelves</h1><Link className="back-button" to="/shelf-cases"><ArrowLeft size={17} /> All cabinets</Link></div>
    {error && <div className="notice error">{error}</div>}
    <div className="shelf-list">{shelves.map((shelf) => <Link className={`shelf-row ${shelf.survey?.completed ? 'complete' : shelf.entries.length ? 'started' : ''}`} to={`/shelf-cases/${cabinet}/${encodeURIComponent(shelf.shelf)}`} key={shelf.shelf}>
      <span className="shelf-name">Shelf {shelf.shelf}{shelf.sides.size > 0 && <small>{[...shelf.sides].sort().reverse().map((side) => positionLabel[side]).join(' + ')}</small>}</span>
      <span className="shelf-count">{shelf.hardware} hardware in inventory</span>
      <span className="shelf-cases-text">{entrySummary(shelf.entries)}</span>
      <span className="shelf-state">{shelf.survey?.completed ? <><CheckCircle2 size={16} /> Complete</> : shelf.entries.length ? 'In progress' : 'Not started'}</span>
    </Link>)}
    {shelves.length === 0 && <p className="muted">No inventory drawers found for this cabinet. Add a shelf below.</p>}
    </div>
    <form className="shelf-add-form" onSubmit={(event) => { event.preventDefault(); if (validNewShelf) navigate(`/shelf-cases/${cabinet}/${encodeURIComponent(shelfInput)}`) }}>
      <label>Add another shelf<input value={newShelf} onChange={(event) => setNewShelf(event.target.value)} placeholder="e.g. 9" maxLength={12} /></label>
      <button type="submit" disabled={!validNewShelf}><Plus size={16} /> Open shelf</button>
      {newShelf && !validNewShelf && <p className="form-error">Use 1-12 letters, numbers, ":" or "-".</p>}
    </form>
  </div>
}

function toDraft(entries: ShelfEntry[]): DraftEntry[] {
  return entries.map((entry) => ({ key: newKey(), caseId: entry.caseId, quantity: entry.quantity, position: entry.position, note: entry.note, contents: entry.contents.map((item) => ({ key: newKey(), caseId: item.caseId, quantity: item.quantity })) }))
}

export function ShelfDetailPage({ hardware }: { hardware: ShelfSurveyHardware[] }) {
  const params = useParams()
  const cabinet = decodeURIComponent(params.cabinetName ?? '').toUpperCase()
  const shelf = decodeURIComponent(params.shelf ?? '').toUpperCase()
  const { data, cases, error: loadError, reload } = useShelfData()
  const shelves = useMemo(() => buildShelves(cabinet, hardware, data, [shelf]), [cabinet, hardware, data, shelf])
  const info = shelves.find((item) => item.shelf === shelf)
  if (!surveyCabinetSet.has(cabinet) || !shelfKeyPattern.test(shelf)) return <div className="page"><div className="notice error">Shelf {cabinet} / {shelf} is not valid for the survey.</div><Link className="back-button" to="/shelf-cases"><ArrowLeft size={17} /> All cabinets</Link></div>
  const index = shelves.findIndex((item) => item.shelf === shelf)
  const previous = shelves[index - 1]
  const next = shelves[index + 1]
  return <div className="page">
    <div className="page-heading"><h1>{cabinet} · Shelf {shelf}</h1><Link className="back-button" to={`/shelf-cases/${cabinet}`}><ArrowLeft size={17} /> Cabinet {cabinet}</Link></div>
    {loadError && <div className="notice error">{loadError}</div>}
    <div className="shelf-pager">
      {previous ? <Link to={`/shelf-cases/${cabinet}/${encodeURIComponent(previous.shelf)}`}>← Shelf {previous.shelf}</Link> : <span />}
      {next ? <Link to={`/shelf-cases/${cabinet}/${encodeURIComponent(next.shelf)}`}>Shelf {next.shelf} →</Link> : <span />}
    </div>
    <InventoryHint cabinet={cabinet} shelf={shelf} hardware={hardware} />
    {data && info && <ShelfEditor key={`${cabinet}/${shelf}`} cabinet={cabinet} shelf={shelf} info={info} cases={cases} trayNames={data.trayCaseNames} onSaved={reload} />}
  </div>
}

function InventoryHint({ cabinet, shelf, hardware }: { cabinet: string; shelf: string; hardware: ShelfSurveyHardware[] }) {
  const rows = hardware.filter((item) => item.cabinet.trim().toUpperCase() === cabinet && physicalShelf(item.drawer).shelf === shelf)
  const matched = new Map<string, number>()
  for (const item of rows) {
    const name = item.trayCaseName ? `${item.trayCaseName} tray` : item.caseName
    if (name) matched.set(name, (matched.get(name) ?? 0) + 1)
  }
  return <div className="notice"><Boxes size={18} /><span>Inventory lists <strong>{rows.length}</strong> hardware on this shelf.{matched.size > 0 ? ` Already matched in Add hardware data: ${[...matched].sort((a, b) => b[1] - a[1]).map(([name, count]) => `${name} ${count}`).join(', ')}.` : ' None of them are matched to a case yet.'}</span></div>
}

function ShelfEditor({ cabinet, shelf, info, cases, trayNames, onSaved }: { cabinet: string; shelf: string; info: ShelfInfo; cases: SurveyCase[]; trayNames: string[]; onSaved: () => void }) {
  const [draft, setDraft] = useState<DraftEntry[]>(() => toDraft(info.entries))
  const [completed, setCompleted] = useState(info.survey?.completed ?? false)
  const [note, setNote] = useState(info.survey?.note ?? '')
  const [addCaseId, setAddCaseId] = useState('')
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [status, setStatus] = useState<{ error: boolean; text: string } | null>(null)
  const caseById = useMemo(() => new Map(cases.map((item) => [item.id, item])), [cases])
  const isTray = (caseId: number) => trayNames.includes((caseById.get(caseId)?.name ?? '').toUpperCase())
  const sortedCases = [...cases].sort((a, b) => byNumber(a.boxCode, b.boxCode))
  const trayCases = sortedCases.filter((item) => isTray(item.id))
  const otherCases = sortedCases.filter((item) => !isTray(item.id))
  const smallCases = otherCases.filter((item) => smallTrayCaseNames.includes(item.name.toUpperCase()))
  const innerChoices = [...smallCases, ...otherCases.filter((item) => !smallCases.includes(item))]

  const change = (update: (entries: DraftEntry[]) => DraftEntry[]) => { setDraft(update); setDirty(true); setStatus(null) }
  const patchEntry = (key: string, patch: Partial<DraftEntry>) => change((entries) => entries.map((entry) => entry.key === key ? { ...entry, ...patch } : entry))
  const addEntry = () => {
    const caseId = Number(addCaseId)
    if (!caseById.has(caseId) || duplicate) return
    change((entries) => [...entries, { key: newKey(), caseId, quantity: 1, position: '', note: '', contents: [] }])
    setAddCaseId('')
  }
  const duplicate = !!addCaseId && !isTray(Number(addCaseId)) && draft.some((entry) => entry.caseId === Number(addCaseId))

  async function save(markComplete = completed) {
    setSaving(true); setStatus(null)
    try {
      await requestJson(`/api/shelf-cases/${encodeURIComponent(cabinet)}/${encodeURIComponent(shelf)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ completed: markComplete, note, entries: draft.map((entry) => ({ caseId: entry.caseId, position: entry.position, note: entry.note, contents: entry.contents.map((item) => ({ caseId: item.caseId })) })) }),
      })
      setCompleted(markComplete); setDirty(false); onSaved()
      setStatus({ error: false, text: `Saved ${new Date().toLocaleTimeString()}` })
    } catch (reason) { setStatus({ error: true, text: errorText(reason) }) } finally { setSaving(false) }
  }

  async function clearShelf() {
    if (!window.confirm(`Remove every case recorded on ${cabinet} shelf ${shelf}?`)) return
    setSaving(true)
    try {
      await requestJson(`/api/shelf-cases/${encodeURIComponent(cabinet)}/${encodeURIComponent(shelf)}`, { method: 'DELETE' })
      setDraft([]); setCompleted(false); setNote(''); setDirty(false); onSaved()
      setStatus({ error: false, text: 'Shelf cleared.' })
    } catch (reason) { setStatus({ error: true, text: errorText(reason) }) } finally { setSaving(false) }
  }

  const caseTypes = new Set(draft.map((entry) => entry.caseId)).size
  const innerTypes = new Set(draft.flatMap((entry) => entry.contents.map((item) => item.caseId))).size

  return <section className="sampling-card shelf-editor">
    <h2>Cases on this shelf</h2>
    <div className="shelf-add-row">
      <label>Case type<select value={addCaseId} onChange={(event) => setAddCaseId(event.target.value)}>
        <option value="">Choose a case…</option>
        <optgroup label="Tray boxes (hold small cases)">{trayCases.map((item) => <option value={item.id} key={item.id}>{caseLabel(item)}</option>)}</optgroup>
        <optgroup label="Hardware cases">{otherCases.map((item) => <option value={item.id} key={item.id}>{caseLabel(item)}</option>)}</optgroup>
      </select></label>
      <button type="button" onClick={addEntry} disabled={!addCaseId || duplicate}><Plus size={16} /> Add case type</button>
      {duplicate && <span className="muted">Already listed on this shelf.</span>}
    </div>
    {draft.length === 0 ? <p className="muted">No cases recorded yet. Choose a case type above and add it.</p> : <div className="shelf-entries">{draft.map((entry) => {
      const item = caseById.get(entry.caseId)
      const tray = isTray(entry.caseId)
      return <div className={`shelf-entry ${tray ? 'tray' : ''}`} key={entry.key}>
        <div className="shelf-entry-main">
          <strong>{item ? caseLabel(item) : `Case #${entry.caseId}`}</strong>{tray && <span className="tray-badge">Tray box</span>}
          <input className="shelf-entry-note" placeholder="Note (optional)" maxLength={300} value={entry.note} onChange={(event) => patchEntry(entry.key, { note: event.target.value })} />
          <button type="button" className="icon-only" aria-label="Remove case" onClick={() => change((entries) => entries.filter((row) => row.key !== entry.key))}><Trash size={15} /></button>
        </div>
        {tray && <TrayContents entry={entry} caseById={caseById} choices={innerChoices} smallCount={smallCases.length} onChange={(contents) => patchEntry(entry.key, { contents })} />}
      </div>
    })}</div>}
    <div className="shelf-totals"><span><strong>{caseTypes}</strong> case types on shelf</span><span><strong>{innerTypes}</strong> small case types inside trays</span></div>
    <label className="shelf-note">Shelf note<textarea maxLength={300} value={note} onChange={(event) => { setNote(event.target.value); setDirty(true) }} /></label>
    <div className="shelf-actions">
      <label><input type="checkbox" checked={completed} onChange={(event) => { setCompleted(event.target.checked); setDirty(true) }} /> Shelf survey complete</label>
      <button type="button" className="primary" onClick={() => void save()} disabled={saving}><Save size={16} /> {saving ? 'Saving…' : 'Save shelf'}</button>
      {!completed && <button type="button" onClick={() => void save(true)} disabled={saving}><CheckCircle2 size={16} /> Save & mark complete</button>}
      {(info.survey || info.entries.length > 0) && <button type="button" className="danger" onClick={() => void clearShelf()} disabled={saving}><Trash size={16} /> Clear shelf</button>}
      {dirty && !status && <span className="muted">Unsaved changes</span>}
      {status && <span className={status.error ? 'form-error' : 'muted'}>{status.text}</span>}
    </div>
  </section>
}

function TrayContents({ entry, caseById, choices, smallCount, onChange }: { entry: DraftEntry; caseById: Map<number, SurveyCase>; choices: SurveyCase[]; smallCount: number; onChange: (contents: DraftInner[]) => void }) {
  const [caseId, setCaseId] = useState('')
  const listed = new Set(entry.contents.map((item) => item.caseId))
  const add = () => {
    const id = Number(caseId)
    if (!caseById.has(id) || listed.has(id)) return
    onChange([...entry.contents, { key: newKey(), caseId: id, quantity: 1 }])
    setCaseId('')
  }
  const option = (item: SurveyCase) => <option value={item.id} key={item.id} disabled={listed.has(item.id)}>{caseLabel(item)}</option>
  return <div className="tray-contents">
    <span className="muted">Small case types inside this tray</span>
    {entry.contents.map((item) => <div className="tray-content-row" key={item.key}>
      <span>{caseById.get(item.caseId) ? caseLabel(caseById.get(item.caseId)!) : `Case #${item.caseId}`}</span>
      <button type="button" className="icon-only" aria-label="Remove small case" onClick={() => onChange(entry.contents.filter((row) => row.key !== item.key))}><Trash size={14} /></button>
    </div>)}
    <div className="tray-content-row add">
      <select aria-label="Small case type" value={caseId} onChange={(event) => setCaseId(event.target.value)}>
        <option value="">Add a small case type…</option>
        <optgroup label="Tray small cases">{choices.slice(0, smallCount).map(option)}</optgroup>
        <optgroup label="Other cases">{choices.slice(smallCount).map(option)}</optgroup>
      </select>
      <button type="button" onClick={add} disabled={!caseId}><Plus size={14} /> Add</button>
    </div>
  </div>
}

