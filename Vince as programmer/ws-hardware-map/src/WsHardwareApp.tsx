import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BrowserRouter, Link, NavLink, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { MatchingSamplePage } from './MatchingSamplePage'
import { HardwareSummaryPage } from './HardwareSummaryPage'
import { CaseRelationAnalysisPage } from './CaseRelationAnalysisPage'
import { ShelfCabinetPage, ShelfCasesPage, ShelfDetailPage } from './ShelfCasesPage'
import { caseDimensionDifference } from './case-similarity'
import { caseHeightCategory, caseHeightClass, caseSortOptions, groupCasesByHeight, HEIGHT_CLASS_STEP_MM, heightClassLabel, SMALL_MAX_MM, sortCaseTypes, TRAY_BOX_NAMES, type CaseSort } from './case-sizing'
import { useScanInput } from './useScanInput'
import { ArrowLeft, Boxes, Building2, ChartNoAxesColumn, CheckCircle2, ClipboardList, Database, FileSpreadsheet, Home, ImageOff, Layers, PackagePlus, Pencil, Plus, RefreshCw, Ruler, Save, Search, Settings2, Trash, Upload, X } from 'lucide-react'

export type Hardware = {
  id: number
  name: string
  type: string
  barcode: string
  system: string
  location: string
  cabinet: string
  drawer: string
  slot: string
  site: 'THAILAND'
  wsFt: 'WS' | 'CSP' | 'PRB'
  source: 'HWCDB' | 'ADI'
  adiHardwareId: string | null
  adiStockPosition?: string | null
  sizeClass?: 'small' | null
  smallShelf?: string | null
  smallAveragePerTray?: number | null
  smallVolumePerItemMm3?: number | null
  packageCode: string | null
  packageRole: 'primary' | 'attached' | null
  caseName: string | null
  caseCode: string | null
  grossWeightKg: number | null
  lengthMm: number | null
  widthMm: number | null
  heightMm: number | null
  volumeMm3: number | null
  trayCode: string | null
  trayCaseName: string | null
  trayCaseCode: string | null
}

type InventoryState = {
  hardware: Hardware[]
  adiHardware: Hardware[]
  /** Maxim HWCDB hardware plus ADI hardware that has a recognised cabinet location. */
  roomHardware: Hardware[]
  adiUpdatedAt: string | null
  adiError: string | null
  loaded: boolean
  refreshing: boolean
  lastUpdated: Date | null
  error: string | null
  refresh: () => Promise<void>
  reloadSnapshot: () => Promise<void>
}

const InventoryContext = createContext<InventoryState | null>(null)

type InventorySnapshot = {
  hardware: Hardware[]
  updatedAt: string | null
  adiHardware?: Hardware[]
  adiUpdatedAt?: string | null
  adiError?: string | null
}

async function fetchSnapshot() {
  const response = await fetch('/api/inventory')
  if (!response.ok) throw new Error('Unable to load the local inventory snapshot.')
  return response.json() as Promise<InventorySnapshot>
}

function InventoryProvider({ children }: { children: ReactNode }) {
  const [hardware, setHardware] = useState<Hardware[]>([])
  const [adiHardware, setAdiHardware] = useState<Hardware[]>([])
  const [adiUpdatedAt, setAdiUpdatedAt] = useState<string | null>(null)
  const [adiError, setAdiError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const applySnapshot = useCallback((snapshot: InventorySnapshot) => {
    setHardware(snapshot.hardware)
    setAdiHardware(snapshot.adiHardware ?? [])
    setAdiUpdatedAt(snapshot.adiUpdatedAt ?? null)
    setAdiError(snapshot.adiError ?? null)
    setLoaded(true)
    setLastUpdated(snapshot.updatedAt ? new Date(snapshot.updatedAt) : null)
    setError(null)
  }, [])

  useEffect(() => {
    let active = true
    fetchSnapshot()
      .then((snapshot) => {
        if (active) applySnapshot(snapshot)
      })
      .catch((loadError: Error) => {
        if (active) setError(loadError.message)
      })
    return () => { active = false }
  }, [applySnapshot])

  const reloadSnapshot = useCallback(async () => {
    applySnapshot(await fetchSnapshot())
  }, [applySnapshot])

  async function refresh() {
    if (refreshing) return
    setRefreshing(true)
    setError(null)
    try {
      const response = await fetch('/api/inventory/refresh', { method: 'POST' })
      if (!response.ok) throw new Error('Database refresh failed.')
      await reloadSnapshot()
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : 'Database refresh failed.')
    } finally {
      setRefreshing(false)
    }
  }

  const roomHardware = useMemo(() => [...hardware, ...adiHardware.filter((item) => item.cabinet)], [hardware, adiHardware])

  return <InventoryContext.Provider value={{ hardware, adiHardware, roomHardware, adiUpdatedAt, adiError, loaded, refreshing, lastUpdated, error, refresh, reloadSnapshot }}>{children}</InventoryContext.Provider>
}

function useInventory() {
  const value = useContext(InventoryContext)
  if (!value) throw new Error('Inventory provider is missing')
  return value
}

type CaseShape = 'rectangle' | 'cylinder'

type HardwareCase = {
  id: number
  name: string
  boxCode: string
  shape: CaseShape
  dimA: number
  dimB: number | null
  dimC: number
  volumeMm3: number
  photoUrl: string | null
  updatedAt: string
}

type HardwarePhysicalData = {
  caseId: number | null
  caseName: string | null
  caseCode: string | null
  weightKg: number | null
  lengthMm: number | null
  widthMm: number | null
  heightMm: number | null
  volumeMm3: number | null
  updatedAt: string
}

type HardwareDataResult = {
  hardware: Pick<Hardware, 'barcode' | 'name' | 'type' | 'system' | 'location' | 'cabinet' | 'drawer' | 'slot'>
  physicalData: HardwarePhysicalData | null
  package: {
    packageCode: string
    primaryBarcode: string
    tray: { trayCode: string, cabinet: string, drawer: string, trayNumber: string, caseId: number | null, caseName: string | null, caseCode: string | null } | null
    members: PackageMember[]
  } | null
}

type PackageMember = {
  barcode: string
  name: string
  type: string
  role: 'primary' | 'attached'
}

type HardwareSearchMatch = Pick<Hardware, 'barcode' | 'name' | 'type' | 'system' | 'location' | 'cabinet' | 'drawer' | 'slot'>

type TrayPackageSummary = {
  packageCode: string
  primaryBarcode: string
  primaryName: string
  caseName: string | null
  caseCode: string | null
  grossWeightKg: number | null
  memberCount: number
  trayCode: string | null
}

type StorageTray = {
  trayCode: string
  cabinet: string
  drawer: string
  trayNumber: string
  caseId: number | null
  caseName: string | null
  caseCode: string | null
  updatedAt: string
  packages: TrayPackageSummary[]
}

type DocumentationTypeStatus = {
  category: string
  total: number
  caseIdentified: number
  smallClass: number
  caseRemaining: number
  weightDocumented: number
  weightRemaining: number
  averageWeightKg: number | null
  dimensionDocumented: number
  sizeRange: {
    minLength: number
    maxLength: number
    minWidth: number
    maxWidth: number
    minHeight: number
    maxHeight: number
  } | null
  differentBoxes: number
}

type MeasurementPoint = {
  packageCode: string
  barcode: string
  name: string
  category: string
  volumeCm3: number | null
  weightKg: number | null
}

type DocumentationStatus = {
  scope: string
  measurementPoints: MeasurementPoint[]
  boxes: { documented: number, remaining: number, total: number }
  hardware: { total: number, caseIdentified: number, smallClass: number, caseRemaining: number, weightDocumented: number, weightRemaining: number }
  types: DocumentationTypeStatus[]
  cabinets: {
    cabinet: string
    total: number
    caseIdentified: number
    smallClass: number
    caseRemaining: number
    weightDocumented: number
    weightRemaining: number
    dimensionDocumented: number
    dimensionRemaining: number
  }[]
}

function computeVolumeMm3(shape: CaseShape, dimA: number, dimB: number, dimC: number) {
  if (shape === 'rectangle') return dimA * dimB * dimC
  return Math.PI * (dimA / 2) ** 2 * dimC
}

function formatVolume(volumeMm3: number) {
  return `${(volumeMm3 / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} cm³`
}

function formatDimensions(item: Pick<HardwareCase, 'shape' | 'dimA' | 'dimB' | 'dimC'>) {
  if (item.shape === 'rectangle') return `${item.dimA} × ${item.dimB} × ${item.dimC} mm`
  return `⌀${item.dimA} × ${item.dimC} mm`
}

const shapeLabels: Record<CaseShape, string> = { rectangle: 'Rectangle', cylinder: 'Flat cylinder' }

const homeItems = [
  { title: 'Hardware database', detail: 'Browse the locally cached hardware inventory.', to: '/hardware', icon: Database },
  { title: 'Hardware summary', detail: 'Filter hardware and compare hardware-type and tester counts by cabinet.', to: '/hardware-summary', icon: ChartNoAxesColumn },
  { title: 'Current HWC room', detail: 'Find hardware by cabinet, drawer, and slot.', to: '/room', icon: Building2 },
  { title: 'Other configuration', detail: 'Manage rooms, cabinets, and storage rules.', to: '/configuration', icon: Settings2 },
  { title: 'Hardware cases', detail: 'Define case types, dimensions, and capacity.', to: '/cases', icon: Boxes },
  { title: 'Add hardware data', detail: 'Add storage details to a hardware record.', to: '/add-hardware', icon: PackagePlus },
  { title: 'Documentation status', detail: 'Track case, weight, and size documentation progress.', to: '/documentation-status', icon: ClipboardList },
  { title: 'Hardware case relation analysis', detail: 'Compare case types and hardware by tester, including large cases.', to: '/case-relations', icon: Layers },
  { title: 'Matching sample', detail: 'Draw a balanced random matching list by estimated size, type, tester, cabinet and recent retrievals.', to: '/matching-sample', icon: ChartNoAxesColumn },
  { title: 'Shelf case survey', detail: 'Record the case types on each shelf of WS1-WS74 and J, K, L, O, including small cases inside tray boxes.', to: '/shelf-cases', icon: Boxes },
  { title: 'Flagged hardware', detail: 'Review missing barcodes and bulk assignment problems.', to: '/flagged-hardware', icon: ClipboardList },
]

function HomePage() {
  const { roomHardware: hardware, lastUpdated } = useInventory()
  const cabinets = new Set(hardware.map((item) => item.cabinet)).size
  return <div className="page home-page">
    <section className="home-status">
      <div className="summary-line"><strong>{hardware.length}</strong> hardware records <span /> <strong>{cabinets}</strong> active cabinets <span /> Updated {lastUpdated ? lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'on first refresh'}</div>
    </section>
    <section className="home-grid" aria-label="Application areas">
      {homeItems.map(({ title, detail, to, icon: Icon }) => <Link className="home-action" to={to} key={title}>
        <span className="action-icon"><Icon size={25} /></span><span><strong>{title}</strong><small>{detail}</small></span><span className="arrow">→</span>
      </Link>)}
    </section>
  </div>
}

function PageHeading({ title, children }: { title: string, children?: ReactNode }) {
  return <div className="page-heading"><h1>{title}</h1>{children}</div>
}

function RefreshButton() {
  const { refresh, refreshing, lastUpdated, error } = useInventory()
  return <div className="refresh-block"><span className={error ? 'refresh-error' : ''}>{error ?? (lastUpdated ? `Updated ${lastUpdated.toLocaleString()}` : 'Loading local data...')}</span><button onClick={() => void refresh()} disabled={refreshing}><RefreshCw size={16} className={refreshing ? 'spin' : ''} />{refreshing ? 'Refreshing' : 'Refresh data'}</button></div>
}

function RoomPage() {
  const { roomHardware: hardware } = useInventory()
  const [view, setView] = useState<'cabinet' | 'list'>('cabinet')
  const scrollRestored = useRef(false)
  const cabinets = [...new Set(hardware.map((item) => item.cabinet))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

  useEffect(() => {
    if (scrollRestored.current || hardware.length === 0 || sessionStorage.getItem('hwc-return') !== '1') return
    scrollRestored.current = true
    sessionStorage.removeItem('hwc-return')
    const savedPosition = Number(sessionStorage.getItem('hwc-scroll-y') ?? 0)
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: savedPosition, behavior: 'instant' })))
  }, [hardware.length])

  return <div className="page">
    <PageHeading title="Current HWC room"><RefreshButton /></PageHeading>
    <div className="view-tabs"><button className={view === 'cabinet' ? 'active' : ''} onClick={() => setView('cabinet')}><Building2 size={17} /> Cabinets</button><button className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}><Database size={17} /> List view</button></div>
    {view === 'cabinet' ? <div className="cabinet-grid">{cabinets.map((cabinet) => {
      const items = hardware.filter((item) => item.cabinet === cabinet)
      const drawers = new Set(items.map((item) => item.drawer.trim()).filter(Boolean)).size
      const adiCount = items.filter((item) => item.source === 'ADI').length
      return <Link to={`/room/cabinet/${encodeURIComponent(cabinet)}`} className={`cabinet${adiCount ? ' has-adi' : ''}`} key={cabinet} onClick={() => sessionStorage.setItem('hwc-scroll-y', String(window.scrollY))}>
        <span className="cabinet-label">{cabinet}{adiCount > 0 && <span className="adi-badge" title={`${adiCount} ADI HMS hardware`}>ADI {adiCount}</span>}</span><span className="cabinet-body"><span className="cabinet-vents" /><span className="cabinet-metrics"><span><strong>{items.length}</strong> hardware</span><span><strong>{drawers}</strong> drawers</span></span></span>
        <span className="cabinet-popover"><strong>Cabinet {cabinet}</strong><span>{drawers} drawers in use</span><span>{items.length} hardware records</span>{adiCount > 0 && <span>{adiCount} from ADI HMS · {items.length - adiCount} from Maxim HWCDB</span>}<small>Capacity tracking coming later</small></span>
      </Link>
    })}</div> : <HardwareTable rows={hardware} showSource />}
  </div>
}

const tableColumns: { key: keyof Hardware, label: string, format?: (value: Hardware[keyof Hardware], row: Hardware) => string }[] = [
  { key: 'name', label: 'Hardware name' }, { key: 'type', label: 'Type' }, { key: 'barcode', label: 'Barcode' },
  { key: 'system', label: 'System / tester' }, { key: 'packageCode', label: 'Package' }, { key: 'trayCode', label: 'Tray' },
  { key: 'trayCaseName', label: 'Tray type', format: (value, row) => value ? `${value}${row.trayCaseCode ? ` (${row.trayCaseCode})` : ''}` : '—' }, { key: 'packageRole', label: 'Package role' },
  { key: 'caseName', label: 'Case', format: (value, row) => value ? `${value}${row.caseCode ? ` (${row.caseCode})` : ''}` : '—' },
  { key: 'grossWeightKg', label: 'Gross weight', format: (value) => value === null ? '—' : `${Number(value).toLocaleString()} kg` },
  { key: 'lengthMm', label: 'Length', format: (value) => value === null ? '—' : `${Number(value).toLocaleString()} mm` },
  { key: 'widthMm', label: 'Width', format: (value) => value === null ? '—' : `${Number(value).toLocaleString()} mm` },
  { key: 'heightMm', label: 'Height', format: (value) => value === null ? '—' : `${Number(value).toLocaleString()} mm` },
  { key: 'volumeMm3', label: 'Volume', format: (value) => value === null ? '—' : formatVolume(Number(value)) },
  { key: 'sizeClass', label: 'Size class', format: (value, row) => value === 'small' ? `Small (shelf ${row.smallShelf})` : '—' },
  { key: 'smallAveragePerTray', label: 'Avg per tray', format: (value, row) => value == null ? '—' : `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 })}${row.smallVolumePerItemMm3 ? ` · ~${formatVolume(row.smallVolumePerItemMm3)} each` : ''}` },
  { key: 'location', label: 'Current location' }, { key: 'cabinet', label: 'Cabinet' },
  { key: 'drawer', label: 'Drawer' }, { key: 'slot', label: 'Slot' },
]

const sourceColumns: typeof tableColumns = [
  { key: 'source', label: 'Source', format: (value) => value === 'ADI' ? 'ADI HMS' : 'Maxim HWCDB' },
  { key: 'adiHardwareId', label: 'ADI hardware ID' },
  { key: 'adiStockPosition', label: 'ADI stock position' },
]

function HardwareTable({ rows, showSource = false }: { rows: Hardware[], showSource?: boolean }) {
  const columns = showSource ? [...sourceColumns, ...tableColumns] : tableColumns
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [page, setPage] = useState(1)
  const visible = rows.filter((row) => columns.every(({ key, format }) => !filters[key] || (format ? format(row[key], row) : String(row[key] ?? '')).toLowerCase().includes(filters[key].toLowerCase())))
  const pageSize = 100
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pageRows = visible.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  return <div className="table-card"><div className="table-meta"><span><strong>{visible.length}</strong> of {rows.length} records</span><span>Filter one or several columns</span></div><div className="table-scroll"><table><thead><tr>{columns.map(({ key, label }) => <th key={key}><span>{label}</span><input aria-label={`Filter ${label}`} placeholder="Filter..." value={filters[key] ?? ''} onChange={(event) => { setFilters({ ...filters, [key]: event.target.value }); setPage(1) }} /></th>)}</tr></thead><tbody>{pageRows.map((item) => <tr key={item.id} className={item.source === 'ADI' ? 'adi-row' : undefined}>{columns.map(({ key, format }) => { const value = item[key]; const display = format ? format(value, item) : value == null || value === '' ? '—' : String(value); return <td key={key}>{display === '—' ? <span className="empty-value">—</span> : display}</td> })}</tr>)}</tbody></table>{visible.length === 0 && <div className="empty-table">No hardware matches these filters.</div>}</div>{visible.length > pageSize && <div className="pagination"><span>Page {currentPage} of {pageCount}</span><div><button onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage === 1}>Previous</button><button onClick={() => setPage((value) => Math.min(pageCount, value + 1))} disabled={currentPage === pageCount}>Next</button></div></div>}</div>
}

