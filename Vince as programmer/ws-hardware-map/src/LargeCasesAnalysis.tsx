import { useEffect, useState } from 'react'
import { Boxes, Layers, PackagePlus, Search } from 'lucide-react'

type Ranked = { label: string, count: number, share: number }
type Item = { barcode: string, name: string, type: string, system: string, cabinet: string, drawer: string }
type CaseTypeRow = {
  caseId: number, name: string, code: string, dims: (number | null)[], cases: number, attached: number,
  types: Ranked[], testers: Ranked[], examples: { code: string, primary: Item | null, attached: Item[] }[]
}
type ClassRow = {
  heightClass: number, label: string, cases: number, hardware: number, attached: number,
  types: Ranked[], testers: Ranked[], combos: { type: string, tester: string, count: number, share: number }[], caseTypes: CaseTypeRow[]
}
type AttachedRow = {
  type: string, links: number, inLarge: number, sameTesterShare: number, sameShelfShare: number,
  hosts: Ranked[], testers: Ranked[], examples: { name: string, host: string, caseName: string }[]
}
type LeftoverRow = {
  type: string, unmatched: number, likelyAttached: number, typeOnly: number, attachedType: boolean, recordedPrimary: number, recordedAttached: number,
  shelves: number, testers: Ranked[], examples: { barcode: string, name: string, shelf: string, likely: boolean }[]
}
export type LargeCaseAnalysis = {
  largeMinClass: number
  totals: { cases: number, attached: number, withAttached: number, links: number, shelves: number, unmatched: number, likelyAttached: number }
  classes: ClassRow[]
  attached: AttachedRow[]
  pairs: { host: string, item: string, count: number, share: number }[]
  leftovers: LeftoverRow[]
}

const pct = (share: number) => `${Math.round(share * 100)}%`
const top = (list: Ranked[], n = 3) => list.slice(0, n).map((x) => `${x.label} ${x.count.toLocaleString()} (${pct(x.share)})`).join(' · ')
const dims = (d: (number | null)[]) => d.filter((v) => v !== null).join(' × ') + ' mm'

