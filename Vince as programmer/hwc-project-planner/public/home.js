import { DEFAULTS } from './lib/config.js';
import { decodeDataset } from './lib/plan.js';
import { validateLayout, buildRoom, cabinetRect } from './lib/room.js';
import { $, esc, fx, int, api, busy, openProjectDialog, setupHelp, workspaceUrl, workspaceTarget } from './ui/shared.js';

setupHelp();

const state = { projects: [], details: new Map(), items: null, snapshot: null, filter: '', highlight: null };

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const merge = (base, over) => {
  const out = structuredClone(base);
  if (!isObj(over)) return out;
  for (const [k, v] of Object.entries(over)) out[k] = isObj(v) && isObj(out[k]) ? merge(out[k], v) : structuredClone(v);
  return out;
};

/** Small floor-plan thumbnail of a layout (cabinets at their parked positions). */
function thumbnail(layout) {
  const v = validateLayout(layout);
  if (v.errors.length) return '<div class="thumb thumb-err">Layout has errors</div>';
  const L = v.layout;
  const room = buildRoom(L, { access: { walkSpeedMps: 1, carriageMoveSec: 0, pickSec: 0 } });
  const W = L.room.widthMm;
  const D = L.room.depthMm;
  const pad = Math.max(W, D) * 0.05;
  const s = Math.max(W, D) / 60;
  const parts = [`<svg class="thumb" viewBox="${-pad} ${-pad} ${W + 2 * pad} ${D + 2 * pad}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${W}" height="${D}" fill="#fff" stroke="#334155" stroke-width="${s * 0.6}"/>`];
  for (const w of L.walls) parts.push(`<rect x="${w.xMm}" y="${w.yMm}" width="${w.widthMm}" height="${w.depthMm}" fill="#cbd5e1"/>`);
  for (const o of L.placed ?? []) {
    if (o.category !== 'cabinet') parts.push(`<rect x="${o.xMm}" y="${o.yMm}" width="${o.sizeXMm}" height="${o.sizeYMm}" fill="${o.category === 'obstacle' ? '#fed7aa' : '#e2e8f0'}"/>`);
  }
  for (const cab of room.cabinets) {
    const b = room.blockById.get(cab.block);
    const r = cabinetRect(room, cab, b?.parkedAisle);
    const fill = cab.kind === 'mobile' ? '#bfdbfe' : cab.placed ? '#bbf7d0' : '#e2e8f0';
    parts.push(`<rect x="${r.x0 + s * 0.15}" y="${r.y0 + s * 0.15}" width="${r.x1 - r.x0 - s * 0.3}" height="${r.y1 - r.y0 - s * 0.3}" fill="${fill}" stroke="#475569" stroke-width="${s * 0.15}"/>`);
  }
  parts.push(`<circle cx="${L.exit.xMm}" cy="${L.exit.yMm}" r="${s * 1.4}" fill="#dc2626"/></svg>`);
  return parts.join('');
}

function cardHtml(summary) {
  const p = state.details.get(summary.id);
  const cfg = merge(DEFAULTS, p?.settings ?? {});
  const changed = p?.settings ? Object.keys(p.settings).length : 0;
  const updated = summary.updatedAt ? new Date(summary.updatedAt).toLocaleString() : '—';
  return `<article class="project-card${state.highlight === summary.id ? ' highlight' : ''}" data-id="${esc(summary.id)}">
    <a class="thumb-link" href="${workspaceUrl(summary.id)}" target="${esc(workspaceTarget(summary.id))}" title="Open in its own window">${p ? thumbnail(p.layout) : '<div class="thumb"></div>'}</a>
    <div class="card-body">
      <h2><a href="${workspaceUrl(summary.id)}" target="${esc(workspaceTarget(summary.id))}">${esc(summary.name)}</a></h2>
      ${summary.description ? `<p class="desc">${esc(summary.description)}</p>` : ''}
      <dl class="facts">
        <dt>Layout</dt><dd>${esc(summary.layoutName)} · <b>${summary.cabinetCount}</b> cabinets</dd>
        <dt>Source cabinets</dt><dd><code>${esc(summary.scope)}</code></dd>
        <dt>Parameters</dt><dd>operator ${cfg.operator.statureCm} cm · walk ${fx(cfg.access.walkSpeedMps, 2)} m/s · pick ${fx(cfg.access.pickSec, 0)} s · carriage ${fx(cfg.access.carriageMoveSec, 0)} s${changed ? '' : ' <span class="muted">(defaults)</span>'}</dd>
        <dt>Updated</dt><dd>${esc(updated)}</dd>
      </dl>
    </div>
    <div class="card-actions">
      <a class="btn primary" href="${workspaceUrl(summary.id)}" target="${esc(workspaceTarget(summary.id))}">Open ↗</a>
      <button data-act="window" title="Open as a separate browser window">⧉ New window</button>
      <a class="btn" href="layout-editor.html?id=${encodeURIComponent(summary.id)}" target="hwc-layout-${esc(summary.id)}" title="Move, resize, name and add cabinets and obstacles">Room layout</a>
      <button data-act="duplicate">Duplicate</button>
      <button data-act="delete" class="danger">Delete</button>
    </div>
  </article>`;
}