type CaseFormValues = { name: string, boxCode: string, shape: CaseShape, dimA: string, dimB: string, dimC: string }
const blankCaseForm: CaseFormValues = { name: '', boxCode: '', shape: 'rectangle', dimA: '', dimB: '', dimC: '' }

function CaseDialog({ editing, onClose, onSaved }: { editing: HardwareCase | null, onClose: () => void, onSaved: (item: HardwareCase) => void }) {
  const [form, setForm] = useState<CaseFormValues>(() => editing ? {
    name: editing.name, boxCode: editing.boxCode, shape: editing.shape,
    dimA: String(editing.dimA), dimB: editing.dimB !== null ? String(editing.dimB) : '', dimC: String(editing.dimC),
  } : blankCaseForm)
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [existingCases, setExistingCases] = useState<HardwareCase[]>([])
  const [suggestionsLoading, setSuggestionsLoading] = useState(true)
  const [suggestionsError, setSuggestionsError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/cases')
      .then((response) => { if (!response.ok) throw new Error('Unable to check similar cases. Close and reopen this form to retry.'); return response.json() })
      .then((data: HardwareCase[]) => { if (active) setExistingCases(data) })
      .catch((loadError: Error) => { if (active) setSuggestionsError(loadError.message) })
      .finally(() => { if (active) setSuggestionsLoading(false) })
    return () => { active = false }
  }, [])

  const dimA = Number(form.dimA)
  const dimB = Number(form.dimB)
  const dimC = Number(form.dimC)
  const previewVolume = dimA > 0 && dimC > 0 && (form.shape === 'cylinder' || dimB > 0)
    ? computeVolumeMm3(form.shape, dimA, dimB, dimC)
    : null
  const similarCases = existingCases.flatMap((item) => {
    if (item.id === editing?.id) return []
    const difference = caseDimensionDifference({ shape: form.shape, dimA, dimB, dimC }, item)
    return difference === null ? [] : [{ item, difference }]
  }).sort((a, b) => a.difference - b.difference || a.item.boxCode.localeCompare(b.item.boxCode, undefined, { numeric: true }))

  function handlePhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => setPhotoDataUrl(String(reader.result))
    reader.readAsDataURL(file)
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const payload = {
        name: form.name.trim(), boxCode: form.boxCode.trim(), shape: form.shape,
        dimA, dimB: form.shape === 'rectangle' ? dimB : null, dimC,
        ...(photoDataUrl ? { photoDataUrl } : {}),
      }
      const response = await fetch(editing ? `/api/cases/${editing.id}` : '/api/cases', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Unable to save the case.')
      onSaved(await response.json())
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to save the case.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="modal-backdrop" onClick={onClose}><div className="modal" onClick={(event) => event.stopPropagation()}>
    <div className="modal-header"><h2>{editing ? 'Edit hardware case' : 'Add hardware case'}</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
    <form onSubmit={handleSubmit} className="case-form">
      <label>Box name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
      <label>Box code<input required value={form.boxCode} onChange={(event) => setForm({ ...form, boxCode: event.target.value })} /></label>
      <label>Shape<select value={form.shape} onChange={(event) => setForm({ ...form, shape: event.target.value as CaseShape })}>
        <option value="rectangle">Rectangle</option>
        <option value="cylinder">Flat cylinder</option>
      </select></label>
      <div className="case-dimensions">
        {form.shape === 'rectangle' && <label>Width (mm)<input required type="number" min="0" step="any" value={form.dimB} onChange={(event) => setForm({ ...form, dimB: event.target.value })} /></label>}
        <label>{form.shape === 'rectangle' ? 'Length (mm)' : 'Diameter (mm)'}<input required type="number" min="0" step="any" value={form.dimA} onChange={(event) => setForm({ ...form, dimA: event.target.value })} /></label>
        <label>{form.shape === 'rectangle' ? 'Height (mm)' : 'Thickness (mm)'}<input required type="number" min="0" step="any" value={form.dimC} onChange={(event) => setForm({ ...form, dimC: event.target.value })} /></label>
      </div>
      <div className="volume-preview"><Ruler size={16} /><span>Calculated volume: {previewVolume !== null ? formatVolume(previewVolume) : '—'}</span></div>
      <section className="similar-cases" aria-label="Similar existing cases">
        <strong>Check existing cases (within ±20 mm per dimension)</strong>
        <p>Same shape only. Rectangular cases can be rotated; cylinders compare diameter and thickness.</p>
        {suggestionsLoading ? <p>Checking existing cases...</p> : suggestionsError ? <p className="form-error" role="alert">{suggestionsError}</p> : previewVolume === null ? <p>Enter all dimensions to see suggestions.</p> : similarCases.length ? <ul>{similarCases.map(({ item, difference }) => <li key={item.id}><a href={`/cases/${item.id}`} target="_blank" rel="noopener noreferrer">{item.boxCode} - {item.name}</a><span>{formatDimensions(item)} · largest dimension difference: {difference.toLocaleString()} mm</span></li>)}</ul> : <p>No existing cases within the tolerance.</p>}
      </section>
      <label>Box photo (optional)<input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhoto} /></label>
      {error && <p className="form-error">{error}</p>}
      <div className="modal-actions"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save case'}</button></div>
    </form>
  </div></div>
}

type CaseImportRow = {
  rowNumber: number
  code: string
  name: string
  shape?: CaseShape
  dimA?: number
  dimB?: number | null
  dimC?: number
  status: 'import' | 'existing' | 'reserved' | 'ignored' | 'error'
  message: string
  hasPhoto: boolean
}

function CaseImportDialog({ onClose, onImported }: { onClose: () => void, onImported: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [rows, setRows] = useState<CaseImportRow[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [complete, setComplete] = useState<{ imported: number, reserved: number, total: number } | null>(null)

  async function preview() {
    if (!file) return
    setBusy(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.append('spreadsheet', file)
      const response = await fetch('/api/cases/import/preview', { method: 'POST', body: formData })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Unable to read the spreadsheet.')
      const data: { token: string, rows: CaseImportRow[] } = await response.json()
      setToken(data.token)
      setRows(data.rows)
    } catch (previewError) {
      setError(previewError instanceof Error ? previewError.message : 'Unable to read the spreadsheet.')
    } finally {
      setBusy(false)
    }
  }

  async function confirmImport() {
    if (!token) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/cases/import/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Unable to import the spreadsheet.')
      setComplete(await response.json())
      onImported()
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : 'Unable to import the spreadsheet.')
    } finally {
      setBusy(false)
    }
  }

  const counts = Object.fromEntries(['import', 'existing', 'reserved', 'ignored', 'error'].map((status) => [status, rows.filter((row) => row.status === status).length]))

  return <div className="modal-backdrop" onClick={onClose}><div className="modal import-modal" onClick={(event) => event.stopPropagation()}>
    <div className="modal-header"><h2>Import hardware cases</h2><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
    {complete ? <div className="import-complete"><FileSpreadsheet size={36} /><h3>Import complete</h3><p><strong>{complete.imported}</strong> cases imported · <strong>{complete.reserved}</strong> code reserved · <strong>{complete.total}</strong> total cases</p><button onClick={onClose}>Done</button></div> : <>
      <div className="import-file-row"><label>Spreadsheet (.xlsx)<input type="file" accept=".xlsx" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setRows([]); setToken(null) }} /></label><button onClick={() => void preview()} disabled={!file || busy}><Upload size={16} /> {busy && !token ? 'Reading...' : 'Preview import'}</button></div>
      {error && <div className="notice error"><span>{error}</span></div>}
      {rows.length > 0 && <>
        <div className="import-summary"><span><strong>{counts.import}</strong> import</span><span><strong>{counts.existing}</strong> keep existing</span><span><strong>{counts.reserved}</strong> reserve</span><span><strong>{counts.ignored}</strong> ignore</span><span className={counts.error ? 'has-errors' : ''}><strong>{counts.error}</strong> errors</span></div>
        <div className="import-preview-table"><table><thead><tr><th>Row</th><th>Code</th><th>Name</th><th>Shape</th><th>Dimensions</th><th>Photo</th><th>Status</th></tr></thead><tbody>{rows.map((row) => <tr key={row.rowNumber}>
          <td>{row.rowNumber}</td><td>{row.code || '—'}</td><td>{row.name || '—'}</td><td>{row.shape ? shapeLabels[row.shape] : '—'}</td><td>{row.shape ? formatDimensions({ shape: row.shape, dimA: row.dimA!, dimB: row.dimB ?? null, dimC: row.dimC! }) : '—'}</td><td>{row.hasPhoto ? 'Yes' : 'No'}</td><td><span className={`import-status ${row.status}`}>{row.message}</span></td>
        </tr>)}</tbody></table></div>
        <div className="modal-actions import-actions"><button className="secondary-button" onClick={onClose}>Cancel</button><button type="button" onClick={() => void confirmImport()} disabled={busy || counts.error > 0}>{busy ? 'Importing...' : `Import ${counts.import} cases`}</button></div>
      </>}
    </>}
  </div></div>
}

function CaseHeightVisualization({ cases, heightFilter, onSelectClass }: { cases: HardwareCase[], heightFilter: string, onSelectClass: (value: string) => void }) {
  const groups = groupCasesByHeight(cases)
  const maxCount = Math.max(1, ...groups.map((group) => group.cases.length))
  const maxHeight = Math.max(HEIGHT_CLASS_STEP_MM, ...cases.filter((item) => caseHeightClass(item.dimC) !== null).map((item) => item.dimC))
  const scaleMax = Math.ceil(maxHeight / HEIGHT_CLASS_STEP_MM) * HEIGHT_CLASS_STEP_MM
  const visibleGroups = groups.filter((group) => heightFilter === 'all' || String(group.heightClass) === heightFilter)

  if (cases.length === 0) return <div className="empty-table">No hardware cases added yet.</div>

  return <div className="case-height-visualization">
    <section className="case-height-distribution" aria-labelledby="case-height-distribution-title">
      <h2 id="case-height-distribution-title">Case types per class</h2>
      <p>Each bar counts case types, not assigned hardware. Only populated classes are shown. Select a class to compare its cases below.</p>
      <div className="case-height-bars">{groups.map((group) => <button key={String(group.heightClass)} type="button" className="case-height-bar" aria-pressed={heightFilter === String(group.heightClass)} onClick={() => onSelectClass(heightFilter === String(group.heightClass) ? 'all' : String(group.heightClass))}>
        <span>{heightClassLabel(group.heightClass)}</span>
        <span className="case-height-track" aria-hidden="true"><span style={{ width: `${group.cases.length / maxCount * 100}%` }} /></span>
        <strong>{group.cases.length} case types</strong>
      </button>)}</div>
    </section>
    <section className="case-height-comparison" aria-labelledby="case-height-comparison-title">
      <h2 id="case-height-comparison-title">Compare recorded heights</h2>
      <p>All silhouettes share one vertical scale: the full plotting height represents {scaleMax.toLocaleString()} mm, starting at zero.
        {' '}Widths are identical on purpose and do not represent actual width or diameter. Flat cylinders use thickness. Select a case for full details.</p>
      {visibleGroups.length === 0 && <p>No hardware cases match this class.</p>}
      {visibleGroups.map((group) => <section key={String(group.heightClass)} className="case-height-group" aria-label={heightClassLabel(group.heightClass)}>
        <h3>{heightClassLabel(group.heightClass)} <small>({group.cases.length} case types)</small></h3>
        <div className="case-height-cards">{group.cases.map((item) => <Link key={item.id} to={`/cases/${item.id}`} className="case-height-card">
          <div className="case-height-plot" aria-hidden="true">
            {caseHeightClass(item.dimC) === null ? <span className="case-height-unknown">Unknown height</span> : <span className={`case-height-silhouette ${item.shape}`} style={{ height: `${item.dimC / scaleMax * 180}px` }} />}
          </div>
          <strong>{caseHeightClass(item.dimC) === null ? 'Unknown height' : `${item.dimC.toLocaleString()} mm`}</strong>
          <span>{item.boxCode} - {item.name}</span>
          <small>{shapeLabels[item.shape]}</small>
        </Link>)}</div>
      </section>)}
    </section>
  </div>
}

function CasesListPage() {
  const navigate = useNavigate()
  const [cases, setCases] = useState<HardwareCase[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingCase, setEditingCase] = useState<HardwareCase | null>(null)
  const [editMode, setEditMode] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [sort, setSort] = useState<CaseSort>('code')
  const [heightFilter, setHeightFilter] = useState('all')
  const [activeView, setActiveView] = useState('list')

  const heightGroups = groupCasesByHeight(cases)
  const visibleCases = sortCaseTypes(cases.filter((item) => heightFilter === 'all' || String(caseHeightCategory(item)) === heightFilter), sort)

  function loadCases() {
    fetch('/api/cases')
      .then((response) => { if (!response.ok) throw new Error('Unable to load hardware cases.'); return response.json() })
      .then((data: HardwareCase[]) => { setCases(data); setError(null) })
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false))
  }

  useEffect(() => { loadCases() }, [])

  async function handleDelete(id: number) {
    if (!window.confirm('Delete this hardware case?')) return
    const response = await fetch(`/api/cases/${id}`, { method: 'DELETE' })
    if (response.ok) setCases((current) => current.filter((item) => item.id !== id))
  }

  return <div className="page">
    <PageHeading title="Hardware cases">
      <div className="cases-actions">
        {activeView === 'list' && <button className={`secondary-button ${editMode ? 'active' : ''}`} onClick={() => setEditMode((value) => !value)}><Pencil size={16} /> {editMode ? 'Done editing' : 'Edit list'}</button>}
        <button className="secondary-button" onClick={() => setImportOpen(true)}><FileSpreadsheet size={16} /> Import spreadsheet</button>
        <button onClick={() => { setEditingCase(null); setDialogOpen(true) }}><Plus size={16} /> Add case</button>
      </div>
    </PageHeading>
    {error && <div className="notice error"><span>{error}</span></div>}
    <GraphTabs id="case-view" label="Hardware case views" options={[{ id: 'list', label: 'Case list' }, { id: 'heights', label: 'Case classes' }]} value={activeView} onChange={setActiveView} />
    <div id="case-view-panel" role="tabpanel" aria-labelledby={`case-view-tab-${activeView}`} tabIndex={0}>
    <div className="case-list-controls">
      {activeView === 'list' && <label>Sort by<select value={sort} onChange={(event) => {
        const selected = caseSortOptions.find((option) => option.value === event.target.value)
        if (selected) setSort(selected.value)
      }}>{caseSortOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>}
      <label>Case class<select value={heightFilter} onChange={(event) => setHeightFilter(event.target.value)}>
        <option value="all">All classes ({cases.length})</option>
        {heightGroups.map((group) => <option key={String(group.heightClass)} value={String(group.heightClass)}>{heightClassLabel(group.heightClass)} ({group.cases.length})</option>)}
      </select></label>
    </div>
    <details className="case-sizing-help">
      <summary>How case classes and size sorting work</summary>
      <p>Each case type gets one class, checked in this order:</p>
      <ol>
        <li><strong>Tray box</strong>: {TRAY_BOX_NAMES.join(', ')}. Other (small) cases are stored inside them.</li>
        <li><strong>D class</strong>: D-series cases, whose name contains a standalone capital D (D-Box, D-Tiny, Micro-D, DDX, Jamal-D, Preedee (D)).</li>
        <li><strong>Small</strong>: recorded height up to {SMALL_MAX_MM} mm (the former H1 and H2), rectangular cases and flat cylinders alike.</li>
        <li><strong>Cylindrical</strong>: flat cylinders thicker than {SMALL_MAX_MM} mm.</li>
        <li><strong>H3 and above</strong>: the remaining rectangular cases in fixed {HEIGHT_CLASS_STEP_MM} mm bands, <code>class = ceil(height in mm / {HEIGHT_CLASS_STEP_MM})</code>.
          {' '}H3 is greater than 100 and up to 150 mm, H4 greater than 150 and up to 200 mm, and so on. The upper limit is included: 150 mm is H3, but 150.1 mm is H4.</li>
      </ol>
      <p>Rectangular cases are classified by recorded height; flat cylinders use thickness. Invalid heights stay unclassified (tray boxes and D-series cases keep their class).
        {' '}Length, width, diameter and volume do not affect the class. Cases are not rotated, so wider boxes with the same height share a class.
        {' '}Fixed bands keep classes stable when cases are added; nearby heights on opposite sides of a boundary are in different classes.</p>
      <p>Height sorting compares exact recorded heights; volume sorting uses the catalog volume (length x width x height for rectangles,
        {' '}or pi x (diameter / 2) squared x thickness for cylinders). Equal values are ordered by box code.
        {' '}Missing, zero or invalid heights are unclassified; invalid size values sort last in either direction.
        {' '}These are browsing classes, not shelf-fit or lifting-safety approvals. No saved case or planner data is changed.</p>
    </details>
    {activeView === 'list' ? <div className="table-card">
      <div className="table-meta"><span role="status"><strong>{visibleCases.length}</strong> of {cases.length} case types</span><span>Click a case to see its photo and full details</span></div>
      <div className="table-scroll"><table><thead><tr>
        <th><span>Box code</span></th><th><span>Box name</span></th><th><span>Shape</span></th><th><span>Dimensions</span></th><th><span>Height / thickness</span></th><th><span>Case class</span></th><th><span>Volume</span></th><th><span>Photo</span></th>{editMode && <th><span>Actions</span></th>}
      </tr></thead><tbody>{visibleCases.map((item) => <tr key={item.id} className="case-row" onClick={() => { if (!editMode) navigate(`/cases/${item.id}`) }}>
        <td>{item.boxCode}</td><td>{item.name}</td><td>{shapeLabels[item.shape]}</td><td>{formatDimensions(item)}</td><td>{caseHeightClass(item.dimC) === null ? 'Unknown' : `${item.dimC.toLocaleString()} mm`}</td><td>{heightClassLabel(caseHeightCategory(item))}</td><td>{formatVolume(item.volumeMm3)}</td>
        <td className={item.photoUrl ? undefined : 'photo-missing-cell'}>{item.photoUrl ? <span>Photo added</span> : <span className="photo-missing"><ImageOff size={15} /> Missing photo</span>}</td>
        {editMode && <td className="case-row-actions"><button type="button" className="icon-button" onClick={(event) => { event.stopPropagation(); setEditingCase(item); setDialogOpen(true) }} aria-label={`Edit ${item.name}`}><Pencil size={15} /></button><button type="button" className="icon-button danger" onClick={(event) => { event.stopPropagation(); void handleDelete(item.id) }} aria-label={`Delete ${item.name}`}><Trash size={15} /></button></td>}
      </tr>)}</tbody></table>
      {loading && <div className="empty-table">Loading hardware cases...</div>}
      {!loading && !error && visibleCases.length === 0 && <div className="empty-table">{cases.length === 0 ? 'No hardware cases added yet.' : 'No hardware cases match this class.'}</div>}
      </div>
    </div> : loading ? <p role="status">Loading hardware cases...</p> : (!error || cases.length > 0) && <CaseHeightVisualization cases={cases} heightFilter={heightFilter} onSelectClass={setHeightFilter} />}
    </div>
    {dialogOpen && <CaseDialog editing={editingCase} onClose={() => setDialogOpen(false)} onSaved={() => { setDialogOpen(false); loadCases() }} />}
    {importOpen && <CaseImportDialog onClose={() => setImportOpen(false)} onImported={loadCases} />}
  </div>
}

