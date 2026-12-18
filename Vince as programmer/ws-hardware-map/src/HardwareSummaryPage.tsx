import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { allHardwareSummaryFilters, filterSummaryHardware, isSummaryPresetCabinet, summarizeHardware, type HardwareSummaryFilters, type SummaryHardware } from './hardware-summary'

function SummaryFilter({ label, options, selected, onChange, unknownLabel }: { label: string, options: string[], selected: string[] | null, onChange: (values: string[] | null) => void, unknownLabel: string }) {
  return <details className="hardware-summary-filter">
    <summary>{label}: {selected === null ? 'All' : `${selected.length} selected`}</summary>
    <div className="hardware-summary-filter-actions"><button type="button" onClick={() => onChange(null)}>All</button><button type="button" onClick={() => onChange([])}>None</button></div>
    <div className="hardware-summary-options">{options.map((option) => <label key={option}>
      <input type="checkbox" checked={selected === null || selected.includes(option)} onChange={(event) => {
        const current = selected ?? options
        onChange(event.target.checked ? [...current, option] : current.filter((value) => value !== option))
      }} />{option || unknownLabel}
    </label>)}</div>
  </details>
}

export function HardwareSummaryPage({ hardware, inventoryReady, inventoryError, lastUpdated }: { hardware: SummaryHardware[], inventoryReady: boolean, inventoryError: string | null, lastUpdated: Date | null }) {
  const [filters, setFilters] = useState<HardwareSummaryFilters>(allHardwareSummaryFilters)
  const options = useMemo(() => {
    const distinct = (key: 'type' | 'system' | 'cabinet') => [...new Set(hardware.map((item) => item[key].trim()))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    return { types: distinct('type'), testers: distinct('system'), cabinets: distinct('cabinet') }
  }, [hardware])
  const fullSummary = useMemo(() => summarizeHardware(hardware), [hardware])
  const selectedHardware = useMemo(() => filterSummaryHardware(hardware, filters), [hardware, filters])
  const summary = useMemo(() => summarizeHardware(selectedHardware), [selectedHardware])

  return <div className="page hardware-summary-page">
    <div className="page-heading"><h1>Hardware summary</h1><Link className="back-button" to="/hardware-summary" target="_blank" rel="noopener noreferrer">Open in a new window</Link></div>
    {inventoryError && <div className="notice error" role="alert">{inventoryError}</div>}
    {!inventoryReady ? !inventoryError && <p role="status">Loading the local hardware snapshot...</p> : <>
      <p className="hardware-summary-snapshot">Entire snapshot: {fullSummary.total.toLocaleString()} hardware records · {fullSummary.hardwareTypeCount} hardware types · {fullSummary.testerTypeCount} tester types.
        {' '}Updated: {lastUpdated ? lastUpdated.toLocaleString() : 'No update timestamp available'}.</p>
      <section className="hardware-summary-filters" aria-label="Summary filters">
        <div className="hardware-summary-search"><label>Search hardware<input type="search" value={filters.search} onChange={(event) => setFilters({ ...filters, search: event.target.value })} placeholder="Barcode, name, type, tester, cabinet or location" /></label>
          <button type="button" className="secondary-button" onClick={() => setFilters({ ...filters, cabinets: options.cabinets.filter(isSummaryPresetCabinet) })}>NEW + WS + WS1-74 + J/K/L/O</button>
          <button type="button" className="secondary-button" onClick={() => setFilters(allHardwareSummaryFilters)}>Clear all filters</button></div>
        <p>Choose multiple values within a filter (OR); different filters combine with AND. None selects no hardware. The cabinet preset includes exactly NEW, WS, WS1-WS74, J, K, L and O, not NEW T or WS+5.</p>
        <div className="hardware-summary-filter-grid">
          <SummaryFilter label="Tester types" options={options.testers} selected={filters.testers} unknownLabel="Unknown tester" onChange={(testers) => setFilters({ ...filters, testers })} />
          <SummaryFilter label="Hardware types" options={options.types} selected={filters.types} unknownLabel="Unknown hardware type" onChange={(types) => setFilters({ ...filters, types })} />
          <SummaryFilter label="Cabinets" options={options.cabinets} selected={filters.cabinets} unknownLabel="No cabinet" onChange={(cabinets) => setFilters({ ...filters, cabinets })} />
        </div>
      </section>
      <section className="hardware-summary-totals" aria-label="Filtered totals" aria-live="polite">
        <div><span>Selected hardware records</span><strong>{summary.total.toLocaleString()}</strong><small>of {fullSummary.total.toLocaleString()} in the snapshot</small></div>
        <div><span>Different hardware types</span><strong>{summary.hardwareTypeCount}</strong><small>{summary.unknownHardwareTypes.toLocaleString()} records with unknown type</small></div>
        <div><span>Different tester types</span><strong>{summary.testerTypeCount}</strong><small>{summary.unknownTesters.toLocaleString()} records with unknown tester</small></div>
      </section>
      <p>All counts below use only selected hardware. Each inventory record counts once, including attached package members.
        {' '}Tester type means the inventory SYSTEM value (for example EAGLE ETS88), not the number of physical tester machines.
        {' '}Blank types/testers are shown as unknown and excluded from distinct-type totals. Cabinet filters use the inventory cabinet, not tray overrides.</p>
      {summary.total === 0 ? <div className="empty-table" role="status">No hardware matches these filters.</div> : <>
        <section className="hardware-summary-section"><h2>By tester type</h2>
          <div className="table-card"><div className="table-scroll"><table aria-label="Summary by tester type"><thead><tr><th>Tester type</th><th>Hardware records</th><th>Different hardware types</th></tr></thead>
            <tbody>{summary.testers.map((row) => <tr key={row.tester}><td>{row.tester || 'Unknown tester'}</td><td>{row.total.toLocaleString()}</td><td>{row.hardwareTypeCount}</td></tr>)}</tbody>
            <tfoot><tr><th>Total</th><td>{summary.total.toLocaleString()}</td><td>{summary.hardwareTypeCount} unique overall</td></tr></tfoot>
          </table></div></div>
        </section>
        <section className="hardware-summary-section"><h2>Hardware types by tester</h2>
          <p>Cells show hardware record counts. “Tester types containing this hardware” counts distinct known testers with at least one selected record of that hardware type.</p>
          <div className="table-card"><div className="table-scroll"><table aria-label="Hardware type by tester matrix"><thead><tr><th>Hardware type</th><th>Total hardware</th><th>Tester types containing this hardware</th>{summary.testers.map((row) => <th key={row.tester}>{row.tester || 'Unknown tester'}</th>)}</tr></thead>
            <tbody>{summary.types.map((row) => <tr key={row.type}><th scope="row">{row.type || 'Unknown hardware type'}</th><td>{row.total.toLocaleString()}</td><td>{[...row.testerCounts.keys()].filter(Boolean).length}</td>{summary.testers.map((tester) => <td key={tester.tester}>{(row.testerCounts.get(tester.tester) ?? 0).toLocaleString()}</td>)}</tr>)}</tbody>
            <tfoot><tr><th>Total</th><td>{summary.total.toLocaleString()}</td><td>{summary.testerTypeCount} unique overall</td>{summary.testers.map((tester) => <td key={tester.tester}>{tester.total.toLocaleString()}</td>)}</tr></tfoot>
          </table></div></div>
        </section>
      </>}
    </>}
  </div>
}
