// Hardware history dialog with flag controls, shared by the Hardware and Flagged tabs.
// onChange is called after a flag is saved or removed.
const historyDialog = (() => {
  document.body.insertAdjacentHTML('beforeend', `
    <div id="logModal" class="modal" hidden>
      <div class="modal-content wide" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div class="modal-header">
          <h2 id="modalTitle">Hardware history</h2>
          <button id="modalClose" class="modal-close-btn" type="button" aria-label="Close">×</button>
        </div>
        <div id="modalBody" class="modal-body"></div>
      </div>
    </div>`);

  const modal = document.getElementById('logModal');
  const title = document.getElementById('modalTitle');
  const body = document.getElementById('modalBody');
  let onChange = () => {};

  function close() { modal.hidden = true; }
  document.getElementById('modalClose').addEventListener('click', close);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) close(); });

  function flagPanel(barcode, flag, hwcReason) {
    return `
      <div class="flag-panel ${flag ? 'is-flagged' : ''}">
        ${hwcReason ? `<div class="auto-flag-note">Never entered HWC: ${escapeHtml(hwcReason)}</div>` : ''}
        <div class="flag-head">
          <b>${flag ? '🚩 Flagged for review' : 'Entry date looks wrong?'}</b>
          ${flag ? `<span class="muted">since ${fmtEpoch(Date.parse(flag.flaggedAt) / 1000, true)}</span>` : ''}
        </div>
        <textarea id="flagNote" maxlength="2000" rows="2" placeholder="Optional note, e.g. 'should be 2019 - arrived via Philippines'">${escapeHtml(flag?.note ?? '')}</textarea>
        <div class="flag-actions">
          <button type="button" id="flagSave" class="action-btn">${flag ? 'Save note' : '🚩 Flag this hardware'}</button>
          ${flag ? '<button type="button" id="flagRemove" class="secondary-btn">Remove flag</button>' : ''}
          <span id="flagMsg" class="muted"></span>
        </div>
      </div>`;
  }

  function bindFlag(barcode) {
    const msg = document.getElementById('flagMsg');
    const run = async (fn) => {
      msg.textContent = 'Saving...';
      try {
        await fn();
        await open(barcode, onChange);
        onChange();
      } catch (err) {
        msg.textContent = `Error: ${err.message}`;
      }
    };
    document.getElementById('flagSave').addEventListener('click', () => run(() =>
      apiSend('PUT', `/flags/${encodeURIComponent(barcode)}`, { note: document.getElementById('flagNote').value })));
    document.getElementById('flagRemove')?.addEventListener('click', () => run(() =>
      apiSend('DELETE', `/flags/${encodeURIComponent(barcode)}`)));
  }

  async function open(barcode, changeHandler = () => {}) {
    onChange = changeHandler;
    title.textContent = `History: ${barcode}`;
    if (modal.hidden) body.innerHTML = '<p class="muted">Loading history...</p>';
    modal.hidden = false;
    try {
      const d = await api(`/hardware/${encodeURIComponent(barcode)}`);
      const inv = d.inventory;
      const c = d.caseInfo;
      const caseText = !c || c.caseBasis === 'unknown' ? '<span class="muted">No case data</span>'
        : `${sizeTag(c.sizeCategory)}${escapeHtml(c.caseName)}${c.litres ? ` · ${c.litres.toFixed(1)} L` : ''}
           <span class="muted">(${c.caseBasis === 'estimated' ? `estimated from ${escapeHtml(c.caseEvidence)}` : escapeHtml(c.caseEvidence)})</span>`;
      body.innerHTML = `
        ${flagPanel(barcode, d.flag, d.hwcReason)}
        <div class="detail-grid">
          <div><span>Name</span>${escapeHtml(inv.NAME)}</div>
          <div><span>Hardware Type</span>${escapeHtml(inv.HW_TYPE)}</div>
          <div><span>Tester</span>${escapeHtml(inv.TESTER)}</div>
          <div><span>WS/FT</span>${escapeHtml(inv.WS_FT)}</div>
          <div><span>Status</span>${escapeHtml(inv.STAT)}</div>
          <div><span>Current Location</span>${escapeHtml(inv.LOCATION)}</div>
          <div><span>Entered Thailand HWC</span><b>${fmtEpoch(d.entry, true)}</b></div>
          <div><span>How determined</span>${methodTag(d.method)}</div>
          <div><span>Log entries</span>${d.logs.length}</div>
          <div style="grid-column: 1 / -1"><span>Case type / size</span>${caseText}</div>
        </div>
        <div class="log-legend"><span class="lg-transit">In transit to Thailand</span><span class="lg-entry">Counted as HWC entry</span></div>
        <div class="tx-list-container">
          <table class="log-table">
            <thead><tr><th>#</th><th>Time (Thailand)</th><th>Location</th><th>Operator</th><th>Hardware Name</th></tr></thead>
            <tbody>
              ${d.logs.map((l, i) => `
                <tr class="${l.role ? `role-${l.role}` : ''} ${l.epoch === null ? 'invalid-ts' : ''}">
                  <td>${i + 1}</td>
                  <td class="nowrap">${l.epoch === null ? `${escapeHtml(l.timestamp ?? 'no time')} (invalid)` : fmtEpoch(l.epoch, true)}</td>
                  <td>${escapeHtml(l.location)}</td>
                  <td>${escapeHtml(l.operator)}</td>
                  <td>${escapeHtml(l.hwName)}</td>
                </tr>`).join('') || '<tr><td colspan="5" class="muted">No history logs.</td></tr>'}
            </tbody>
          </table>
        </div>`;
      bindFlag(barcode);
    } catch (err) {
      body.innerHTML = `<p class="muted">Error: ${escapeHtml(err.message)}</p>`;
    }
  }

  return { open };
})();