function CaseDetailPage() {
  const { caseId } = useParams()
  const [item, setItem] = useState<HardwareCase | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)

  function load() {
    fetch(`/api/cases/${caseId}`)
      .then((response) => { if (!response.ok) throw new Error('Case not found.'); return response.json() })
      .then((data: HardwareCase) => { setItem(data); setError(null) })
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    fetch(`/api/cases/${caseId}`)
      .then((response) => { if (!response.ok) throw new Error('Case not found.'); return response.json() })
      .then((data: HardwareCase) => { setItem(data); setError(null) })
      .catch((loadError: Error) => setError(loadError.message))
      .finally(() => setLoading(false))
  }, [caseId])

  return <div className="page">
    <div className="cabinet-heading">
      <Link to="/cases" className="back-button"><ArrowLeft size={17} /> Back to hardware cases</Link>
    </div>
    {loading && <p>Loading case...</p>}
    {error && <div className="notice error"><span>{error}</span></div>}
    {item && <div className="case-detail">
      <div className="case-photo">{item.photoUrl ? <img src={item.photoUrl} alt={item.name} /> : <div className="case-photo-empty"><ImageOff size={32} /><span>No photo added</span></div>}</div>
      <div className="case-detail-info">
        <h1>{item.name}</h1>
        <dl>
          <div><dt>Box code</dt><dd>{item.boxCode}</dd></div>
          <div><dt>Shape</dt><dd>{shapeLabels[item.shape]}</dd></div>
          <div><dt>Dimensions</dt><dd>{formatDimensions(item)}</dd></div>
          <div><dt>Volume</dt><dd>{formatVolume(item.volumeMm3)}</dd></div>
          <div><dt>Last updated</dt><dd>{new Date(item.updatedAt).toLocaleString()}</dd></div>
        </dl>
        <button onClick={() => setDialogOpen(true)}><Pencil size={16} /> Edit info</button>
      </div>
    </div>}
    {dialogOpen && item && <CaseDialog editing={item} onClose={() => setDialogOpen(false)} onSaved={() => { setDialogOpen(false); load() }} />}
  </div>
}

function CabinetPage() {
  const { cabinetName } = useParams()
  const { roomHardware: hardware } = useInventory()
  const name = decodeURIComponent(cabinetName ?? '')
  const rows = hardware.filter((item) => item.cabinet === name)
  const adiCount = rows.filter((item) => item.source === 'ADI').length
  const drawers = [...new Set(rows.map((item) => item.drawer))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const [drawer, setDrawer] = useState('all')
  const visible = drawer === 'all' ? rows : rows.filter((item) => item.drawer === drawer)
  return <div className="page">
    <div className="cabinet-heading">
      <div className="cabinet-title"><h1>Cabinet {name}</h1><div className="cabinet-stat"><strong>{rows.length}</strong><span>hardware stored</span></div>{adiCount > 0 && <div className="cabinet-stat adi-stat"><strong>{adiCount}</strong><span>ADI HMS hardware</span></div>}</div>
      <Link to="/room" className="back-button" onClick={() => sessionStorage.setItem('hwc-return', '1')}><ArrowLeft size={17} /> Back to HWC room</Link>
    </div>
    <section className="drawer-summary">{drawers.map((item) => <button onClick={() => setDrawer(item)} key={item}><span>Drawer {item}</span><strong>{rows.filter((row) => row.drawer === item).length}</strong><small>items</small></button>)}</section>
    <div className="drawer-tabs"><button className={drawer === 'all' ? 'active' : ''} onClick={() => setDrawer('all')}>All hardware <span>{rows.length}</span></button>{drawers.map((item) => <button className={drawer === item ? 'active' : ''} onClick={() => setDrawer(item)} key={item}>Drawer {item} <span>{rows.filter((row) => row.drawer === item).length}</span></button>)}</div>
    <HardwareTable rows={visible} showSource={adiCount > 0} />
  </div>
}

function HardwareDatabasePage() {
  const { hardware, adiHardware, adiUpdatedAt, adiError } = useInventory()
  const [source, setSource] = useState<'all' | 'HWCDB' | 'ADI'>('all')
  const rows = source === 'HWCDB' ? hardware : source === 'ADI' ? adiHardware : [...hardware, ...adiHardware]
  return <div className="page"><PageHeading title="Hardware database"><RefreshButton /></PageHeading><p><Link to="/hardware-summary" target="_blank" rel="noopener noreferrer">Open hardware summary in a new window</Link></p>
    <div className="notice"><Database size={18} /><span>Maxim HWCDB: THAILAND records where WS_FT is WS or CSP. ADI HMS: ADTH wafer-sort (PRB) hardware whose latest status is at ADTH (excluding TGXFER, TGINTRAN, TGHOLD, TGSCRAP and CORR WAFER); ADI items already in Maxim HWCDB are listed once, under Maxim. ADI hardware with a recognised stock position (e.g. B1L1-WS50/1/3, B1L1-CW4/9, WS49:1:1) is placed in that cabinet, drawer and slot and marked ADI in the HWC room. This snapshot remains available locally between sessions.</span></div>
    {adiError && <div className="notice refresh-error"><Database size={18} /><span>{adiError}</span></div>}
    <div className="view-tabs">
      <button className={source === 'all' ? 'active' : ''} onClick={() => setSource('all')}>All ({(hardware.length + adiHardware.length).toLocaleString()})</button>
      <button className={source === 'HWCDB' ? 'active' : ''} onClick={() => setSource('HWCDB')}>Maxim HWCDB ({hardware.length.toLocaleString()})</button>
      <button className={source === 'ADI' ? 'active' : ''} onClick={() => setSource('ADI')} title={adiUpdatedAt ? `ADI HMS updated ${new Date(adiUpdatedAt).toLocaleString()}` : undefined}>ADI HMS · PRB ({adiHardware.length.toLocaleString()})</button>
    </div>
    <HardwareTable rows={rows} showSource /></div>
}

type HardwareDataForm = {
  caseId: string
  weightKg: string
  lengthMm: string
  widthMm: string
  heightMm: string
}

const blankHardwareDataForm: HardwareDataForm = {
  caseId: '', weightKg: '', lengthMm: '', widthMm: '', heightMm: '',
}

function physicalDataToForm(data: HardwarePhysicalData | null): HardwareDataForm {
  if (!data) return blankHardwareDataForm
  return {
    caseId: data.caseId === null ? '' : String(data.caseId),
    weightKg: data.weightKg === null ? '' : String(data.weightKg),
    lengthMm: data.lengthMm === null ? '' : String(data.lengthMm),
    widthMm: data.widthMm === null ? '' : String(data.widthMm),
    heightMm: data.heightMm === null ? '' : String(data.heightMm),
  }
}

function CaseCombobox({ cases, value, onChange }: { cases: HardwareCase[], value: string, onChange: (caseId: string) => void }) {
  const selected = cases.find((item) => String(item.id) === value)
  const label = selected ? `${selected.name} (${selected.boxCode})` : ''
  const [query, setQuery] = useState(label)
  const [open, setOpen] = useState(false)
  const clearingSelection = useRef(false)

  useEffect(() => {
    if (clearingSelection.current && !value) {
      clearingSelection.current = false
      return
    }
    const frame = requestAnimationFrame(() => setQuery(label))
    return () => cancelAnimationFrame(frame)
  }, [label, value])

  const normalized = query.trim().toLowerCase()
  const suggestions = cases
    .filter((item) => !normalized || item.name.toLowerCase().includes(normalized) || item.boxCode.toLowerCase().includes(normalized))
    .sort((left, right) => {
      const leftStarts = left.boxCode.toLowerCase().startsWith(normalized) || left.name.toLowerCase().startsWith(normalized)
      const rightStarts = right.boxCode.toLowerCase().startsWith(normalized) || right.name.toLowerCase().startsWith(normalized)
      return Number(rightStarts) - Number(leftStarts) || left.boxCode.localeCompare(right.boxCode, undefined, { numeric: true })
    })
    .slice(0, 10)

  function choose(item: HardwareCase) {
    clearingSelection.current = false
    setQuery(`${item.name} (${item.boxCode})`)
    setOpen(false)
    onChange(String(item.id))
  }

  return <div className="case-combobox">
    <input aria-label="Hardware case" role="combobox" aria-expanded={open} value={query} placeholder="Type case name or code" autoComplete="off" onFocus={() => setOpen(true)} onBlur={() => window.setTimeout(() => setOpen(false), 120)} onChange={(event) => { setQuery(event.target.value); setOpen(true); if (value && event.target.value !== label) { clearingSelection.current = true; onChange('') } }} />
    {open && <div className="case-suggestions" role="listbox">{suggestions.length ? suggestions.map((item) => <button key={item.id} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(item)}><strong>{item.boxCode}</strong><span>{item.name}</span></button>) : <span>No matching cases</span>}</div>}
  </div>
}

type DataMode = 'package' | 'tray' | 'bulk' | 'shelf' | 'small'

function DataModeSwitch({ mode, onChange }: { mode: DataMode, onChange: (mode: DataMode) => void }) {
  return <div className="data-mode-switch" aria-label="Storage type"><button aria-pressed={mode === 'package'} className={mode === 'package' ? 'active' : ''} onClick={() => onChange('package')}><PackagePlus size={16} /> Package</button><button aria-pressed={mode === 'tray'} className={mode === 'tray' ? 'active' : ''} onClick={() => onChange('tray')}><Boxes size={16} /> Tray</button><button aria-pressed={mode === 'bulk'} className={mode === 'bulk' ? 'active' : ''} onClick={() => onChange('bulk')}><ClipboardList size={16} /> Bulk mode</button><button aria-pressed={mode === 'shelf'} className={mode === 'shelf' ? 'active' : ''} onClick={() => onChange('shelf')}><Layers size={16} /> Entire shelf</button><button aria-pressed={mode === 'small'} className={mode === 'small' ? 'active' : ''} onClick={() => onChange('small')}><Ruler size={16} /> Small-hardware shelves</button></div>
}