function render() {
  const f = state.filter.trim().toLowerCase();
  const list = state.projects.filter((p) => !f || [p.name, p.description, p.scope, p.layoutName].join(' ').toLowerCase().includes(f));
  $('#projectGrid').innerHTML = list.length
    ? list.map(cardHtml).join('')
    : `<p class="muted">${state.projects.length ? 'No project matches the filter.' : 'No projects yet. Create one with “+ New project”.'}</p>`;
  $('#homeCount').textContent = `${list.length} of ${state.projects.length} project${state.projects.length === 1 ? '' : 's'}`;
  const snap = state.snapshot ? `hardware data snapshot ${new Date(state.snapshot).toLocaleString()}` : 'loading hardware data…';
  $('#homeStatus').textContent = `${state.projects.length} project${state.projects.length === 1 ? '' : 's'} · ${snap}`;
}

async function loadProjects() {
  state.projects = await api('/api/projects');
  const full = await Promise.all(state.projects.map((p) => api(`/api/projects/${encodeURIComponent(p.id)}`).catch(() => null)));
  state.details = new Map(full.filter(Boolean).map((p) => [p.id, p]));
  render();
}

async function loadItems() {
  try {
    const res = await fetch('/api/dataset');
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? res.statusText);
    state.items = decodeDataset(body);
    state.snapshot = body.generatedAt;
  } catch (err) {
    state.snapshot = null;
    $('#homeStatus').textContent += ` · data not available (${err.message})`;
    return;
  }
  render();
}

function toast(html, ms = 8000) {
  const t = $('#toast');
  t.innerHTML = html;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), ms);
}

function openWorkspace(id, asWindow = false) {
  const features = asWindow ? `popup,width=${Math.min(1600, screen.availWidth)},height=${Math.min(1000, screen.availHeight)}` : undefined;
  const w = window.open(workspaceUrl(id), workspaceTarget(id), features);
  w?.focus();
  return w;
}

function created(project) {
  state.highlight = project.id;
  return loadProjects().then(() => {
    const opened = openWorkspace(project.id);
    toast(`Project <b>${esc(project.name)}</b> created.${opened ? '' : ` <a class="link" href="${workspaceUrl(project.id)}" target="${esc(workspaceTarget(project.id))}">Open it ↗</a>`}`);
    document.querySelector(`.project-card[data-id="${CSS.escape(project.id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

$('#btnNewProject').onclick = () =>
  openProjectDialog({
    dialog: $('#projectDlg'),
    mode: 'new',
    projects: state.projects,
    defaultCopyFrom: state.projects[0]?.id,
    getItems: () => state.items,
    onCreated: created,
  });

$('#homeSearch').addEventListener('input', (e) => {
  state.filter = e.target.value;
  render();
});

$('#projectGrid').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('.project-card').dataset.id;
  const p = state.projects.find((x) => x.id === id);
  if (btn.dataset.act === 'window') return openWorkspace(id, true);
  if (btn.dataset.act === 'duplicate') {
    try {
      busy('Duplicating project…');
      const { project } = await api('/api/projects', {
        method: 'POST',
        body: { name: `${p.name} (copy)`, description: p.description, scope: p.scope, copyFrom: id },
      });
      await created(project);
    } catch (err) {
      alert(`Could not duplicate: ${err.message}`);
    } finally {
      busy(null);
    }
    return;
  }
  if (btn.dataset.act === 'delete') {
    if (!confirm(`Delete the project “${p.name}”? Its layout and parameters are removed from the server. A window that has it open will show “Project not found”.`)) return;
    try {
      await api(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await loadProjects();
      toast(`Project <b>${esc(p.name)}</b> deleted.`, 5000);
    } catch (err) {
      alert(`Could not delete: ${err.message}`);
    }
  }
});

// Projects can be edited in their own windows; refresh the list when this window comes back.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') loadProjects().catch(() => {});
});

loadProjects()
  .catch((err) => ($('#projectGrid').innerHTML = `<div class="card warn">Could not load projects: ${esc(err.message)}</div>`))
  .finally(loadItems);
