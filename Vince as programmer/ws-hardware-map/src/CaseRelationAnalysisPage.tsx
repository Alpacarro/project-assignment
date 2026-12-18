import { useEffect, useMemo, useState } from 'react'
import { Boxes, Layers } from 'lucide-react'
import { LargeCasesAnalysis } from './LargeCasesAnalysis'
import { summarizeCaseRelations, type CaseRelationHardware } from './case-relations'

type Props = {
  hardware: readonly CaseRelationHardware[]
  inventoryReady: boolean
  inventoryError: string | null
  reloadSnapshot: () => Promise<void>
}

export function CaseRelationAnalysisPage({ hardware, inventoryReady, inventoryError, reloadSnapshot }: Props) {
  const [activeTab, setActiveTab] = useState<'relations' | 'large'>('relations')
  const [tester, setTester] = useState('all')
  const [reloadError, setReloadError] = useState<string | null>(null)
  const summary = useMemo(() => summarizeCaseRelations(hardware), [hardware])

  useEffect(() => {
    let active = true
    reloadSnapshot().then(() => { if (active) setReloadError(null) }).catch((error: Error) => {
      if (active) setReloadError(`Unable to reload case links: ${error.message}`)
    })
    return () => { active = false }
  }, [reloadSnapshot])

  const rows = tester === 'all' ? summary.rows : summary.rows.filter((row) => row.tester.toUpperCase() === tester)
  const cases = tester === 'all' ? summary.cases : summary.cases.filter((row) => row.tester.toUpperCase() === tester)
  return <div className="page documentation-page">
    <div className="page-heading"><h1>Hardware case relation analysis</h1></div>
    <div className="documentation-tabs" role="tablist" aria-label="Case analyses">
      {([{ id: 'relations', label: 'Tester and case relations', icon: Boxes }, { id: 'large', label: 'Large cases', icon: Layers }] as const).map(({ id, label, icon: Icon }) =>
        <button key={id} type="button" role="tab" id={`case-analysis-tab-${id}`} aria-selected={activeTab === id} aria-controls={`case-analysis-panel-${id}`} tabIndex={activeTab === id ? 0 : -1}
          onClick={() => setActiveTab(id)}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const next = event.key === 'Home' ? 'relations' : event.key === 'End' ? 'large' : id === 'relations' ? 'large' : 'relations'
            setActiveTab(next)
            document.getElementById(`case-analysis-tab-${next}`)?.focus()
          }}><Icon size={16} />{label}</button>)}
    </div>
    <section className="documentation-section" role="tabpanel" id="case-analysis-panel-relations" aria-labelledby="case-analysis-tab-relations" hidden={activeTab !== 'relations'} tabIndex={0}>
      {(inventoryError || reloadError) && <div className="notice error"><span>{reloadError || inventoryError}</span></div>}
      {!inventoryReady && !inventoryError && <p>Loading hardware and case links...</p>}
      {inventoryReady && <>
        <div className="notice"><Boxes size={18} /><span>
          Maxim WS/CSP inventory only; ADI-only hardware is excluded. Based on recorded package-to-case links, not observed retrievals or a complete census.
          {' '}{summary.packageCount.toLocaleString()} identified physical packages cover {summary.hardwareCount.toLocaleString()} distinct hardware barcodes;
          {' '}{summary.unidentifiedCount.toLocaleString()} barcodes have no identified case.
          {' '}A shared package is counted once per tester, case, and hardware type it contains, so category counts can overlap. Tray cases are not substituted for package cases.
        </span></div>
        <div className="documentation-section-heading"><div><Boxes size={20} /><h2>Overview by tester</h2></div><span>Distinct identified packages and hardware barcodes in the inventory snapshot</span></div>
        <div className="table-card"><div className="table-scroll"><table className="analysis-table"><thead><tr><th>Tester</th><th className="num">Identified cases</th><th className="num">Case types</th><th className="num">Hardware barcodes</th><th className="num">Case unidentified</th></tr></thead><tbody>
          {summary.testers.length ? summary.testers.map((row) => <tr key={row.tester}><td><strong>{row.tester || 'Unspecified tester'}</strong></td><td className="num">{row.packages.toLocaleString()}</td><td className="num">{row.caseTypes.toLocaleString()}</td><td className="num">{row.hardware.toLocaleString()}</td><td className="num">{row.unidentified.toLocaleString()}</td></tr>) : <tr><td colSpan={5}>No inventory records available.</td></tr>}
        </tbody></table></div></div>
        <div className="documentation-section-heading"><div><Layers size={20} /><h2>Case types by tester</h2></div><span>Each package is counted once per tester and case type, even if it contains different hardware types</span></div>
        <label className="scatter-filter">Tester
          <select value={tester} onChange={(event) => setTester(event.target.value)}>
            <option value="all">All testers</option>
            {summary.testers.map((row) => <option key={row.tester} value={row.tester.toUpperCase()}>{row.tester || 'Unspecified tester'}</option>)}
          </select>
        </label>
        <div className="table-card"><div className="table-scroll"><table className="analysis-table"><thead><tr><th>Tester</th><th>Case type</th><th className="num">Identified cases</th><th className="num">Hardware barcodes</th></tr></thead><tbody>
          {cases.length ? cases.map((row) => <tr key={JSON.stringify([row.tester, row.caseCode, row.caseName])}>
            <td>{row.tester || 'Unspecified tester'}</td><td>{row.caseCode || row.caseName ? [row.caseCode, row.caseName].filter(Boolean).join(' – ') : 'Case not identified'}</td><td className="num">{row.packages.toLocaleString()}</td><td className="num">{row.hardware.toLocaleString()}</td>
          </tr>) : <tr><td colSpan={4}>No matching cases.</td></tr>}
        </tbody></table></div></div>
        <div className="documentation-section-heading"><div><Boxes size={20} /><h2>Hardware types in each case type</h2></div><span>Package counts can overlap between hardware types</span></div>
        <div className="table-card"><div className="table-scroll"><table className="analysis-table"><thead><tr><th>Tester</th><th>Case type</th><th>Hardware type</th><th className="num">Identified cases</th><th className="num">Hardware barcodes</th></tr></thead><tbody>
          {rows.length ? rows.map((row) => <tr key={JSON.stringify([row.tester, row.caseCode, row.caseName, row.hardwareType])}>
            <td>{row.tester || 'Unspecified tester'}</td><td>{row.caseCode || row.caseName ? [row.caseCode, row.caseName].filter(Boolean).join(' – ') : 'Case not identified'}</td><td>{row.hardwareType || 'Unspecified hardware type'}</td><td className="num">{row.packages.toLocaleString()}</td><td className="num">{row.hardware.toLocaleString()}</td>
          </tr>) : <tr><td colSpan={5}>No matching case relations.</td></tr>}
        </tbody></table></div></div>
      </>}
    </section>
    <section className="documentation-section" role="tabpanel" id="case-analysis-panel-large" aria-labelledby="case-analysis-tab-large" hidden={activeTab !== 'large'} tabIndex={0}>
      {activeTab === 'large' && <LargeCasesAnalysis />}
    </section>
  </div>
}