function TrayDataPage({ onSwitch }: { onSwitch: (mode: DataMode) => void }) {
  const { hardware } = useInventory()
  const cabinets = useMemo(() => [...new Set(hardware.map((item) => item.cabinet))].sort((left, right) => left.localeCompare(right, undefined, { numeric: true })), [hardware])
  const [cases, setCases] = useState<HardwareCase[]>([])
  const [cabinet, setCabinet] = useState('')
  const [drawer, setDrawer] = useState('')
  const [trayNumber, setTrayNumber] = useState('')
  const [trayCaseId, setTrayCaseId] = useState('')
  const [packages, setPackages] = useState<TrayPackageSummary[]>([])
  const [packageInput, setPackageInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The code whose list is shown below; it can lag behind the typed location until that tray loads.
  const [listCode, setListCode] = useState('')
  const [listKind, setListKind] = useState<'none' | 'loading' | 'existing' | 'new'>('none')
  const [dirty, setDirty] = useState(false)
  const [savedAt, setSavedAt] = useState<Date | null>(null)
  const [switchTarget, setSwitchTarget] = useState<{ code: string, tray: StorageTray | null } | null>(null)
  const packagesRef = useRef(packages)
  const packageField = useRef<HTMLInputElement>(null)
  const pendingLookups = useRef(0)
  const loadRequest = useRef(0)
  const dirtyRef = useRef(dirty)
  const listCodeRef = useRef(listCode)
  dirtyRef.current = dirty
  listCodeRef.current = listCode
  const codeRef = useRef('')
  const packageScan = useScanInput((value) => void addPackage(value))
  useEffect(() => { packagesRef.current = packages }, [packages])

  const part = (value: string) => value.trim().replaceAll(':', '-').toUpperCase()
  const code = cabinet && drawer && trayNumber ? `${part(cabinet)}:${part(drawer)}:${part(trayNumber)}` : ''
  codeRef.current = code

  useEffect(() => {
    fetch('/api/cases')
      .then((response) => response.ok ? response.json() : [])
      .then((data: HardwareCase[]) => setCases(data))
      .catch(() => setCases([]))
  }, [])

  function showPackages(list: TrayPackageSummary[]) {
    packagesRef.current = list
    setPackages(list)
  }

  function applyTray(tray: StorageTray, saved: Date | null = null) {
    setCabinet(tray.cabinet)
    setDrawer(tray.drawer)
    setTrayNumber(tray.trayNumber)
    setTrayCaseId(tray.caseId === null ? '' : String(tray.caseId))
    showPackages(tray.packages)
    setListCode(tray.trayCode)
    setListKind('existing')
    setDirty(false)
    setSavedAt(saved)
    setSwitchTarget(null)
  }

  function openTray(target: string, tray: StorageTray | null) {
    setError(null)
    if (tray) { applyTray(tray); return }
    showPackages([])
    setListCode(target)
    setListKind('new')
    setDirty(false)
    setSavedAt(null)
    setSwitchTarget(null)
  }

  async function fetchTray(target: string): Promise<StorageTray | null> {
    const response = await fetch(`/api/trays/${encodeURIComponent(target)}`)
    if (response.status === 404) return null
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Unable to load tray.')
    return response.json()
  }

  async function loadTray(target = code, force = false) {
    if (!target) return
    const request = ++loadRequest.current
    setListKind((kind) => kind === 'none' || force ? 'loading' : kind)
    try {
      const tray = await fetchTray(target)
      if (request !== loadRequest.current || target !== codeRef.current) return
      if (!dirtyRef.current || force) openTray(target, tray)
      else if (!listCodeRef.current && !tray) { setListCode(target); setListKind('new'); setSwitchTarget(null) }
      else setSwitchTarget({ code: target, tray })
    } catch (loadError) {
      if (request === loadRequest.current) setError(loadError instanceof Error ? loadError.message : 'Unable to load tray.')
    }
  }

  // Typing a different tray location shows that tray's saved list, or a blank list for a new tray.
  useEffect(() => {
    if (!code || code.toLowerCase() === listCode.toLowerCase()) { setSwitchTarget(null); return }
    const timer = window.setTimeout(() => void loadTray(code), 400)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code])

  async function addPackage(raw = packageInput) {
    const identifier = raw.trim()
    if (!identifier) return
    packageScan.cancel()
    setPackageInput('')
    pendingLookups.current++
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/packages/resolve/${encodeURIComponent(identifier)}`)
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Registered package not found.')
      const item: TrayPackageSummary = await response.json()
      if (item.trayCode && item.trayCode.toLowerCase() !== (listCodeRef.current || code).toLowerCase()) throw new Error(`${item.packageCode} is already assigned to tray ${item.trayCode}.`)
      if (packagesRef.current.some((existing) => existing.packageCode === item.packageCode)) throw new Error(`${item.packageCode} is already in this tray list.`)
      showPackages([...packagesRef.current, item])
      setDirty(true)
      setSavedAt(null)
    } catch (packageError) {
      setError(`${identifier}: ${packageError instanceof Error ? packageError.message : 'Unable to add package.'}`)
    } finally {
      pendingLookups.current--
      setBusy(pendingLookups.current > 0)
      packageField.current?.focus()
    }
  }

  async function saveTray() {
    if (!code) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/trays', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cabinet, drawer, trayNumber, caseId: trayCaseId, packageCodes: packages.map((item) => item.packageCode) }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Unable to save tray.')
      applyTray(await response.json(), new Date())
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save tray.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="page hardware-data-page">
    <PageHeading title="Add hardware data" />
    <DataModeSwitch mode="tray" onChange={onSwitch} />
    {error && <div className="notice error"><span>{error}</span></div>}
    <section className="tray-editor">
      <div className="tray-location-form">
        <label>Cabinet<input list="tray-cabinets" value={cabinet} onChange={(event) => setCabinet(event.target.value)} placeholder="e.g. WS12" /><datalist id="tray-cabinets">{cabinets.map((item) => <option key={item} value={item} />)}</datalist></label>
        <label>Drawer<input value={drawer} onChange={(event) => setDrawer(event.target.value)} placeholder="e.g. 3" /></label>
        <label>Tray number<input value={trayNumber} onChange={(event) => setTrayNumber(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void loadTray(code) } }} placeholder="e.g. 02" /></label>
        <label>Tray type<CaseCombobox cases={cases} value={trayCaseId} onChange={(caseId) => { setTrayCaseId(caseId); setDirty(true); setSavedAt(null) }} /></label>
        <div className="tray-code-preview"><span>Tray code</span><strong>{code || '—'}</strong></div>
        <button type="button" className="secondary-button" onClick={() => { if (!dirty || window.confirm(`Discard unsaved changes and reload ${code} from the database?`)) void loadTray(code, true) }} disabled={!code}>{listKind === 'existing' && code.toLowerCase() === listCode.toLowerCase() ? 'Reload saved' : 'Load'}</button>
      </div>
      {switchTarget && <div className="tray-switch notice">
        <span>The list below has unsaved changes{listCode ? ` for ${listCode}` : ''}. {switchTarget.tray ? `${switchTarget.code} already has ${switchTarget.tray.packages.length} saved package${switchTarget.tray.packages.length === 1 ? '' : 's'}.` : `${switchTarget.code} is a new tray.`}</span>
        <button type="button" className="secondary-button" onClick={() => openTray(switchTarget.code, switchTarget.tray)}>Discard changes &amp; open {switchTarget.code}</button>
        <button type="button" className="secondary-button" onClick={() => { setListCode(switchTarget.code); setListKind(switchTarget.tray ? 'existing' : 'new'); setSwitchTarget(null) }}>{switchTarget.tray ? `Use this list for ${switchTarget.code} (replaces its saved list)` : `Use this list for ${switchTarget.code}`}</button>
      </div>}
      <div className="tray-package-editor">
        <div className={`tray-list-status ${listKind} ${savedAt ? 'just-saved' : ''}`}>
          {listKind === 'none' && <span>Enter cabinet, drawer and tray number to open a tray.</span>}
          {listKind === 'loading' && <span>Loading {code}…</span>}
          {listKind === 'new' && <span><strong>New tray {listCode}</strong> — not saved yet. Scan packages, choose the tray type, then save.</span>}
          {listKind === 'existing' && <span><strong>Tray {listCode}</strong> — {dirty ? 'unsaved changes' : savedAt ? <><CheckCircle2 size={15} /> Saved at {savedAt.toLocaleTimeString()}</> : 'loaded from the database'}</span>}
        </div>
        <div className="tray-package-input"><label>Registered package or hardware barcode<input ref={packageField} value={packageInput} onChange={(event) => { setPackageInput(event.target.value); packageScan.onValueChange(event.target.value) }} onKeyDown={(event) => { packageScan.onKeyDown(event); if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) void addPackage() } }} placeholder="Scan HWP code or barcode (adds automatically), or type and press Enter" autoComplete="off" spellCheck={false} /></label><button type="button" onClick={() => void addPackage()} disabled={!packageInput.trim()}><Plus size={16} /> Add package</button></div>
        <div className="tray-package-heading"><strong>{packages.length} packages</strong><span>{packages.reduce((sum, item) => sum + (item.memberCount ?? 0), 0)} hardware items</span></div>
        <div className="tray-package-list">{packages.length === 0 ? <div className="empty-table">No packages added to this tray.</div> : packages.map((item) => <div key={item.packageCode}><span><strong>{item.packageCode}</strong><small>{item.primaryName} · {item.primaryBarcode}</small></span><span>{item.caseName ? `${item.caseName} (${item.caseCode})` : 'No case'}</span><span>{item.grossWeightKg === null ? '—' : `${item.grossWeightKg.toLocaleString()} kg`}</span><button type="button" onClick={() => { showPackages(packages.filter((entry) => entry.packageCode !== item.packageCode)); setDirty(true); setSavedAt(null) }} aria-label={`Remove ${item.packageCode}`}><X size={15} /></button></div>)}</div>
      </div>
      <div className="tray-save-row"><span>{!code ? 'Enter tray location to generate a code' : code.toLowerCase() !== listCode.toLowerCase() ? `Opening ${code}…` : dirty ? `Unsaved changes for ${listCode}` : savedAt ? `Saved ${listCode} at ${savedAt.toLocaleTimeString()}` : listKind === 'new' ? `New tray ${listCode}` : `${listCode} is up to date`}</span><button onClick={() => void saveTray()} disabled={!code || !trayCaseId || busy || !!switchTarget || code.toLowerCase() !== listCode.toLowerCase()}><Save size={16} /> {busy ? 'Working...' : 'Save tray'}</button></div>
    </section>
  </div>
}

function BulkBoxAssignment({ cases }: { cases: HardwareCase[] }) {
  const { reloadSnapshot } = useInventory()
  const [caseId, setCaseId] = useState('')
  const [input, setInput] = useState('')
  const [barcodes, setBarcodes] = useState<string[]>([])
  const [scanNotice, setScanNotice] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [issues, setIssues] = useState<{ barcode: string, error: string }[]>([])
  const [flagging, setFlagging] = useState(false)
  const [flagged, setFlagged] = useState<Record<string, string>>({})
  const [flagErrors, setFlagErrors] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState<{ barcode: string, packageCode: string }[]>([])
  const scanner = useRef<HTMLInputElement>(null)
  const autoScan = useScanInput((value) => addScans([value]))
  const pendingBarcode = input.trim()
  const batchBarcodes = pendingBarcode && !barcodes.some((value) => value.toLowerCase() === pendingBarcode.toLowerCase())
    ? [...barcodes, pendingBarcode]
    : barcodes
  const selectedCase = cases.find((item) => String(item.id) === caseId)

  function clearFeedback() {
    setError(null)
    setSaved([])
  }

  async function flagProblems(problems: { barcode: string, error: string }[]) {
    if (flagging || saving) return
    setFlagging(true)
    for (const problem of problems) {
      const key = problem.barcode.toLowerCase()
      try {
        await saveHardwareFlag(problem.barcode, 'bulk')
        setFlagged((current) => ({ ...current, [key]: problem.error }))
        setFlagErrors((current) => ({ ...current, [key]: '' }))
      } catch (flagError) {
        setFlagErrors((current) => ({ ...current, [key]: flagError instanceof Error ? flagError.message : 'Unable to flag hardware.' }))
      }
    }
    setFlagging(false)
  }

  function addScans(values: string[]) {
    const scans = values.map((value) => value.trim()).filter(Boolean)
    if (!scans.length) return
    const unique = new Map(barcodes.map((value) => [value.toLowerCase(), value]))
    let duplicates = 0
    for (const value of scans) {
      if (unique.has(value.toLowerCase())) duplicates++
      else unique.set(value.toLowerCase(), value)
    }
    setBarcodes([...unique.values()])
    setInput('')
    clearFeedback()
    setScanNotice(duplicates ? `${duplicates} duplicate scan${duplicates === 1 ? '' : 's'} ignored.` : null)
    scanner.current?.focus()
  }

  async function saveBatch(event: React.FormEvent) {
    event.preventDefault()
    if (saving || flagging || !selectedCase || !batchBarcodes.length) return
    setBarcodes(batchBarcodes)
    setInput('')
    setScanNotice(null)
    setSaving(true)
    clearFeedback()
    setIssues([])
    try {
      const response = await fetch('/api/hardware-data/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId: selectedCase.id, barcodes: batchBarcodes }),
      })
      if (!response.ok) {
        const failure: { error: string, issues?: { barcode: string, error: string }[] } = await response.json()
        setIssues(failure.issues ?? [])
        throw new Error(failure.error)
      }
      const data: { packages: { barcode: string, packageCode: string }[] } = await response.json()
      setSaved(data.packages)
      setInput('')
      setBarcodes([])
      try {
        await reloadSnapshot()
      } catch {
        setError('Packages were saved, but the inventory display could not refresh. Reload the page to see the updated inventory.')
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save the batch.')
    } finally {
      setSaving(false)
      requestAnimationFrame(() => scanner.current?.focus())
    }
  }

  return <section className="bulk-box-assignment" aria-labelledby="bulk-box-title">
    <h2 id="bulk-box-title">Bulk box assignment</h2>
    <p>Select a box type, then scan hardware barcodes. Each scan is added to the table automatically (no Enter needed) and the scan field stays ready for the next one. When typing a barcode by hand, press Enter or Add barcode. Each unique barcode gets its own separate package. Any missing or already assigned barcode rejects the entire batch.</p>
    <form onSubmit={(event) => void saveBatch(event)}>
      <fieldset disabled={saving || flagging}>
        <label>Box type<CaseCombobox cases={cases} value={caseId} onChange={(value) => { setCaseId(value); clearFeedback(); if (value) scanner.current?.focus() }} /></label>
        {selectedCase && <p>Each package uses the selected box dimensions. Gross weight is left blank.</p>}
        <label htmlFor="bulk-hardware-barcodes">Scan hardware barcode</label>
        <div className="bulk-scan-entry">
          <input id="bulk-hardware-barcodes" ref={scanner} value={input}           onChange={(event) => { setInput(event.target.value); clearFeedback(); setScanNotice(null); autoScan.onValueChange(event.target.value) }} onKeyDown={(event) => {
                      autoScan.onKeyDown(event)
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (!event.repeat) addScans([input])
            }
          }} onPaste={(event) => {
            const text = event.clipboardData.getData('text')
            if (/[\r\n]/.test(text)) { event.preventDefault(); autoScan.cancel(); addScans(text.split(/\r\n?|\n/)) }
          }} placeholder="Scan a barcode (adds automatically) or type and press Enter" autoComplete="off" spellCheck={false} aria-describedby="bulk-barcode-count" />
          <button type="button" disabled={!pendingBarcode} onClick={() => { autoScan.cancel(); addScans([input]) }}><Plus size={16} /> Add barcode</button>
        </div>
        <p>Keep scanning without clicking between items. You can also paste a list with one barcode per line.</p>
        <div className="bulk-barcode-table">
          <table><caption>Scanned hardware barcodes</caption><thead><tr><th scope="col">#</th><th scope="col">Hardware barcode</th><th scope="col">Status / problem</th><th scope="col">Action</th></tr></thead>
            <tbody>{barcodes.length ? barcodes.map((value, index) => {
              const key = value.toLowerCase()
              const issue = issues.find((item) => item.barcode.toLowerCase() === key)
              const isFlagged = issue && flagged[key] === issue.error
              return <tr key={key} className={issue ? 'bulk-problem-row' : ''}><td>{index + 1}</td><td>{value}</td><td>{issue ? <><strong>{issue.error}</strong>{isFlagged && <span className="bulk-flag-saved" role="status">Flagged for review</span>}{flagErrors[key] && <span className="form-error" role="alert">{flagErrors[key]}</span>}</> : 'No problem reported'}</td><td><div className="bulk-row-actions">
                {issue && <button type="button" disabled={Boolean(isFlagged)} aria-label={`Flag barcode ${value}`} onClick={() => void flagProblems([issue])}>{isFlagged ? 'Flagged' : 'Flag for review'}</button>}
                <button type="button" aria-label={`Remove barcode ${value}`} onClick={() => { setBarcodes(barcodes.filter((barcode) => barcode !== value)); setIssues((current) => current.filter((item) => item.barcode.toLowerCase() !== key)); clearFeedback(); setScanNotice(null); scanner.current?.focus() }}><X size={15} /> Remove</button>
              </div></td></tr>
            }) : <tr><td colSpan={4}>No barcodes scanned yet.</td></tr>}</tbody>
          </table>
        </div>
        <p id="bulk-barcode-count" aria-live="polite">{barcodes.length} unique barcode{barcodes.length === 1 ? '' : 's'} in the table{scanNotice ? `. ${scanNotice}` : ''}{pendingBarcode ? '. The current scan will also be included when you save.' : ''}</p>
        <div className="bulk-box-actions"><button type="button" className="secondary-button" disabled={!input && !barcodes.length} onClick={() => { setInput(''); setBarcodes([]); setIssues([]); setScanNotice(null); clearFeedback(); scanner.current?.focus() }}>Clear list</button><button type="submit" disabled={!selectedCase || !batchBarcodes.length}><Save size={16} /> {saving ? 'Saving batch...' : `Save ${batchBarcodes.length} package${batchBarcodes.length === 1 ? '' : 's'}`}</button></div>
      </fieldset>
    </form>
    {error && <div className="notice error" role="alert"><div>{error}{issues.length > 0 && <ul>{issues.map((issue) => <li key={issue.barcode}><strong>{issue.barcode}</strong>: {issue.error}</li>)}</ul>}</div></div>}
    {issues.length > 0 && <div className="bulk-flag-controls"><p>Highlighted rows blocked the save. Flag them for review or remove them from this batch, then save again. Flagging does not remove rows or overwrite hardware data.</p><button type="button" className="secondary-button" disabled={flagging || saving || issues.every((issue) => flagged[issue.barcode.toLowerCase()] === issue.error)} onClick={() => void flagProblems(issues.filter((issue) => flagged[issue.barcode.toLowerCase()] !== issue.error))}>{flagging ? 'Flagging...' : 'Flag all problematic barcodes'}</button></div>}
    {saved.length > 0 && <div className="bulk-box-saved" role="status"><strong>Saved {saved.length} separate package{saved.length === 1 ? '' : 's'}.</strong><ul>{saved.map((item) => <li key={item.barcode}>{item.barcode} - {item.packageCode}</li>)}</ul></div>}
  </section>
}

type SmallShelfTray = { caseId: number, count: number, caseName: string | null, caseCode: string | null, volumeMm3: number | null }
type SmallShelf = {
  cabinet: string, drawer: string, createdAt: string | null, updatedAt: string | null, auto: boolean, smallCount: number, registeredCount: number,
  trays: SmallShelfTray[], trayCount: number, averagePerTray: number | null, volumePerItemMm3: number | null,
  hardware?: (ShelfHardwareRow & { small: boolean })[]
}
type SmallAverageSize = { packages: number, lengthMm: number, widthMm: number, heightMm: number, volumeMm3: number }
type TrayRow = { key: number, caseId: string, count: string }

const formatAverage = (value: number | null) => value === null ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: 1 })
const formatMm = (value: number) => Math.round(value).toLocaleString()
// A shelf holds at most five trays of one type, so the count is picked with buttons.
const TRAY_COUNTS = [1, 2, 3, 4, 5]
const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

function SmallShelfAssignment({ cases }: { cases: HardwareCase[] }) {
  const { reloadSnapshot } = useInventory()
  const [shelves, setShelves] = useState<ShelfSummary[]>([])
  const [marked, setMarked] = useState<SmallShelf[]>([])
  const [average, setAverage] = useState<SmallAverageSize | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [cabinet, setCabinet] = useState('')
  const [drawer, setDrawer] = useState('')
  const [hardware, setHardware] = useState<ShelfHardwareRow[] | null>(null)
  const [trays, setTrays] = useState<TrayRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const nextKey = useRef(1)
  const keyOf = (shelf: Pick<ShelfSummary, 'cabinet' | 'drawer'>) => shelfLabel(shelf).toLowerCase()
  const markedByKey = useMemo(() => new Map(marked.map((item) => [keyOf(item), item])), [marked])
  const cabinets = useMemo(() => [...new Set(shelves.map((item) => item.cabinet))].sort(byNumber), [shelves])
  const drawers = useMemo(() => shelves.filter((item) => item.cabinet === cabinet).sort((a, b) => byNumber(a.drawer, b.drawer)), [shelves, cabinet])
  const selected = cabinet && drawer ? { cabinet, drawer } : null
  const current = selected ? markedByKey.get(keyOf(selected)) ?? null : null
  const smallCount = hardware ? hardware.filter((row) => !row.matched).length : 0
  const registeredCount = hardware ? hardware.length - smallCount : 0
  const validTrays = trays.filter((row) => row.caseId && Number.isInteger(Number(row.count)) && Number(row.count) > 0)
  const trayCount = validTrays.reduce((sum, row) => sum + Number(row.count), 0)
  const incomplete = trays.some((row) => !(row.caseId && Number.isInteger(Number(row.count)) && Number(row.count) > 0))
  const totals = marked.reduce((sum, item) => ({ small: sum.small + item.smallCount, trays: sum.trays + item.trayCount }), { small: 0, trays: 0 })
  const caseName = (id: string) => { const item = cases.find((option) => String(option.id) === id); return item ? `${item.name} (${item.boxCode})` : 'tray' }
  const trayCases = useMemo(() => TRAY_BOX_NAMES.map((name) => ({ name, item: cases.find((option) => option.name.trim().toLowerCase() === name.toLowerCase()) ?? null })), [cases])

  async function load() {
    const [shelfResponse, markedResponse, averageResponse] = await Promise.all([fetch('/api/hardware-data/shelves'), fetch('/api/small-shelves'), fetch('/api/small-shelves/average-size')])
    if (!shelfResponse.ok || !markedResponse.ok) throw new Error('Unable to load the shelves.')
    setShelves(await shelfResponse.json())
    setMarked(await markedResponse.json())
    setAverage(averageResponse.ok ? await averageResponse.json() : null)
    setLoaded(true)
  }

  useEffect(() => {
    load().catch((loadError: Error) => setError(loadError.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function openShelf(nextCabinet: string, nextDrawer: string) {
    setCabinet(nextCabinet)
    setDrawer(nextDrawer)
    setHardware(null)
    setNotice(null)
    setError(null)
    const saved = markedByKey.get(`${nextCabinet}:${nextDrawer}`.toLowerCase())
    setTrays(saved ? saved.trays.map((tray) => ({ key: nextKey.current++, caseId: String(tray.caseId), count: String(tray.count) })) : [])
    if (!nextCabinet || !nextDrawer) return
    try {
      const response = await fetch(`/api/hardware-data/shelf?cabinet=${encodeURIComponent(nextCabinet)}&drawer=${encodeURIComponent(nextDrawer)}`)
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error ?? 'Unable to load the shelf.')
      setHardware(data.hardware)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load the shelf.')
    }
  }

  function addTray() {
    setTrays((rows) => [...rows, { key: nextKey.current++, caseId: '', count: '1' }])
    setNotice(null)
  }
  const updateTray = (key: number, change: Partial<TrayRow>) => setTrays((rows) => rows.map((row) => row.key === key ? { ...row, ...change } : row))

  async function refreshInventory() {
    try {
      await reloadSnapshot()
    } catch {
      setError('Saved, but the inventory display could not refresh. Reload the page to see the size classes.')
    }
  }

  async function save() {
    if (!selected || busy || incomplete) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const response = await fetch('/api/small-shelves/shelf', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...selected, trays: validTrays.map((row) => ({ caseId: Number(row.caseId), count: Number(row.count) })) }),
      })
      const data: SmallShelf | { error?: string } | null = await response.json().catch(() => null)
      if (!response.ok || !data || !('cabinet' in data)) throw new Error((data && 'error' in data && data.error) || 'Unable to save the shelf.')
      setNotice(`Saved ${shelfLabel(data)}: ${data.smallCount} small hardware${data.trayCount ? ` in ${data.trayCount} tray${data.trayCount === 1 ? '' : 's'} (about ${formatAverage(data.averagePerTray)} per tray)` : ', no trays yet'}.`)
      setTrays(data.trays.map((tray) => ({ key: nextKey.current++, caseId: String(tray.caseId), count: String(tray.count) })))
      await load()
      await refreshInventory()
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save the shelf.')
    } finally {
      setBusy(false)
    }
  }

  async function unmark(shelf: SmallShelf) {
    if (busy || !window.confirm(`Unmark ${shelfLabel(shelf)}? Its ${shelf.smallCount} hardware will no longer be the small class, and its trays will be deleted.`)) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/small-shelves?cabinet=${encodeURIComponent(shelf.cabinet)}&drawer=${encodeURIComponent(shelf.drawer)}`, { method: 'DELETE' })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error ?? 'Unable to unmark the shelf.')
      setNotice(data?.auto ? `Removed the trays of ${shelfLabel(shelf)}. It stays a small-hardware shelf automatically (J, K, L, O except level 8).` : `${shelfLabel(shelf)} is no longer a small-hardware shelf.`)
      if (selected && keyOf(selected) === keyOf(shelf)) setTrays([])
      await load()
      await refreshInventory()
    } catch (unmarkError) {
      setError(unmarkError instanceof Error ? unmarkError.message : 'Unable to unmark the shelf.')
    } finally {
      setBusy(false)
    }
  }

  return <section className="bulk-box-assignment small-shelves" aria-labelledby="small-shelves-title">
    <h2 id="small-shelves-title">Small-hardware shelves</h2>
    <p>Pick a cabinet and a shelf, then <strong>Add tray</strong> for every tray on it (tray type and number of trays) and save. Every hardware on the shelf that was not registered before becomes the <strong>small</strong> size class; registered hardware stays unchanged. For the new room the planner moves each tray as a whole, with its small hardware inside. Shelves of J, K, L and O other than level 8 are small-hardware shelves automatically; add their trays the same way.</p>
    {loaded && <p className="small-average">{average
      ? <>Assumed size of one small hardware until it is measured: <strong>{formatMm(average.lengthMm)} × {formatMm(average.widthMm)} × {formatMm(average.heightMm)} mm</strong> (average of the {average.packages} registered packages in the Small case class). Shelves without trays are planned with this size.</>
      : <>No registered packages in the Small case class yet, so there is no average small size. Shelves without trays cannot be planned until trays are entered.</>}</p>}
    {error && <div className="notice error" role="alert">{error}</div>}
    {notice && <div className="notice" role="status"><CheckCircle2 size={18} /><span>{notice}</span></div>}

    <fieldset disabled={busy || !loaded} className="small-shelf-picker">
      <div className="small-shelf-select">
        <label>Cabinet<select value={cabinet} onChange={(event) => void openShelf(event.target.value, '')}>
          <option value="">{loaded ? 'Select a cabinet' : 'Loading...'}</option>
          {cabinets.map((item) => <option key={item} value={item}>{item}{marked.some((shelf) => shelf.cabinet === item) ? ' · has small shelves' : ''}</option>)}
        </select></label>
        <label>Shelf<select value={drawer} disabled={!cabinet} onChange={(event) => void openShelf(cabinet, event.target.value)}>
          <option value="">{cabinet ? 'Select a shelf' : 'Select a cabinet first'}</option>
          {drawers.map((item) => <option key={item.drawer} value={item.drawer}>{item.drawer} · {item.total} hardware ({item.unmatched} not registered){markedByKey.has(keyOf(item)) ? ' · small shelf' : ''}</option>)}
        </select></label>
      </div>
    </fieldset>

    {selected && <div className="small-shelf-editor">
      <h3>{shelfLabel(selected)} {current ? <span className="tray-badge">{current.auto ? 'Small-hardware shelf (automatic: J, K, L, O except level 8)' : 'Small-hardware shelf'}</span> : <span className="muted">not marked yet</span>}</h3>
      {!hardware ? <p>Loading hardware on {shelfLabel(selected)}...</p> : <>
        <p><strong>{smallCount}</strong> hardware {current ? 'are' : 'will be'} the small class · {registeredCount} registered before (unchanged)</p>
        <fieldset disabled={busy} className="small-tray-list">
          <legend>Trays on this shelf</legend>
          {trays.length === 0 && <p className="muted">No trays added. Click Add tray for each tray type on the shelf.</p>}
          {trays.map((row) => <div className="small-tray-row" key={row.key}>
            <fieldset className="tray-choice">
              <legend>Tray type</legend>
              {trayCases.map(({ name, item }) => <label key={name}>
                <input type="radio" name={`tray-type-${row.key}`} value={item ? String(item.id) : ''} disabled={!item} checked={!!item && row.caseId === String(item.id)} onChange={() => item && updateTray(row.key, { caseId: String(item.id) })} />
                <span><strong>{name}</strong><small>{item ? `${formatMm(item.dimA)} × ${formatMm(item.dimB ?? item.dimA)} × ${formatMm(item.dimC)} mm` : 'not in the case list'}</small></span>
              </label>)}
              {row.caseId && !trayCases.some(({ item }) => item && String(item.id) === row.caseId) && <p className="muted">Saved as {caseName(row.caseId)}; pick a tray box to change it.</p>}
            </fieldset>
            <fieldset className="tray-choice tray-count-choice">
              <legend>Number of trays</legend>
              {[...TRAY_COUNTS, ...(Number(row.count) > TRAY_COUNTS.length ? [Number(row.count)] : [])].map((count) => <label key={count}>
                <input type="radio" name={`tray-count-${row.key}`} value={count} checked={row.count === String(count)} onChange={() => updateTray(row.key, { count: String(count) })} />
                <span><strong>{count}</strong></span>
              </label>)}
            </fieldset>
            <button type="button" className="secondary-button" aria-label={`Remove ${row.caseId ? caseName(row.caseId) : 'this tray'}`} onClick={() => setTrays((rows) => rows.filter((item) => item.key !== row.key))}><X size={15} /></button>
          </div>)}
          <button type="button" className="secondary-button" onClick={addTray}><Plus size={15} /> Add tray</button>
        </fieldset>
        <p className="small-tray-estimate" aria-live="polite">{trayCount
          ? <>{smallCount} small hardware ÷ {trayCount} tray{trayCount === 1 ? '' : 's'} = <strong>{formatAverage(smallCount / trayCount)}</strong> hardware per tray. Each tray moves to the new room as one unit.{trayCount > smallCount ? ' There are more trays than small hardware; empty trays are not planned.' : ''}</>
          : <>No trays: each small hardware is planned at the average small size{average ? ` (${formatMm(average.lengthMm)} × ${formatMm(average.widthMm)} × ${formatMm(average.heightMm)} mm)` : ''} and packed into trays by the planner.</>}</p>
        {incomplete && <p className="form-error">Every tray needs a tray type and a whole number of trays (or remove the row).</p>}
        <div className="bulk-box-actions">
          {current && !current.auto && <button type="button" className="secondary-button" disabled={busy} onClick={() => void unmark(current)}>Unmark shelf</button>}
          <button type="button" disabled={busy || incomplete || !smallCount} onClick={() => void save()}><Save size={16} /> {busy ? 'Saving...' : current ? 'Save trays' : `Mark as small-hardware shelf (${smallCount} hardware)`}</button>
        </div>
        {!smallCount && <p className="muted">Every hardware on this shelf is registered already, so there is no small hardware to add.</p>}
        <div className="bulk-barcode-table"><table><caption>Hardware on {shelfLabel(selected)}</caption>
          <thead><tr><th>Slot</th><th>Barcode</th><th>Name</th><th>Type</th><th>Size class</th></tr></thead>
          <tbody>{hardware.map((row) => <tr key={row.barcode} className={row.matched ? 'shelf-matched-row' : ''}>
            <td>{row.slot}</td><td>{row.barcode}{row.source === 'ADI' && <small className="muted"> · ADI</small>}</td><td>{row.name}</td><td>{row.type}</td>
            <td>{row.matched ? <span className="muted">Registered before - unchanged{row.caseName ? ` (${row.caseName}${row.caseCode ? `, ${row.caseCode}` : ''})` : ''}{row.packageCode ? `, ${row.packageCode}` : ''}</span> : <strong>{current ? 'Small' : 'Small (after saving)'}</strong>}</td>
          </tr>)}</tbody>
        </table></div>
      </>}
    </div>}

    <div className="small-shelf-summary"><strong>{marked.length}</strong> small-hardware shelves <span /> <strong>{totals.small.toLocaleString()}</strong> small hardware <span /> <strong>{totals.trays.toLocaleString()}</strong> trays <span /> {marked.filter((item) => !item.trayCount).length} shelves without trays</div>
    <div className="table-card"><div className="table-scroll"><table className="status-table small-shelf-table">
      <thead><tr><th>Shelf</th><th>Small hardware</th><th>Registered (unchanged)</th><th>Trays</th><th>Avg hardware per tray</th><th>Actions</th></tr></thead>
      <tbody>{!loaded ? <tr><td colSpan={6}>Loading...</td></tr> : marked.length === 0 ? <tr><td colSpan={6}>No small-hardware shelves yet.</td></tr> : marked.map((shelf) => <tr key={keyOf(shelf)} className={shelf.trayCount ? '' : 'small-shelf-missing-trays'}>
        <td><strong>{shelfLabel(shelf)}</strong></td><td>{shelf.smallCount}</td><td>{shelf.registeredCount}</td>
        <td>{shelf.trays.length ? shelf.trays.map((tray) => <div key={tray.caseId}>{tray.count} × {tray.caseName ?? 'Unknown case'}{tray.caseCode ? ` (${tray.caseCode})` : ''}</div>) : <span className="empty-value">No trays (average size)</span>}</td>
        <td><strong>{formatAverage(shelf.averagePerTray)}</strong></td>
        <td className="small-shelf-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void openShelf(shelf.cabinet, shelf.drawer)}>Edit</button>
          {shelf.auto ? <span className="muted">Automatic</span> : <button type="button" className="secondary-button" disabled={busy} onClick={() => void unmark(shelf)}>Unmark</button>}
        </td>
      </tr>)}</tbody>
    </table></div></div>
  </section>
}