export function LargeCasesAnalysis() {
  const [data, setData] = useState<LargeCaseAnalysis | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/documentation-status/large-cases')
      .then((response) => { if (!response.ok) throw new Error('Unable to load the large-case analysis.'); return response.json() })
      .then((result: LargeCaseAnalysis) => { setData(result); setError(null) })
      .catch((loadError: Error) => setError(loadError.message))
  }, [])

  if (error) return <div className="notice error"><span>{error}</span></div>
  if (!data) return <p>Loading the large-case analysis...</p>
  const { totals } = data
  const minHeight = (data.largeMinClass - 1) * 50

  return <div className="large-case-analysis">
    <div className="notice"><Boxes size={18} /><span>
      Large cases are case types in class H{data.largeMinClass} and above (taller than {minHeight} mm; the catalog has no case types between 270 and 493 mm).
      {' '}Each package is one physical case. <b>{totals.cases.toLocaleString()}</b> large cases are identified; {totals.withAttached.toLocaleString()} of them have attached hardware recorded ({totals.attached.toLocaleString()} attached barcodes).
    </span></div>

    <div className="documentation-section-heading"><div><Layers size={20} /><h2>1. Large cases in each class</h2></div><span>Identified cases (packages) per case class and case type, with examples of the hardware inside</span></div>
    <div className="table-card"><div className="table-scroll"><table className="analysis-table"><thead><tr>
      <th>Class / case type</th><th className="num">Cases</th><th className="num">With attached</th><th>Example hardware inside (primary + attached)</th>
    </tr></thead><tbody>
      {data.classes.map((c) => [
        <tr key={`class-${c.heightClass}`} className="analysis-group"><td><strong>{c.label}</strong></td><td className="num"><strong>{c.cases.toLocaleString()}</strong></td><td className="num">{c.attached.toLocaleString()} barcodes</td><td>{c.caseTypes.length} case types</td></tr>,
        ...c.caseTypes.map((t) => <tr key={`case-${t.caseId}`}>
          <td className="analysis-indent">{t.code} – {t.name}<small>{dims(t.dims)}</small></td><td className="num">{t.cases.toLocaleString()}</td><td className="num">{t.attached ? t.attached.toLocaleString() : ''}</td>
          <td><ul className="analysis-examples">{t.examples.map((e) => <li key={e.code}><b>{e.primary?.name || e.primary?.barcode || 'Unknown hardware'}</b>{e.primary && <span> · {e.primary.type} · {e.primary.system}</span>}
            {e.attached.map((a) => <div key={a.barcode} className="analysis-attached">+ {a.name || a.barcode} <span>· {a.type}</span></div>)}</li>)}</ul></td>
        </tr>),
      ])}
      <tr className="analysis-group"><td><strong>All large cases</strong></td><td className="num"><strong>{totals.cases.toLocaleString()}</strong></td><td className="num">{totals.attached.toLocaleString()} barcodes</td><td></td></tr>
    </tbody></table></div></div>

    <div className="documentation-section-heading"><div><Search size={20} /><h2>2. Hardware type and tester in each class</h2></div><span>Type and tester of the primary hardware of each large case</span></div>
    <div className="table-card"><div className="table-scroll"><table className="analysis-table"><thead><tr>
      <th>Class / case type</th><th className="num">Cases</th><th>Main hardware types</th><th>Main testers</th>
    </tr></thead><tbody>
      {data.classes.map((c) => [
        <tr key={`class-${c.heightClass}`} className="analysis-group"><td><strong>{c.label}</strong></td><td className="num"><strong>{c.cases.toLocaleString()}</strong></td><td>{top(c.types)}</td><td>{top(c.testers)}</td></tr>,
        <tr key={`combo-${c.heightClass}`}><td className="analysis-indent">Type + tester</td><td></td><td colSpan={2}>{c.combos.slice(0, 5).map((x) => `${x.type} on ${x.tester}: ${x.count.toLocaleString()} (${pct(x.share)})`).join(' · ')}</td></tr>,
        ...c.caseTypes.map((t) => <tr key={`case-${t.caseId}`}><td className="analysis-indent">{t.code} – {t.name}</td><td className="num">{t.cases.toLocaleString()}</td><td>{top(t.types, 2)}</td><td>{top(t.testers, 2)}</td></tr>),
      ])}
    </tbody></table></div></div>

    <div className="documentation-section-heading"><div><PackagePlus size={20} /><h2>3. Attached hardware</h2></div><span>{totals.links.toLocaleString()} attached barcodes recorded in packages</span></div>
    <div className="table-card"><div className="table-scroll"><table className="analysis-table"><thead><tr>
      <th>Attached hardware type</th><th className="num">Attached</th><th className="num">In large cases</th><th className="num">Same tester</th><th className="num">Same shelf</th><th>Attached to</th><th>Examples (attached → primary)</th>
    </tr></thead><tbody>{data.attached.map((a) => <tr key={a.type}>
      <td><strong>{a.type}</strong></td><td className="num">{a.links.toLocaleString()}</td><td className="num">{a.inLarge.toLocaleString()}</td><td className="num">{pct(a.sameTesterShare)}</td><td className="num">{pct(a.sameShelfShare)}</td>
      <td>{top(a.hosts)}</td><td><ul className="analysis-examples">{a.examples.map((e, i) => <li key={i}>{e.name} <span>→ {e.host} ({e.caseName})</span></li>)}</ul></td>
    </tr>)}</tbody></table></div></div>

    <h3 className="analysis-subheading">Unmatched hardware left on the shelves with large cases</h3>
    <p className="analysis-note">
      {totals.unmatched.toLocaleString()} barcodes without a package are still recorded on the {totals.shelves.toLocaleString()} shelves (cabinet + drawer) that hold large cases.
      {' '}<b>{totals.likelyAttached.toLocaleString()}</b> fit the attached pattern: their type has been recorded as attached to the primary type of a large case on the same shelf, with the same tester.
      {' '}Types mostly recorded as primary hardware are more likely their own (still unmatched) case.
    </p>
    <div className="table-card"><div className="table-scroll"><table className="analysis-table"><thead><tr>
      <th>Hardware type</th><th className="num">Unmatched</th><th className="num">Fit attached pattern</th><th className="num">Type fits, other tester</th><th className="num">Recorded as primary · attached</th><th className="num">Shelves</th><th>Testers</th><th>Examples</th>
    </tr></thead><tbody>{data.leftovers.map((l) => <tr key={l.type}>
      <td><strong>{l.type}</strong></td><td className="num">{l.unmatched.toLocaleString()}</td><td className="num">{l.likelyAttached ? l.likelyAttached.toLocaleString() : ''}</td><td className="num">{l.typeOnly ? l.typeOnly.toLocaleString() : ''}</td>
      <td className="num">{l.recordedPrimary.toLocaleString()} · {l.recordedAttached.toLocaleString()}</td><td className="num">{l.shelves.toLocaleString()}</td><td>{top(l.testers, 2)}</td>
      <td><ul className="analysis-examples">{l.examples.map((e) => <li key={e.barcode}>{e.name || e.barcode} <span>· {e.shelf}{e.likely ? ' · fits pattern' : ''}</span></li>)}</ul></td>
    </tr>)}</tbody></table></div></div>

    <h3 className="analysis-subheading">Primary → attached type pairs</h3>
    <div className="table-card"><div className="table-scroll"><table className="analysis-table"><thead><tr><th>Primary hardware type</th><th>Attached hardware type</th><th className="num">Links</th><th className="num">Share</th></tr></thead>
      <tbody>{data.pairs.map((p) => <tr key={`${p.host}|${p.item}`}><td>{p.host}</td><td>{p.item}</td><td className="num">{p.count.toLocaleString()}</td><td className="num">{pct(p.share)}</td></tr>)}</tbody></table></div></div>
  </div>
}
