// Helpers shared by the home page (index.html) and the project workspace (project.html).
import { validateLayout } from '../lib/room.js';
import { parseScope, DEFAULT_SCOPE } from '../lib/scope.js';

export const $ = (s, el = document) => el.querySelector(s);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const fx = (x, d = 1) => (x == null || !Number.isFinite(+x) ? '—' : (+x).toFixed(d));
export const int = (x) => Math.round(x).toLocaleString();

export async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(body.error ?? res.statusText);
    e.details = body.details;
    throw e;
  }
  return body;
}

export function busy(msg) {
  let el = $('.busy');
  if (!msg) return el?.remove();
  if (!el) document.body.append((el = Object.assign(document.createElement('div'), { className: 'busy' })));
  el.textContent = msg;
}

export function setupHelp() {
  const button = $('#btnHelp');
  const dialog = $('#helpDlg');
  if (!button || !dialog) return;
  dialog.className = 'help-dialog';
  dialog.innerHTML = `<form method="dialog">
    <div class="set-body">
      <h2>HWC Planner help</h2>
      <p>Each project has its own room layout, source cabinets and planning settings.</p>
      <h3>Floor plan</h3>
      <p>Choose an assignment algorithm and display mode, then select a cabinet to inspect its shelves and contents. <b>Reassign</b> recalculates placements with the current data and settings. <b>Refresh data</b> reloads inventory and retrieval records.</p>
      <p>The <b>Retrievals</b> tab shows the source counts and calculated scores used to rank records and shared boxes.</p>
      <h3>Space KPIs</h3>
      <ul>
        <li><b>Used / available:</b> allocated shelf volume compared with cabinet volume.</li>
        <li><b>Boxes / used:</b> combined box volume compared with allocated shelf volume; shelf gaps count as used.</li>
        <li><b>Wasted / boxes:</b> unfilled allocated volume compared with box volume.</li>
      </ul>
      <p>Values are shown in cubic metres; percentages are the corresponding ratios.</p>
      <h3>Hardware cases</h3>
      <p>Review case dimensions and linked boxes. <b>Refresh case data</b> updates case measurements without refreshing inventory or retrieval records.</p>
    </div>
    <div class="set-foot"><span></span><button value="close">Close</button></div>
  </form>`;
  button.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

export function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: filename });
  a.click();
  URL.revokeObjectURL(a.href);
}

/** URL of a project's workspace, and the window name that keeps one window per project. */
export const workspaceUrl = (id) => `project.html?id=${encodeURIComponent(id)}`;
export const workspaceTarget = (id) => `hwc-project-${id}`;