type ShelfSummary = { cabinet: string, drawer: string, total: number, unmatched: number }
type ShelfHardwareRow = {
  barcode: string, name: string, type: string, slot: string, matched: boolean, matchedReason: string | null,
  packageCode: string | null, caseName: string | null, caseCode: string | null, trayCode: string | null,
  source?: 'HWCDB' | 'ADI', adiHardwareId?: string | null,
}

const shelfLabel = (shelf: Pick<ShelfSummary, 'cabinet' | 'drawer'>) => `${shelf.cabinet}:${shelf.drawer}`

function ShelfAssignment({ cases }: { cases: HardwareCase[] }) {
  const { reloadSnapshot } = useInventory()
  const [caseId, setCaseId] = useState('')
  const [shelves, setShelves] = useState<ShelfSummary[]>([])
  const [shelfInput, setShelfInput] = useState('')
  const [picked, setPicked] = useState<ShelfSummary[]>([])
  const [rowsByShelf, setRowsByShelf] = useState<Record<string, ShelfHardwareRow[] | 'loading' | { error: string }>>({})
  const [inputError, setInputError] = useState<string | null>(null)
  const [listOpen, setListOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ shelves: string[], packages: { barcode: string, packageCode: string }[], skipped: number } | null>(null)
  const shelfField = useRef<HTMLInputElement>(null)
  const selectedCase = cases.find((item) => String(item.id) === caseId)
  const keyOf = (shelf: Pick<ShelfSummary, 'cabinet' | 'drawer'>) => shelfLabel(shelf).toLowerCase()
  const shelfByKey = useMemo(() => new Map(shelves.map((item) => [shelfLabel(item).toLowerCase(), item])), [shelves])
  const pickedKeys = new Set(picked.map(keyOf))
  const sortedShelves = useMemo(() => [...shelves].sort((left, right) =>
    left.cabinet.localeCompare(right.cabinet, undefined, { numeric: true }) || left.drawer.localeCompare(right.drawer, undefined, { numeric: true })), [shelves])
  const loadedRows = picked.flatMap((shelf) => { const rows = rowsByShelf[keyOf(shelf)]; return Array.isArray(rows) ? rows : [] })
  const anyLoading = picked.some((shelf) => !Array.isArray(rowsByShelf[keyOf(shelf)]))
  const toAdd = new Set(loadedRows.filter((row) => !row.matched).map((row) => row.barcode.toLowerCase())).size
  const alreadyMatched = loadedRows.filter((row) => row.matched).length
  // "WS10" matches WS10:1, WS10:2 ...; "WS10:" or "WS10:3" narrows further.
  const shelfQuery = shelfInput.trim().toLowerCase()
  const matchingShelves = shelfQuery ? sortedShelves.filter((item) => keyOf(item).startsWith(shelfQuery) || keyOf(item).includes(shelfQuery)) : sortedShelves
  const shownShelves = matchingShelves.slice(0, 200)

  function tickShelves(targets: ShelfSummary[], tick: boolean) {
    if (tick) {
      const additions = targets.filter((item) => !pickedKeys.has(keyOf(item)))
      setPicked((current) => [...current, ...additions.filter((item) => !current.some((existing) => keyOf(existing) === keyOf(item)))])
      additions.forEach((shelf) => void loadShelf(shelf))
    } else {
      const removeKeys = new Set(targets.map(keyOf))
      setPicked((current) => current.filter((item) => !removeKeys.has(keyOf(item))))
    }
    setInputError(null)
    setSaved(null)
  }

  async function loadShelves() {
    const response = await fetch('/api/hardware-data/shelves')
    if (!response.ok) throw new Error('Unable to load the shelf list.')
    setShelves(await response.json())
  }

  useEffect(() => {
    fetch('/api/hardware-data/shelves')
      .then((response) => { if (!response.ok) throw new Error('Unable to load the shelf list.'); return response.json() })
      .then((data: ShelfSummary[]) => setShelves(data))
      .catch((loadError: Error) => setError(loadError.message))
  }, [])

  async function loadShelf(target: ShelfSummary) {
    const key = keyOf(target)
    setRowsByShelf((current) => Array.isArray(current[key]) ? current : { ...current, [key]: 'loading' })
    try {
      const response = await fetch(`/api/hardware-data/shelf?cabinet=${encodeURIComponent(target.cabinet)}&drawer=${encodeURIComponent(target.drawer)}`)
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Unable to load the shelf.')
      const data: { hardware: ShelfHardwareRow[] } = await response.json()
      setRowsByShelf((current) => ({ ...current, [key]: data.hardware }))
    } catch (loadError) {
      setRowsByShelf((current) => ({ ...current, [key]: { error: loadError instanceof Error ? loadError.message : 'Unable to load the shelf.' } }))
    }
  }

  // Accepts one shelf or several separated by commas, spaces or new lines, e.g. "WS10:3, WS10:4".
  function addShelves(raw = shelfInput) {
    const tokens = raw.split(/[\s,;]+/).map((value) => value.trim()).filter(Boolean)
    if (!tokens.length) return
    const unknown: string[] = []
    const additions: ShelfSummary[] = []
    for (const token of tokens) {
      const shelf = shelfByKey.get(token.toLowerCase())
      if (!shelf) unknown.push(token)
      else if (!pickedKeys.has(keyOf(shelf)) && !additions.some((item) => keyOf(item) === keyOf(shelf))) additions.push(shelf)
    }
    setPicked((current) => [...current, ...additions])
    additions.forEach((shelf) => void loadShelf(shelf))
    setShelfInput(unknown.join(', '))
    setInputError(unknown.length ? `Not found in the inventory: ${unknown.join(', ')}. Use the cabinet:drawer format, e.g. WS10:4.` : null)
    setSaved(null)
    shelfField.current?.focus()
  }

  function removeShelf(shelf: ShelfSummary) {
    setPicked((current) => current.filter((item) => keyOf(item) !== keyOf(shelf)))
    setSaved(null)
  }

  async function addAll(event: React.FormEvent) {
    event.preventDefault()
    if (saving || !selectedCase || !picked.length || !toAdd || anyLoading) return
    setSaving(true)
    setError(null)
    setSaved(null)
    try {
      const response = await fetch('/api/hardware-data/shelf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ caseId: selectedCase.id, shelves: picked.map(({ cabinet, drawer }) => ({ cabinet, drawer })) }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) throw new Error(data?.error ?? 'Unable to add the shelves.')
      setSaved({ shelves: picked.map(shelfLabel), packages: data.packages, skipped: data.skipped })
      await Promise.all([...picked.map((shelf) => loadShelf(shelf)), loadShelves().catch(() => undefined)])
      try {
        await reloadSnapshot()
      } catch {
        setError('Packages were saved, but the inventory display could not refresh. Reload the page to see the updated inventory.')
      }
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to add the shelves.')
    } finally {
      setSaving(false)
    }
  }

  const shelvesText = picked.length === 1 ? shelfLabel(picked[0]) : `${picked.length} shelves`
  return <section className="bulk-box-assignment" aria-labelledby="shelf-box-title">
    <h2 id="shelf-box-title">Entire shelf</h2>
    <p>Select a case type, then add one or more shelves (cabinet:drawer, e.g. WS10:4). Add matches every hardware on those shelves that is not matched yet to the selected case, each as its own package. Hardware that was matched before stays exactly as it is.</p>
    <form onSubmit={(event) => void addAll(event)}>
      <fieldset disabled={saving}>
        <label>Case type<CaseCombobox cases={cases} value={caseId} onChange={(value) => { setCaseId(value); setSaved(null) }} /></label>
        <label htmlFor="shelf-select">Shelves</label>
        <div className="shelf-search">
          <div className="bulk-scan-entry">
            <input id="shelf-select" ref={shelfField} role="combobox" aria-expanded={listOpen} aria-controls="shelf-options" value={shelfInput}
              onChange={(event) => { setShelfInput(event.target.value); setInputError(null); setListOpen(true) }}
              onFocus={() => setListOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') { setListOpen(false); return }
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (!shelfByKey.has(shelfQuery) && !/[\s,;]/.test(shelfQuery) && matchingShelves.length) { setListOpen(true); return }
                  addShelves()
                }
              }}
              onPaste={(event) => { const text = event.clipboardData.getData('text'); if (/[\s,;]/.test(text.trim())) { event.preventDefault(); addShelves(text) } }}
              placeholder="Search shelves, e.g. WS10, then tick the ones you want" autoComplete="off" spellCheck={false} />
            <button type="button" className="secondary-button" onClick={() => { setListOpen((open) => !open); shelfField.current?.focus() }}>{listOpen ? 'Close list' : 'Show list'}</button>
          </div>
          {listOpen && <div className="shelf-options" id="shelf-options" role="listbox" aria-multiselectable="true" aria-label="Shelves matching the search">
            <div className="shelf-options-head">
              <span>{matchingShelves.length ? `${matchingShelves.length} ${matchingShelves.length === 1 ? 'shelf matches' : 'shelves match'}${shownShelves.length < matchingShelves.length ? ` (first ${shownShelves.length} shown - refine the search)` : ''}` : 'No shelves match'}</span>
              <button type="button" disabled={!shownShelves.some((item) => !pickedKeys.has(keyOf(item)))} onClick={() => tickShelves(shownShelves, true)}>Tick all shown</button>
              <button type="button" disabled={!shownShelves.some((item) => pickedKeys.has(keyOf(item)))} onClick={() => tickShelves(shownShelves, false)}>Untick all shown</button>
              <button type="button" aria-label="Close shelf list" onClick={() => setListOpen(false)}><X size={14} /></button>
            </div>
            {shownShelves.map((item) => <label key={keyOf(item)} className={`shelf-option ${item.unmatched ? '' : 'done'}`} role="option" aria-selected={pickedKeys.has(keyOf(item))}>
              <input type="checkbox" checked={pickedKeys.has(keyOf(item))} onChange={(event) => tickShelves([item], event.target.checked)} />
              <strong>{shelfLabel(item)}</strong>
              <span>{item.unmatched ? `${item.unmatched} of ${item.total} not matched` : `all ${item.total} matched`}</span>
            </label>)}
          </div>}
        </div>
        <p>Search and tick shelves in the list, or type a shelf and press Enter. You can also paste several at once, separated by commas or new lines.</p>
        {inputError && <p className="form-error" role="alert">{inputError}</p>}
        {picked.length > 0 && <div className="shelf-chips" aria-label="Selected shelves">{picked.map((shelf) => {
          const rows = rowsByShelf[keyOf(shelf)]
          const counts = Array.isArray(rows) ? `${rows.filter((row) => !row.matched).length} to add · ${rows.filter((row) => row.matched).length} matched` : rows && rows !== 'loading' ? 'error' : 'loading...'
          return <span className="shelf-chip" key={keyOf(shelf)}><strong>{shelfLabel(shelf)}</strong> <span>{counts}</span><button type="button" aria-label={`Remove shelf ${shelfLabel(shelf)}`} onClick={() => removeShelf(shelf)}><X size={14} /></button></span>
        })}<button type="button" className="secondary-button" onClick={() => { setPicked([]); setSaved(null) }}>Clear all</button></div>}
        {picked.length > 0 && <div className="bulk-barcode-table">
          <table><caption>Hardware on the selected shelves</caption><thead><tr><th scope="col">Shelf</th><th scope="col">Slot</th><th scope="col">Hardware barcode</th><th scope="col">Name</th><th scope="col">Type</th><th scope="col">On Add</th></tr></thead>
            <tbody>{picked.map((shelf) => {
              const rows = rowsByShelf[keyOf(shelf)]
              if (!Array.isArray(rows)) return <tr key={keyOf(shelf)}><td>{shelfLabel(shelf)}</td><td colSpan={5}>{rows && rows !== 'loading' ? <span className="form-error">{rows.error}</span> : 'Loading shelf...'}</td></tr>
              return rows.map((row) => <tr key={`${keyOf(shelf)}|${row.barcode}`} className={row.matched ? 'shelf-matched-row' : ''}>
                <td>{shelfLabel(shelf)}</td><td>{row.slot}</td><td>{row.barcode}{row.source === 'ADI' && <small className="muted" title="ADI HMS hardware (not in Maxim HWCDB)"> · ADI{row.adiHardwareId === row.barcode ? ' hardware ID (no barcode)' : ''}</small>}</td><td>{row.name}</td><td>{row.type}</td>
                <td>{row.matched
                  ? <span className="muted">Already matched{row.caseName ? ` - ${row.caseName}${row.caseCode ? ` (${row.caseCode})` : ''}` : ''}{row.packageCode ? `, ${row.packageCode}` : ''}{row.trayCode ? `, tray ${row.trayCode}` : ''} - unchanged</span>
                  : <strong>{selectedCase ? `Add as ${selectedCase.name}` : 'Will be added'}</strong>}</td>
              </tr>)
            })}</tbody>
          </table>
        </div>}
        {picked.length > 0 && !anyLoading && <p aria-live="polite">{toAdd} hardware on {shelvesText} will be added{alreadyMatched ? `; ${alreadyMatched} already matched will stay the same` : ''}.</p>}
        <div className="bulk-box-actions"><button type="submit" disabled={!selectedCase || !picked.length || !toAdd || anyLoading}><Save size={16} /> {saving ? 'Adding...' : picked.length && !anyLoading && !toAdd ? 'Selected shelves already fully matched' : `Add ${toAdd} hardware${picked.length ? ` on ${shelvesText}` : ''}`}</button></div>
      </fieldset>
    </form>
    {error && <div className="notice error" role="alert">{error}</div>}
    {saved && <div className="bulk-box-saved" role="status"><strong>Added {saved.packages.length} hardware on {saved.shelves.join(', ')} as separate packages{saved.skipped ? `; ${saved.skipped} already matched left unchanged` : ''}.</strong><ul>{saved.packages.map((item) => <li key={item.barcode}>{item.barcode} - {item.packageCode}</li>)}</ul></div>}
  </section>
}

type AdiFlagMatch = { hardwareId: string, barcode: string, name: string, type: string, status: string, stockPosition: string, cabinet: string | null, drawer: string | null, slot: string | null }
type FlaggedHardware = { id: number, barcode: string, reason: string, flaggedAt: string, adiMatch?: AdiFlagMatch | null }

async function saveHardwareFlag(barcode: string, source?: 'bulk'): Promise<FlaggedHardware> {
  const response = await fetch('/api/flagged-hardware', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ barcode, source }),
  })
  if (!response.ok) throw new Error((await response.json()).error ?? 'Unable to flag hardware.')
  return response.json()
}

async function fetchFlaggedHardware(): Promise<FlaggedHardware[]> {
  const response = await fetch('/api/flagged-hardware')
  if (!response.ok) throw new Error('Unable to load flagged hardware.')
  return response.json()
}

function MissingHardwareDialog({ barcode, onClose, onFlagged }: { barcode: string, onClose: () => void, onFlagged: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])

  async function flagHardware(event: React.FormEvent) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      await saveHardwareFlag(barcode)
      onFlagged()
    } catch (flagError) {
      setError(flagError instanceof Error ? flagError.message : 'Unable to flag hardware.')
    } finally {
      setSaving(false)
    }
  }

  return <dialog ref={dialog} role="alertdialog" className="modal missing-hardware-dialog" aria-labelledby="missing-hardware-title" aria-describedby="missing-hardware-description" onCancel={(event) => { event.preventDefault(); if (!saving) onClose() }}>
    <div className="modal-header"><h2 id="missing-hardware-title">Hardware not found</h2></div>
    <form onSubmit={(event) => void flagHardware(event)}>
      <p id="missing-hardware-description">Barcode <strong>{barcode}</strong> was not found in the local inventory. Flag it for review?</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="secondary-button" autoFocus disabled={saving} onClick={onClose}>Ignore</button><button type="submit" disabled={saving}>{saving ? 'Flagging...' : 'Flag hardware'}</button></div>
    </form>
  </dialog>
}