export function scopePreview(expr, items) {
  const p = parseScope(expr);
  if (p.empty) return { html: '<span class="err">List at least one source cabinet.</span>', ok: false };
  if (p.errors.length) return { html: `<span class="err">${p.errors.map(esc).join(' ')}</span>`, ok: false };
  if (!items) return { html: 'Loading hardware data to count matches…', ok: true };
  const cabs = new Map();
  for (const it of items) if (p.test(it.cab)) cabs.set(it.cab, (cabs.get(it.cab) ?? 0) + 1);
  const n = [...cabs.values()].reduce((a, b) => a + b, 0);
  const names = [...cabs.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const shown = names.slice(0, 40).map(esc).join(', ') + (names.length > 40 ? `, … +${names.length - 40}` : '');
  return { html: `Matches <b>${names.length}</b> cabinets with <b>${int(n)}</b> items${names.length ? `: ${shown}` : ''}.`, ok: names.length > 0 };
}

function layoutSummary(v) {
  if (v.errors.length) return `<div class="err"><b>Layout errors:</b><ul>${v.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>`;
  const L = v.layout;
  const blocks = L.blocks.map((b) => `${esc(b.name)} (${b.type}, ${b.racks.length} racks)`);
  const placedCabs = L.placed.filter((p) => p.category === 'cabinet').length;
  if (L.placed.length) blocks.push(`${placedCabs} placed cabinets and ${L.placed.length - placedCabs} other outlines`);
  return `<div class="okline">✓ “${esc(L.name)}”: ${v.cabinetCount} cabinets (${blocks.join(', ')}); room ${int(L.room.widthMm)} × ${int(L.room.depthMm)} mm.</div>` +
    (v.warnings.length ? `<div class="warnline"><b>Warnings:</b><ul>${v.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : '');
}

/**
 * New / edit project dialog.
 *  mode 'new'  → POST /api/projects, then onCreated(project)
 *  mode 'edit' → PUT /api/projects/:id, then onSaved(project); delete → onDeleted()
 * getItems() returns the decoded dataset (or null while it is still loading) for the scope preview.
 */
export function openProjectDialog({ dialog, mode, project, projects, getItems = () => null, defaultCopyFrom = null, onCreated, onSaved, onDeleted }) {
  const isNew = mode === 'new';
  const p = isNew ? null : project;
  const dlg = dialog;
  let uploaded = null; // { raw, check } from the file input
  dlg.innerHTML = `<form method="dialog" id="projForm"><div class="set-body">
    <h2>${isNew ? 'New project' : `Project · ${esc(p.name)}`}</h2>
    <fieldset><legend>Project</legend><div class="form wide">
      <label>Name<input name="name" required maxlength="120" value="${esc(p?.name ?? '')}" placeholder="e.g. HWC room B"></label>
      <label>Description<input name="description" maxlength="300" value="${esc(p?.description ?? '')}" placeholder="optional"></label>
    </div></fieldset>
    <fieldset><legend>Source cabinets (from the Hardware Map)</legend>
      <input name="scope" class="full" value="${esc(p?.scope ?? DEFAULT_SCOPE)}" placeholder="${esc(DEFAULT_SCOPE)}">
      <p class="muted" style="margin:4px 0">Comma-separated: a cabinet (<code>J</code>), a numbered range (<code>WS1-74</code>), or a prefix with <code>*</code> (<code>KGU*</code>).</p>
      <p class="scope-preview" id="scopePreview"></p>
    </fieldset>
    <fieldset><legend>Floor plan layout (JSON file)</legend>
      ${isNew ? `<div class="form wide">
        <label>Copy the layout from<select name="copyLayout"><option value="">— upload a file below —</option>${projects.map((o) => `<option value="${esc(o.id)}" ${o.id === defaultCopyFrom ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>
        <label>Start parameters from<select name="copySettings"><option value="">Defaults</option>${projects.map((o) => `<option value="${esc(o.id)}">${esc(o.name)}</option>`).join('')}</select></label>
      </div>` : `<p class="muted" style="margin:0 0 6px">Current layout: <b>${esc(p.layout?.name ?? '')}</b>. Upload a file to replace it.</p>`}
      <label class="file">${isNew ? 'or upload a layout file' : 'Replace with a layout file'} <input type="file" name="layoutFile" accept=".json,application/json"></label>
      <div id="layoutCheck"></div>
      <p class="muted" style="margin:6px 0 0">Templates: <a class="link" href="layouts/hwc-new-room.json" download>new HWC room (mobile, 80 cabinets)</a> · <a class="link" href="layouts/example-static-room.json" download>static shelving example</a>${isNew ? '' : ' · <a class="link" id="dlLayout">download this project’s layout</a>'}. The format is described in the README.</p>
    </fieldset>
    <div id="projError"></div>
    </div><div class="set-foot">${isNew ? '<span></span>' : '<button type="button" id="projDelete" class="danger">Delete project</button>'}
      <span><button value="cancel" formnovalidate>Cancel</button> <button class="primary" id="projSave" value="save">${isNew ? 'Create project' : 'Save'}</button></span></div></form>`;

  const q = (s) => dlg.querySelector(s);
  const form = q('#projForm');
  const scopeInput = form.elements.scope;
  const updateScope = () => (q('#scopePreview').innerHTML = scopePreview(scopeInput.value, getItems()).html);
  scopeInput.addEventListener('input', updateScope);
  updateScope();
  // The dataset may still be loading on the home page; refresh the preview once it arrives.
  if (!getItems()) {
    const poll = setInterval(() => {
      if (!dlg.open) return clearInterval(poll);
      if (getItems()) {
        updateScope();
        clearInterval(poll);
      }
    }, 500);
  }

  form.elements.layoutFile.addEventListener('change', async () => {
    const file = form.elements.layoutFile.files[0];
    uploaded = null;
    if (!file) return (q('#layoutCheck').innerHTML = '');
    try {
      const raw = JSON.parse(await file.text());
      uploaded = { raw, check: validateLayout(raw) };
      q('#layoutCheck').innerHTML = layoutSummary(uploaded.check);
      if (isNew && form.elements.copyLayout) form.elements.copyLayout.value = '';
    } catch (err) {
      q('#layoutCheck').innerHTML = `<div class="err">This file is not valid JSON: ${esc(err.message)}</div>`;
      uploaded = { raw: null, check: { errors: ['invalid JSON'] } };
    }
  });
  q('#dlLayout')?.addEventListener('click', () => downloadJson(p.layout, `${p.id}-layout.json`));

  q('#projDelete')?.addEventListener('click', async () => {
    if (!confirm(`Delete the project “${p.name}”? Its layout and parameters are removed from the server.`)) return;
    try {
      await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
      dlg.close();
      await onDeleted?.();
    } catch (err) {
      q('#projError').innerHTML = `<div class="err">${esc(err.message)}</div>`;
    }
  });

  q('#projSave').addEventListener('click', async (e) => {
    e.preventDefault();
    if (!form.reportValidity()) return;
    const sp = scopePreview(scopeInput.value, getItems());
    if (!sp.ok) return (q('#projError').innerHTML = `<div class="err">Fix the source cabinets: ${sp.html}</div>`);
    if (uploaded && uploaded.check.errors.length) return (q('#projError').innerHTML = '<div class="err">Fix the layout file first (see the errors above).</div>');
    const body = { name: form.elements.name.value, description: form.elements.description.value, scope: scopeInput.value };
    try {
      busy(isNew ? 'Creating project…' : 'Saving project…');
      if (isNew) {
        if (uploaded) body.layout = uploaded.raw;
        else if (form.elements.copyLayout.value) body.layout = (await api(`/api/projects/${encodeURIComponent(form.elements.copyLayout.value)}`)).layout;
        else throw new Error('Upload a layout file or choose a project to copy the layout from.');
        if (form.elements.copySettings.value) body.settings = (await api(`/api/projects/${encodeURIComponent(form.elements.copySettings.value)}`)).settings;
        const { project: created } = await api('/api/projects', { method: 'POST', body });
        dlg.close();
        await onCreated?.(created);
      } else {
        if (uploaded) body.layout = uploaded.raw;
        const { project: saved } = await api(`/api/projects/${encodeURIComponent(p.id)}`, { method: 'PUT', body });
        dlg.close();
        await onSaved?.(saved);
      }
    } catch (err) {
      const details = err.details ? `<ul>${err.details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : '';
      if (!dlg.open) dlg.showModal();
      q('#projError').innerHTML = `<div class="err">${esc(err.message)}${details}</div>`;
    } finally {
      busy(null);
    }
  });
  dlg.showModal();
}

/**
 * Lets the browser paint (e.g. a busy message) between long calculations. Hidden tabs throttle timers to about once
 * a minute, so there a message-channel yield is used instead (nothing needs painting in a hidden tab).
 */
export function yieldToBrowser() {
  if (typeof document !== 'undefined' && document.hidden) {
    return new Promise((resolve) => { const ch = new MessageChannel(); ch.port1.onmessage = () => resolve(); ch.port2.postMessage(0); });
  }
  return new Promise((resolve) => setTimeout(resolve, 20));
}