function FlaggedHardwarePage() {
  const [flags, setFlags] = useState<FlaggedHardware[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<number | null>(null)

  async function loadFlags() {
    setLoading(true)
    setError(null)
    try {
      setFlags(await fetchFlaggedHardware())
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load flagged hardware.')
    } finally {
      setLoading(false)
    }
  }
  useEffect(() => {
    let active = true
    fetchFlaggedHardware()
      .then((data) => { if (active) setFlags(data) })
      .catch((loadError: Error) => { if (active) setError(loadError.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  async function removeFlag(flag: FlaggedHardware) {
    if (removing !== null || !window.confirm(`Remove ${flag.barcode} from the flagged list?`)) return
    setRemoving(flag.id)
    setError(null)
    try {
      const response = await fetch(`/api/flagged-hardware/${flag.id}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json()).error ?? 'Unable to remove hardware flag.')
      setFlags((current) => current.filter((item) => item.id !== flag.id))
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Unable to remove hardware flag.')
    } finally {
      setRemoving(null)
    }
  }

  return <div className="page flagged-hardware-page">
    <PageHeading title="Flagged hardware"><Link to="/add-hardware">Back to Add hardware data</Link><button type="button" className="secondary-button" disabled={loading || removing !== null} onClick={() => void loadFlags()}>Reload list</button></PageHeading>
    <p>Hardware flagged during single-hardware search or bulk assignment, with the reason for review. Flags stay here until you remove them; they do not create inventory records. A flag whose barcode now matches ADI HMS hardware (barcode or ADI hardware ID) is marked as found.</p>
    {error && <div className="notice error" role="alert">{error}</div>}
    {!loading && flags.some((flag) => flag.adiMatch) && <div className="notice"><CheckCircle2 size={18} /><span><strong>{flags.filter((flag) => flag.adiMatch).length}</strong> flagged barcode(s) found in ADI HMS.</span></div>}
    {loading ? <p>Loading flagged hardware...</p> : (!error || flags.length > 0) && <div className="table-card"><div className="table-scroll"><table className="status-table"><thead><tr><th>Barcode</th><th>Reason</th><th>Found in ADI HMS</th><th>Flagged at</th><th>Action</th></tr></thead><tbody>
      {flags.length ? flags.map((flag) => <tr key={flag.id} className={flag.adiMatch ? 'adi-row' : undefined}><td>{flag.barcode}</td><td>{flag.reason}</td><td>{flag.adiMatch ? <AdiFoundCell match={flag.adiMatch} /> : <span className="empty-value">Not found</span>}</td><td>{new Date(flag.flaggedAt).toLocaleString()}</td><td><button type="button" className="secondary-button" disabled={removing !== null} onClick={() => void removeFlag(flag)} aria-label={`Remove flag ${flag.barcode}`}>{removing === flag.id ? 'Removing...' : 'Remove flag'}</button></td></tr>) : <tr><td colSpan={5}>No flagged hardware.</td></tr>}
    </tbody></table></div></div>}
  </div>
}

function AdiFoundCell({ match }: { match: AdiFlagMatch }) {
  const location = match.cabinet ? `${match.cabinet} · drawer ${match.drawer}${match.slot && match.slot !== '-' ? ` · slot ${match.slot}` : ''}` : `No cabinet (${match.stockPosition || 'no stock position'})`
  return <span className="adi-found"><strong><span className="adi-badge">ADI</span> Found</strong><small>{match.hardwareId}{match.barcode && match.barcode !== match.hardwareId ? ` · ${match.barcode}` : ''} · {match.name} · {match.type}</small><small>{match.cabinet ? <Link to={`/room/cabinet/${encodeURIComponent(match.cabinet)}`}>{location}</Link> : location} · {match.status}</small></span>
}

function AddHardwareDataPage() {
  const [searchParams] = useSearchParams()
  const [dataMode, setDataMode] = useState<DataMode>('package')
  const [barcode, setBarcode] = useState(() => searchParams.get('barcode') ?? '')
  const [result, setResult] = useState<HardwareDataResult | null>(null)
  const [matches, setMatches] = useState<HardwareSearchMatch[]>([])
  const [cases, setCases] = useState<HardwareCase[]>([])
  const [form, setForm] = useState<HardwareDataForm>(blankHardwareDataForm)
  const [editing, setEditing] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [attachedInput, setAttachedInput] = useState('')
  const [attachedMembers, setAttachedMembers] = useState<PackageMember[]>([])
  const [attachmentError, setAttachmentError] = useState<string | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const searchInFlight = useRef(false)
  const [missingBarcode, setMissingBarcode] = useState<string | null>(null)
  const [flagNotice, setFlagNotice] = useState<string | null>(null)
  const [caseLoadError, setCaseLoadError] = useState<string | null>(null)
  // Barcode scanners that do not send Enter: a fast burst of keys is searched / attached automatically.
  const hardwareScan = useScanInput((value) => void runSearch(value))
  const attachedScan = useScanInput((value) => void addAttachedHardware(value))

  function closeMissingDialog() {
    setMissingBarcode(null)
    requestAnimationFrame(() => { searchInput.current?.focus(); searchInput.current?.select() })
  }

  useEffect(() => {
    fetch('/api/cases')
      .then((response) => { if (!response.ok) throw new Error('Unable to load hardware cases. Reload the page to try again.'); return response.json() })
      .then((data: HardwareCase[]) => setCases(data))
      .catch((loadError: Error) => setCaseLoadError(loadError.message))
  }, [])

  async function loadHardware(targetBarcode: string) {
    const response = await fetch(`/api/hardware-data/${encodeURIComponent(targetBarcode)}`)
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Hardware not found.')
    const data: HardwareDataResult = await response.json()
    setResult(data)
    setMatches([])
    setBarcode(data.hardware.barcode)
    setForm(physicalDataToForm(data.physicalData))
    setAttachedMembers(data.package?.members.filter((member) => member.role === 'attached') ?? [])
    setAttachedInput('')
    setAttachmentError(null)
  }

  async function searchHardware(event: React.FormEvent) {
    event.preventDefault()
    await runSearch(barcode)
  }

  async function runSearch(value: string) {
    hardwareScan.cancel()
    const query = value.trim()
    if (!query || searchInFlight.current || missingBarcode) return
    searchInFlight.current = true
    setLoading(true)
    setError(null)
    setFlagNotice(null)
    setEditing(false)
    try {
      const response = await fetch(`/api/hardware-data/search/results?q=${encodeURIComponent(query)}`)
      if (!response.ok) throw new Error('Unable to search for hardware.')
      const found: HardwareSearchMatch[] = await response.json()
      if (found.length === 0) {
        setMissingBarcode(query)
        throw new Error('No hardware matched that barcode or name.')
      }
      const exactBarcode = found.find((item) => item.barcode.toLowerCase() === query.toLowerCase())
      if (exactBarcode || found.length === 1) {
        await loadHardware((exactBarcode ?? found[0]).barcode)
      } else {
        setResult(null)
        setMatches(found)
      }
    } catch (searchError) {
      setResult(null)
      setMatches([])
      setError(searchError instanceof Error ? searchError.message : 'Unable to search for hardware.')
    } finally {
      searchInFlight.current = false
      setLoading(false)
      searchInput.current?.focus()
      searchInput.current?.select()
    }
  }

  async function chooseMatch(targetBarcode: string) {
    setLoading(true)
    setError(null)
    try {
      await loadHardware(targetBarcode)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load hardware.')
    } finally {
      setLoading(false)
    }
  }

  function selectCase(caseId: string) {
    const selected = cases.find((item) => String(item.id) === caseId)
    if (!selected) {
      setForm({ ...form, caseId })
      return
    }
    const lengthMm = selected.dimA
    const widthMm = selected.shape === 'rectangle' ? selected.dimB : selected.dimA
    setForm({
      ...form,
      caseId,
      lengthMm: String(lengthMm),
      widthMm: widthMm === null ? '' : String(widthMm),
      heightMm: String(selected.dimC),
    })
  }

  async function addAttachedHardware(value = attachedInput) {
    if (!result) return
    attachedScan.cancel()
    const target = value.trim()
    if (!target) return
    setAttachmentError(null)
    try {
      const response = await fetch(`/api/hardware-data/${encodeURIComponent(target)}`)
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Attached hardware was not found.')
      const attached: HardwareDataResult = await response.json()
      const primaryBarcode = result.package?.primaryBarcode ?? result.hardware.barcode
      if (attached.hardware.barcode.toLowerCase() === primaryBarcode.toLowerCase()) throw new Error('Primary hardware cannot be attached to itself.')
      if (attachedMembers.some((member) => member.barcode.toLowerCase() === attached.hardware.barcode.toLowerCase())) throw new Error('That hardware is already attached.')
      if (attached.package && attached.package.packageCode !== result.package?.packageCode) throw new Error(`Hardware ${attached.hardware.barcode} already belongs to package ${attached.package.packageCode}.`)
      setAttachedMembers([...attachedMembers, { ...attached.hardware, role: 'attached' }])
      setAttachedInput('')
    } catch (attachError) {
      setAttachmentError(attachError instanceof Error ? attachError.message : 'Unable to attach hardware.')
    }
  }

  async function saveData() {
    if (!result) return
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/hardware-data/${encodeURIComponent(result.hardware.barcode)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, attachedBarcodes: attachedMembers.map((member) => member.barcode) }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Unable to save hardware data.')
      const saved: HardwareDataResult = await response.json()
      setResult(saved)
      setForm(physicalDataToForm(saved.physicalData))
      setAttachedMembers(saved.package?.members.filter((member) => member.role === 'attached') ?? [])
      setEditing(false)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Unable to save hardware data.')
    } finally {
      setSaving(false)
    }
  }

  async function removePackage() {
    if (!result?.package) return
    const memberCount = result.package.members.length
    const confirmed = window.confirm(
      `Remove package ${result.package.packageCode}?\n\nThis will unassign ${memberCount} hardware item${memberCount === 1 ? '' : 's'} and clear the package case, gross weight, and dimensions. Hardware inventory records will not be deleted.`,
    )
    if (!confirmed) return
    setRemoving(true)
    setError(null)
    try {
      const response = await fetch(`/api/hardware-data/${encodeURIComponent(result.hardware.barcode)}/package`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Unable to remove the package.')
      const unassigned: HardwareDataResult = await response.json()
      setResult(unassigned)
      setForm(blankHardwareDataForm)
      setAttachedMembers([])
      setAttachedInput('')
      setEditing(false)
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : 'Unable to remove the package.')
    } finally {
      setRemoving(false)
    }
  }

  const length = Number(form.lengthMm)
  const width = Number(form.widthMm)
  const height = Number(form.heightMm)
  const editVolume = length > 0 && width > 0 && height > 0 ? length * width * height : null
  const data = result?.physicalData
  const showValue = (value: number | null | undefined, suffix: string) => value === null || value === undefined ? '—' : `${value.toLocaleString()} ${suffix}`

  if (dataMode === 'tray') return <TrayDataPage onSwitch={setDataMode} />

  return <div className="page hardware-data-page">
    <PageHeading title="Add hardware data" />
    <DataModeSwitch mode={dataMode} onChange={setDataMode} />
    {caseLoadError && <div className="notice error" role="alert">{caseLoadError}</div>}
    <div hidden={dataMode !== 'bulk'}><BulkBoxAssignment cases={cases} /></div>
    {dataMode === 'shelf' && <ShelfAssignment cases={cases} />}
    {dataMode === 'small' && <SmallShelfAssignment cases={cases} />}
    <div hidden={dataMode !== 'package'}>
    {flagNotice && <p role="status">{flagNotice}</p>}
    {missingBarcode && <MissingHardwareDialog barcode={missingBarcode} onClose={closeMissingDialog} onFlagged={() => { setFlagNotice(`${missingBarcode} is in the flagged hardware list.`); closeMissingDialog() }} />}
    <form className="barcode-search" onSubmit={searchHardware}>
      <label htmlFor="hardware-barcode">Hardware barcode or name</label>
      <div><Search size={19} /><input id="hardware-barcode" ref={searchInput} autoFocus value={barcode} onChange={(event) => { setBarcode(event.target.value); hardwareScan.onValueChange(event.target.value) }} onKeyDown={(event) => {
        hardwareScan.onKeyDown(event)
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          if (!event.repeat) void searchHardware(event)
        }
      }} placeholder="Scan a barcode (searches automatically), or type a barcode or name and press Enter" autoComplete="off" /><button type="submit" disabled={loading}>{loading ? 'Searching...' : 'Search'}</button></div>
    </form>
    {error && <div className="notice error"><span>{error}</span></div>}

    {matches.length > 0 && <section className="hardware-search-results">
      <div className="hardware-search-results-header"><strong>{matches.length} matches</strong><span>Select the correct hardware record</span></div>
      <div>{matches.map((item) => <button key={item.barcode} onClick={() => void chooseMatch(item.barcode)} disabled={loading}>
        <span><strong>{item.name || 'Unnamed hardware'}</strong><small>{item.barcode}</small></span>
        <span>{item.type || 'No type'}</span><span>{item.system || 'No tester'}</span><span>{item.location || 'No location'}</span>
      </button>)}</div>
    </section>}

    {result && <section className="hardware-data-result">
      <div className="hardware-data-header">
        <div><span className="record-label">{result.package ? `Package ${result.package.packageCode}` : 'New hardware package'}</span><h2>{result.hardware.name || 'Unnamed hardware'}</h2><p>{result.hardware.barcode} · {result.hardware.type || 'No type'} · {result.hardware.system || 'No tester'}</p></div>
        {!editing && <button onClick={() => setEditing(true)}><Pencil size={16} /> Edit data</button>}
      </div>
      <div className="hardware-location-line"><span>Current location</span><strong>{result.hardware.location || '—'}</strong><span>HWC location</span><strong>{result.package?.tray ? `${result.package.tray.cabinet} / ${result.package.tray.drawer} / Tray ${result.package.tray.trayNumber}` : [result.hardware.cabinet, result.hardware.drawer, result.hardware.slot].filter(Boolean).join(' / ') || '—'}</strong></div>

      {editing ? <div className="hardware-data-edit">
        <label>Hardware case<CaseCombobox cases={cases} value={form.caseId} onChange={selectCase} /></label>
        <label>Gross package weight (kg)<input type="text" inputMode="decimal" value={form.weightKg} onChange={(event) => setForm({ ...form, weightKg: event.target.value })} placeholder="Blank" /></label>
        <label>Length (mm)<input type="number" min="0" step="any" value={form.lengthMm} onChange={(event) => setForm({ ...form, lengthMm: event.target.value })} placeholder="Blank" /></label>
        <label>Width (mm)<input type="number" min="0" step="any" value={form.widthMm} onChange={(event) => setForm({ ...form, widthMm: event.target.value })} placeholder="Blank" /></label>
        <label>Height (mm)<input type="number" min="0" step="any" value={form.heightMm} onChange={(event) => setForm({ ...form, heightMm: event.target.value })} placeholder="Blank" /></label>
        <div className="hardware-volume-preview"><span>Calculated volume</span><strong>{editVolume === null ? '—' : formatVolume(editVolume)}</strong></div>
        <div className="attached-hardware-editor">
          <label>Attached hardware barcode<div><input value={attachedInput} onChange={(event) => { setAttachedInput(event.target.value); attachedScan.onValueChange(event.target.value) }} onKeyDown={(event) => { attachedScan.onKeyDown(event); if (event.key === 'Enter') { event.preventDefault(); if (!event.repeat) void addAttachedHardware() } }} placeholder="Scan barcode (attaches automatically) or type and press Enter" autoComplete="off" spellCheck={false} /><button type="button" onClick={() => void addAttachedHardware()}><Plus size={15} /> Attach</button></div></label>
          {attachmentError && <p>{attachmentError}</p>}
          <div className="attached-member-list">{attachedMembers.length === 0 ? <span>No attached hardware</span> : attachedMembers.map((member) => <div key={member.barcode}><span><strong>{member.name || 'Unnamed hardware'}</strong><small>{member.barcode} · {member.type}</small></span><button type="button" onClick={() => setAttachedMembers(attachedMembers.filter((item) => item.barcode !== member.barcode))} aria-label={`Remove ${member.barcode}`}><X size={15} /></button></div>)}</div>
        </div>
        <div className="hardware-edit-actions">
          {result.package && <button className="subtle-danger" onClick={() => void removePackage()} disabled={removing}><Trash size={13} /> {removing ? 'Removing...' : 'Remove package'}</button>}
          <div className="hardware-edit-primary"><button className="secondary-button" onClick={() => { setForm(physicalDataToForm(result.physicalData)); setAttachedMembers(result.package?.members.filter((member) => member.role === 'attached') ?? []); setEditing(false) }}>Cancel</button><button onClick={() => void saveData()} disabled={saving}><Save size={16} /> {saving ? 'Saving...' : 'Save package'}</button></div>
        </div>
      </div> : <div className="hardware-data-grid">
        <div><span>Package code</span><strong>{result.package?.packageCode ?? '—'}</strong><small>{result.package ? `${result.package.members.length} hardware item${result.package.members.length === 1 ? '' : 's'}` : ''}</small></div>
        <div><span>Hardware case</span><strong>{data?.caseName ?? '—'}</strong><small>{data?.caseCode ?? ''}</small></div>
        <div><span>Gross weight</span><strong>{showValue(data?.weightKg, 'kg')}</strong></div>
        <div><span>Length</span><strong>{showValue(data?.lengthMm, 'mm')}</strong></div>
        <div><span>Width</span><strong>{showValue(data?.widthMm, 'mm')}</strong></div>
        <div><span>Height</span><strong>{showValue(data?.heightMm, 'mm')}</strong></div>
        <div><span>Volume</span><strong>{data?.volumeMm3 === null || data?.volumeMm3 === undefined ? '—' : formatVolume(data.volumeMm3)}</strong></div>
      </div>}
      {!editing && result.package && <div className="package-members"><span className="record-label">Hardware in this package</span>{result.package.members.map((member) => <div key={member.barcode}><span className={`member-role ${member.role}`}>{member.role}</span><strong>{member.name || 'Unnamed hardware'}</strong><small>{member.barcode} · {member.type}</small></div>)}</div>}
    </section>}
    </div>
  </div>
}

function GraphTabs({ id, label, options, value, onChange }: { id: string, label: string, options: { id: string, label: string }[], value: string, onChange: (value: string) => void }) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  return <div className="documentation-tabs" role="tablist" aria-label={label}>{options.map((option, index) => <button key={option.id} ref={(element) => { buttons.current[index] = element }} id={`${id}-tab-${option.id}`} role="tab" type="button" aria-selected={value === option.id} aria-controls={`${id}-panel`} tabIndex={value === option.id ? 0 : -1} onClick={() => onChange(option.id)} onKeyDown={(event) => {
    let next: number
    if (event.key === 'ArrowRight') next = (index + 1) % options.length
    else if (event.key === 'ArrowLeft') next = (index + options.length - 1) % options.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = options.length - 1
    else return
    event.preventDefault()
    onChange(options[next].id)
    buttons.current[next]?.focus()
  }}>{option.label}</button>)}</div>
}

function MeasurementGraphs({ status }: { status: DocumentationStatus }) {
  const [metric, setMetric] = useState('volume')
  const [category, setCategory] = useState<string | null>(null)
  const [selectedCode, setSelectedCode] = useState<string | null>(null)
  const categories = status.types.map((item) => item.category).sort((a, b) => a.localeCompare(b))
  const isVolume = metric === 'volume'
  const measurementLabel = isVolume ? 'Volume (cm³)' : 'Gross weight (kg)'
  const points = status.measurementPoints
    .filter((point) => category === null || point.category === category)
    .flatMap((point) => {
      const value = isVolume ? point.volumeCm3 : point.weightKg
      return value === null ? [] : [{ ...point, value }]
    })
    .sort((a, b) => a.packageCode.localeCompare(b.packageCode, undefined, { numeric: true }))
  const total = category !== null ? status.types.find((item) => item.category === category)?.total ?? 0 : status.hardware.total
  const selected = points.find((point) => point.packageCode === selectedCode)
  const colors = new Map(categories.map((name, index) => [name, `hsl(${(index * 137.508) % 360} 65% 35%)`]))
  const format = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 5 })
  const tickLabel = (value: number) => value.toLocaleString(undefined, { notation: 'compact', maximumSignificantDigits: 4 })
  const maximum = points.reduce((value, point) => Math.max(value, point.value), 0)
  const yMax = maximum > 0 ? maximum * 1.05 : 1
  const describe = (point: MeasurementPoint & { value: number }) => `${point.packageCode} - ${point.barcode} - ${point.name || 'Unnamed hardware'} - ${point.category}: ${format(point.value)} ${isVolume ? 'cm³' : 'kg'}`
  const typeOptions = [{ id: 'all', label: 'All hardware types' }, ...categories.map((name, index) => ({ id: String(index), label: name || 'Unspecified type' }))]
  const typeId = category !== null ? String(categories.indexOf(category)) : 'all'

  return <div className="measurement-scatter">
    <div className="documentation-section-heading"><div><ChartNoAxesColumn size={20} /><h2>Measurement distributions</h2></div><span>One dot per package; type is based on the primary hardware.</span></div>
    <GraphTabs id="measurement-metric" label="Measurement" options={[{ id: 'volume', label: 'Volume' }, { id: 'weight', label: 'Weight' }]} value={metric} onChange={(value) => { setMetric(value); setSelectedCode(null) }} />
    <div id="measurement-metric-panel" role="tabpanel" aria-labelledby={`measurement-metric-tab-${metric}`} tabIndex={0}>
    <div id="measurement-type-panel" role="tabpanel" aria-labelledby={`measurement-type-tab-${typeId}`} tabIndex={0}>
    <p role="status">{points.length.toLocaleString()} packages plotted; {(total - points.length).toLocaleString()} records excluded because {isVolume ? 'volume' : 'weight'} is missing or invalid.</p>
    <p>{measurementLabel} is on the vertical axis. Packages are arranged by package code along the horizontal axis; their position is an index, not time or another measurement. Only the selected measurement is required. Hover, focus, or tap a dot for its details.</p>
    {points.length ? <>
      <div className="scatter-chart-scroll">
        <svg className="scatter-chart" viewBox="0 0 900 480" role="group" aria-labelledby="scatter-title scatter-description">
          <title id="scatter-title">Package {isVolume ? 'volume' : 'weight'} distribution</title>
          <desc id="scatter-description">{points.length} packages. Horizontal axis: package index, ordered by package code. Vertical axis: {measurementLabel}. Colors represent hardware types. Exact values are also in the data table below.</desc>
          {[0, 1, 2, 3, 4, 5].map((tick) => {
            const x = 95 + tick * 150
            const y = 405 - tick * 70
            return <g key={tick} className="scatter-grid">
              <line x1={x} y1={55} x2={x} y2={405} /><line x1={95} y1={y} x2={845} y2={y} />
              <text x={83} y={y + 4} textAnchor="end">{tickLabel(yMax * tick / 5)}</text>
            </g>
          })}
          {[...new Set(Array.from({ length: Math.min(6, points.length) }, (_, index) => Math.round(index * (points.length - 1) / Math.max(1, Math.min(6, points.length) - 1))))].map((index) => <text key={index} x={points.length === 1 ? 470 : 95 + index / (points.length - 1) * 750} y={428} textAnchor="middle">{index + 1}</text>)}
          <path d="M95 55V405H845" fill="none" stroke="#333" />
          <text x={470} y={466} textAnchor="middle">Package index (ordered by package code)</text>
          <text transform="translate(22 230) rotate(-90)" textAnchor="middle">{measurementLabel}</text>
          {points.map((point, index) => <circle key={point.packageCode} cx={points.length === 1 ? 470 : 95 + index / (points.length - 1) * 750} cy={405 - point.value / yMax * 350} r={selectedCode === point.packageCode ? 7 : 5} fill={colors.get(point.category)} fillOpacity={0.75} stroke={selectedCode === point.packageCode ? '#000' : '#fff'} tabIndex={0} role="button" aria-label={describe(point)} onMouseEnter={() => setSelectedCode(point.packageCode)} onFocus={() => setSelectedCode(point.packageCode)} onClick={() => setSelectedCode(point.packageCode)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedCode(point.packageCode) } }}><title>{describe(point)}</title></circle>)}
        </svg>
      </div>
      <div className="scatter-selection" aria-live="polite">{selected ? describe(selected) : `Select a dot to see its package, barcode, hardware type, and ${isVolume ? 'volume' : 'weight'}.`}</div>
      <ul className="scatter-legend" aria-label="Hardware type colors">{categories.filter((name) => points.some((point) => point.category === name)).map((name) => <li key={name}><span style={{ backgroundColor: colors.get(name) }} />{name}</li>)}</ul>
    </> : <div className="scatter-empty">No packages with {isVolume ? 'volume' : 'weight'} recorded for this selection. Add this measurement in Add hardware data to populate the graph.</div>}
    </div>
    </div>
    <h3>Hardware type</h3>
    <GraphTabs id="measurement-type" label="Graph hardware type" options={typeOptions} value={typeId} onChange={(value) => { setCategory(value === 'all' ? null : categories[Number(value)]); setSelectedCode(null) }} />
    {points.length > 0 && <details className="scatter-data"><summary>View plotted data ({points.length.toLocaleString()} packages)</summary><div className="table-card"><div className="table-scroll"><table className="status-table"><thead><tr><th>Package</th><th>Barcode</th><th>Hardware name</th><th>Hardware type</th><th>{measurementLabel}</th></tr></thead><tbody>{points.map((point) => <tr key={point.packageCode}><td>{point.packageCode}</td><td>{point.barcode}</td><td>{point.name || 'Unnamed hardware'}</td><td>{point.category}</td><td>{format(point.value)}</td></tr>)}</tbody></table></div></div></details>}
  </div>
}

const documentationTabs = [
  { id: 'cases', label: 'Cases identified', icon: Boxes },
  { id: 'weights', label: 'Weight documentation', icon: ClipboardList },
  { id: 'cabinets', label: 'By cabinet', icon: Building2 },
  { id: 'measurements', label: 'Measurements', icon: ChartNoAxesColumn },
  { id: 'scatter', label: 'Measurement graphs', icon: ChartNoAxesColumn },
] as const

function DocumentationStatusPage() {
  const [status, setStatus] = useState<DocumentationStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<typeof documentationTabs[number]['id']>('cases')
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    fetch('/api/documentation-status')
      .then((response) => { if (!response.ok) throw new Error('Unable to load documentation status.'); return response.json() })
      .then((data: DocumentationStatus) => { setStatus(data); setError(null) })
      .catch((loadError: Error) => setError(loadError.message))
  }, [])

  const percent = (complete: number, total: number) => total ? Math.round((complete / total) * 10000) / 100 : 0
  const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 })
  const range = (minimum: number, maximum: number) => minimum === maximum ? `${number(minimum)} mm` : `${number(minimum)}–${number(maximum)} mm`

  return <div className="page documentation-page">
    <PageHeading title="Documentation status" />
    {error && <div className="notice error"><span>{error}</span></div>}
    {!status && !error && <p>Loading documentation status...</p>}
    {status && <>
      <section className="documentation-summary">
        <div className="documentation-metric">
          <div><span>Case types documented</span><strong>{status.boxes.documented}</strong><small>of {status.boxes.total}</small></div>
          <div className="documentation-progress"><i style={{ width: `${percent(status.boxes.documented, status.boxes.total)}%` }} /></div>
          <p><b>{status.boxes.remaining}</b> remaining · {percent(status.boxes.documented, status.boxes.total)}% complete</p>
        </div>
        <div className="documentation-metric">
          <div><span>Hardware cases identified</span><strong>{status.hardware.caseIdentified.toLocaleString()}</strong><small>of {status.hardware.total.toLocaleString()}</small></div>
          <div className="documentation-progress"><i style={{ width: `${percent(status.hardware.caseIdentified + status.hardware.smallClass, status.hardware.total)}%` }} /></div>
          <p>+ <b>{status.hardware.smallClass.toLocaleString()}</b> small class · <b>{status.hardware.caseRemaining.toLocaleString()}</b> remaining · {percent(status.hardware.caseIdentified + status.hardware.smallClass, status.hardware.total)}% covered</p>
        </div>
        <div className="documentation-metric">
          <div><span>Hardware weights entered</span><strong>{status.hardware.weightDocumented.toLocaleString()}</strong><small>of {status.hardware.total.toLocaleString()}</small></div>
          <div className="documentation-progress"><i style={{ width: `${percent(status.hardware.weightDocumented, status.hardware.total)}%` }} /></div>
          <p><b>{status.hardware.weightRemaining.toLocaleString()}</b> remaining · {percent(status.hardware.weightDocumented, status.hardware.total)}% complete</p>
        </div>
      </section>

      <div className="documentation-tabs" role="tablist" aria-label="Documentation tables">
        {documentationTabs.map(({ id, label, icon: Icon }, index) => <button key={id} ref={(element) => { tabButtons.current[index] = element }} type="button" role="tab" id={`documentation-tab-${id}`} aria-selected={activeTab === id} aria-controls={`documentation-panel-${id}`} tabIndex={activeTab === id ? 0 : -1} onClick={() => setActiveTab(id)} onKeyDown={(event) => {
          let nextIndex: number
          if (event.key === 'ArrowRight') nextIndex = (index + 1) % documentationTabs.length
          else if (event.key === 'ArrowLeft') nextIndex = (index + documentationTabs.length - 1) % documentationTabs.length
          else if (event.key === 'Home') nextIndex = 0
          else if (event.key === 'End') nextIndex = documentationTabs.length - 1
          else return
          event.preventDefault()
          setActiveTab(documentationTabs[nextIndex].id)
          tabButtons.current[nextIndex]?.focus()
        }}><Icon size={16} />{label}</button>)}
      </div>

      <section className="documentation-section" role="tabpanel" id="documentation-panel-cases" aria-labelledby="documentation-tab-cases" hidden={activeTab !== 'cases'} tabIndex={0}>
        <div className="documentation-section-heading"><div><Boxes size={20} /><h2>Hardware cases identified by hardware type</h2></div><span>Cabinets {status.scope} only. Each package counts once; unassigned hardware counts individually. An identified case is an assigned box type; small class is unregistered hardware on small-hardware shelves.</span></div>
        <div className="table-card"><div className="table-scroll"><table className="status-table"><thead><tr><th><span>Hardware type</span></th><th><span>Total hardware</span></th><th><span>Case identified</span></th><th><span>Small class</span></th><th><span>Case remaining</span></th><th><span>Completion</span></th></tr></thead><tbody>{status.types.map((item) => <tr key={item.category}>
          <td><strong>{item.category}</strong></td><td>{item.total.toLocaleString()}</td><td>{item.caseIdentified.toLocaleString()}</td><td>{item.smallClass.toLocaleString()}</td><td>{item.caseRemaining.toLocaleString()}</td><td><div className="table-progress"><i style={{ width: `${percent(item.caseIdentified + item.smallClass, item.total)}%` }} /><span>{percent(item.caseIdentified + item.smallClass, item.total)}%</span></div></td>
        </tr>)}</tbody></table></div></div>
      </section>

      <section className="documentation-section" role="tabpanel" id="documentation-panel-weights" aria-labelledby="documentation-tab-weights" hidden={activeTab !== 'weights'} tabIndex={0}>
        <div className="documentation-section-heading"><div><ClipboardList size={20} /><h2>Weight documentation by hardware type</h2></div><span>Saved weight records compared with inventory totals</span></div>
        <div className="table-card"><div className="table-scroll"><table className="status-table"><thead><tr><th><span>Hardware type</span></th><th><span>Total hardware</span></th><th><span>Weight entered</span></th><th><span>Weight remaining</span></th><th><span>Completion</span></th></tr></thead><tbody>{status.types.map((item) => <tr key={item.category}>
          <td><strong>{item.category}</strong></td><td>{item.total.toLocaleString()}</td><td>{item.weightDocumented.toLocaleString()}</td><td>{item.weightRemaining.toLocaleString()}</td><td><div className="table-progress"><i style={{ width: `${percent(item.weightDocumented, item.total)}%` }} /><span>{percent(item.weightDocumented, item.total)}%</span></div></td>
        </tr>)}</tbody></table></div></div>
      </section>

      <section className="documentation-section" role="tabpanel" id="documentation-panel-cabinets" aria-labelledby="documentation-tab-cabinets" hidden={activeTab !== 'cabinets'} tabIndex={0}>
        <div className="documentation-section-heading"><div><Building2 size={20} /><h2>Documentation by cabinet</h2></div><span>Each package counts once, using its tray cabinet when assigned; otherwise its primary hardware cabinet.</span></div>
        <div className="table-card"><div className="table-scroll"><table className="status-table"><thead><tr><th><span>Cabinet</span></th><th><span>Total records</span></th><th><span>Cases identified + small class</span></th><th><span>Weights entered</span></th><th><span>Dimensions documented</span></th></tr></thead><tbody>
          {status.cabinets.length ? status.cabinets.map((item) => <tr key={item.cabinet}>
            <td><strong>{item.cabinet || 'No cabinet'}</strong></td><td>{item.total.toLocaleString()}</td>
            {([
              [item.caseIdentified + item.smallClass, item.caseRemaining],
              [item.weightDocumented, item.weightRemaining],
              [item.dimensionDocumented, item.dimensionRemaining],
            ]).map(([documented, remaining], index) => <td key={index}><strong>{documented.toLocaleString()} of {item.total.toLocaleString()}</strong><div className="table-progress"><i style={{ width: `${percent(documented, item.total)}%` }} /><span>{percent(documented, item.total)}%</span></div><small>{remaining.toLocaleString()} remaining{index === 0 && item.smallClass ? ` · ${item.smallClass.toLocaleString()} small class` : ''}</small></td>)}
          </tr>) : <tr><td colSpan={5}>No cabinet records available.</td></tr>}
        </tbody></table></div></div>
      </section>

      <section className="documentation-section" role="tabpanel" id="documentation-panel-measurements" aria-labelledby="documentation-tab-measurements" hidden={activeTab !== 'measurements'} tabIndex={0}>
        <div className="documentation-section-heading"><div><ChartNoAxesColumn size={20} /><h2>Documented hardware measurements</h2></div><span>Averages and ranges use saved records only</span></div>
        <div className="table-card"><div className="table-scroll"><table className="status-table measurement-table"><thead><tr><th><span>Hardware type</span></th><th><span>Average weight</span></th><th><span>Length range</span></th><th><span>Width range</span></th><th><span>Height range</span></th><th><span>Size samples</span></th><th><span>Different boxes</span></th></tr></thead><tbody>{status.types.map((item) => <tr key={item.category}>
          <td><strong>{item.category}</strong></td><td>{item.averageWeightKg === null ? '—' : `${number(item.averageWeightKg)} kg`}</td><td>{item.sizeRange ? range(item.sizeRange.minLength, item.sizeRange.maxLength) : '—'}</td><td>{item.sizeRange ? range(item.sizeRange.minWidth, item.sizeRange.maxWidth) : '—'}</td><td>{item.sizeRange ? range(item.sizeRange.minHeight, item.sizeRange.maxHeight) : '—'}</td><td>{item.dimensionDocumented.toLocaleString()}</td><td>{item.differentBoxes.toLocaleString()}</td>
        </tr>)}</tbody></table></div></div>
      </section>
      <section className="documentation-section" role="tabpanel" id="documentation-panel-scatter" aria-labelledby="documentation-tab-scatter" hidden={activeTab !== 'scatter'} tabIndex={0}>
        {activeTab === 'scatter' && <MeasurementGraphs status={status} />}
      </section>
    </>}
  </div>
}

function BeaverWalker() {
  return <div className="beaver-stage" role="img" aria-label="Beaver wearing a hard hat and carrying lumber beside a construction frame">
    <svg className="beaver-build" viewBox="0 0 560 260" aria-hidden="true">
      <defs>
        <linearGradient id="fur" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#9b6555" />
          <stop offset="1" stopColor="#66423e" />
        </linearGradient>
        <linearGradient id="tail" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#69505a" />
          <stop offset="1" stopColor="#3e3543" />
        </linearGradient>
        <linearGradient id="timber" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#e7ad62" />
          <stop offset="1" stopColor="#bd7539" />
        </linearGradient>
      </defs>

      <g className="timber-stack">
        <rect x="17" y="207" width="121" height="23" rx="3" fill="url(#timber)" />
        <path d="M29 214h94M43 222h68" stroke="#a45f30" strokeWidth="3" strokeLinecap="round" opacity=".55" />
        <rect x="29" y="182" width="116" height="23" rx="3" fill="url(#timber)" />
        <path d="M41 189h91M58 197h63" stroke="#a45f30" strokeWidth="3" strokeLinecap="round" opacity=".55" />
        <rect x="18" y="157" width="105" height="23" rx="3" fill="url(#timber)" />
        <path d="M30 164h79M39 172h52" stroke="#a45f30" strokeWidth="3" strokeLinecap="round" opacity=".55" />
      </g>

      <g className="construction-frame" fill="url(#timber)" stroke="#a96534" strokeWidth="2">
        <rect x="422" y="39" width="20" height="197" rx="2" />
        <rect x="520" y="39" width="20" height="197" rx="2" />
        <rect x="405" y="31" width="151" height="22" rx="2" />
        <rect x="426" y="91" width="110" height="17" rx="2" />
        <rect x="426" y="151" width="110" height="17" rx="2" />
        <path d="M437 46l91 119" fill="none" stroke="#c58243" strokeWidth="13" />
        <path d="M427 38h124M432 98h98M432 158h98" stroke="#f0bd76" strokeWidth="3" opacity=".7" />
      </g>

      <g className="beaver-character">
        <g className="beaver-tail">
          <ellipse cx="204" cy="207" rx="54" ry="27" transform="rotate(16 204 207)" fill="url(#tail)" />
          <path d="M165 194l72 27M177 182l68 25M178 222l44-34M202 231l39-31" fill="none" stroke="#8a7077" strokeWidth="3" opacity=".48" />
        </g>
        <ellipse cx="282" cy="174" rx="68" ry="66" fill="url(#fur)" />
        <ellipse cx="273" cy="218" rx="26" ry="13" fill="#4a3438" />
        <ellipse cx="326" cy="218" rx="26" ry="13" fill="#4a3438" />
        <circle cx="300" cy="105" r="48" fill="url(#fur)" />
        <circle cx="267" cy="79" r="14" fill="#68433f" />
        <circle cx="267" cy="79" r="7" fill="#c48770" />
        <ellipse cx="328" cy="117" rx="31" ry="25" fill="#c99373" />
        <ellipse cx="349" cy="106" rx="14" ry="11" fill="#40313a" />
        <circle cx="315" cy="91" r="5" fill="#271f27" />
        <circle cx="317" cy="89" r="1.5" fill="#fff" />
        <path d="M329 129q12 8 22 0" fill="none" stroke="#563b3b" strokeWidth="3" strokeLinecap="round" />
        <path d="M326 129v18h12l2-16z" fill="#fff8e9" stroke="#d8c6ad" strokeWidth="2" />
        <path d="M340 131v16h11l-1-17z" fill="#fff8e9" stroke="#d8c6ad" strokeWidth="2" />

        <g className="beaver-hat">
          <path d="M263 68c2-28 18-43 40-43s39 15 41 43z" fill="#f7b914" stroke="#d99100" strokeWidth="3" />
          <path d="M279 64V38M303 61V28M327 64V39" fill="none" stroke="#ffd95a" strokeWidth="7" strokeLinecap="round" />
          <rect x="254" y="63" width="101" height="14" rx="7" fill="#f2aa08" stroke="#d99100" strokeWidth="3" />
        </g>

        <g className="carried-lumber">
          <rect x="266" y="146" width="154" height="31" rx="4" transform="rotate(-10 266 146)" fill="url(#timber)" stroke="#a96534" strokeWidth="2" />
          <path d="M287 155l108-19M298 166l80-14" stroke="#f0be78" strokeWidth="3" strokeLinecap="round" opacity=".7" />
        </g>
        <ellipse cx="288" cy="155" rx="19" ry="13" transform="rotate(-14 288 155)" fill="#774a43" />
        <ellipse cx="349" cy="145" rx="19" ry="13" transform="rotate(-14 349 145)" fill="#774a43" />
      </g>
    </svg>
  </div>
}

function UnderConstruction({ title }: { title: string }) {
  return <div className="construction"><BeaverWalker /><h1>{title}</h1><p>This area is under construction. It will be connected after the room and inventory workflow is established.</p><Link to="/">Return home</Link></div>
}

function AppShell() {
  const { refreshing, hardware, loaded, error, reloadSnapshot, lastUpdated } = useInventory()
  return <div className="app-shell"><header className="topbar">
    <Link to="/" className="brand"><img className="brand-logo" src="/adi-logo.svg" alt="Analog Devices" /><span>Hardware Map</span></Link>
    <nav aria-label="Primary navigation"><NavLink to="/"><Home size={18} /> Home</NavLink><NavLink to="/room"><Building2 size={18} /> HWC Room</NavLink><NavLink to="/hardware"><Database size={18} /> Database</NavLink></nav>
    {refreshing && <span className="sync-state"><RefreshCw size={15} className="spin" /> Updating data</span>}
  </header><main><Routes>
    <Route path="/" element={<HomePage />} /><Route path="/hardware" element={<HardwareDatabasePage />} /><Route path="/room" element={<RoomPage />} />
    <Route path="/hardware-summary" element={<HardwareSummaryPage hardware={hardware} inventoryReady={loaded} inventoryError={error} lastUpdated={lastUpdated} />} />
    <Route path="/case-relations" element={<CaseRelationAnalysisPage hardware={hardware} inventoryReady={loaded} inventoryError={error} reloadSnapshot={reloadSnapshot} />} />
    <Route path="/matching-sample" element={<MatchingSamplePage hardware={hardware} inventoryReady={loaded} inventoryError={error} reloadSnapshot={reloadSnapshot} />} />
    <Route path="/shelf-cases" element={<ShelfCasesPage hardware={hardware} />} /><Route path="/shelf-cases/:cabinetName" element={<ShelfCabinetPage hardware={hardware} />} /><Route path="/shelf-cases/:cabinetName/:shelf" element={<ShelfDetailPage hardware={hardware} />} />
    <Route path="/room/cabinet/:cabinetName" element={<CabinetPage />} /><Route path="/configuration" element={<UnderConstruction title="Other configuration" />} /><Route path="/cases" element={<CasesListPage />} /><Route path="/cases/:caseId" element={<CaseDetailPage />} /><Route path="/add-hardware" element={<AddHardwareDataPage />} /><Route path="/documentation-status" element={<DocumentationStatusPage />} /><Route path="/flagged-hardware" element={<FlaggedHardwarePage />} />
  </Routes></main></div>
}

export default function WsHardwareApp() {
  return <BrowserRouter><InventoryProvider><AppShell /></InventoryProvider></BrowserRouter>
}