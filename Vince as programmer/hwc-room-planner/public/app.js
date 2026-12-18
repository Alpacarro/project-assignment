import { CLASSES } from './lib/classify.js';
import { decodeDataset, runPlan } from './lib/plan.js';
import { layoutX, cabinetY, PLAN } from './lib/room.js';
import { allowedBands, LANDMARK_LABELS } from './lib/ergonomics.js';
import { WINDOWS } from './lib/frequency.js';
import { SCOPE_LABEL } from './lib/scope.js';
import { NOT_PLACED } from './lib/assign.js';

const CFG_KEY = 'hwc-room-planner-cfg-v1';
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fx = (x, d = 1) => (x == null || !Number.isFinite(+x) ? '—' : (+x).toFixed(d));
const int = (x) => Math.round(x).toLocaleString();
const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const CLS_COLOR = { L: '#c2410c', M: '#2563eb', T: '#059669' };
const PALETTE = ['#2563eb', '#c2410c', '#059669', '#7c3aed', '#db2777', '#0891b2', '#ca8a04', '#4d7c0f', '#9333ea', '#be123c', '#0f766e', '#a16207', '#475569', '#16a34a'];

const state = {
  ds: null,
  items: null,
  P: null,
  userCfg: loadCfg(),
  tab: 'floor',
  algo: 'frequency',
  color: 'heat',
  sel: null,
  query: '',
  warning: null,
};

function loadCfg() {
  try {
    return JSON.parse(localStorage.getItem(CFG_KEY)) ?? {};
  } catch {
    return {};
  }
}

const label = (c) => state.P?.cfg.classes[c].label ?? c;
const pill = (c) => `<span class="pill ${c}">${esc(label(c))}</span>`;

/* ------------------------------------------------------------------ data */

async function loadData(refresh = false) {
  busy(refresh ? 'Re-reading Hardware Map + Retrieval Lookup (can take ~1 min)…' : 'Loading data…');
  try {
    const res = await fetch(`/api/dataset${refresh ? '?refresh=1' : ''}`);
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? res.statusText);
    const w = res.headers.get('X-Data-Warning');
    state.warning = w ? decodeURIComponent(w) : null;
    state.ds = body;
    state.items = decodeDataset(body);
    recompute();
  } catch (err) {
    $('#main').innerHTML = `<div class="card warn">Could not load data: ${esc(err.message)}<br>Make sure the Hardware Map (:5173) and Retrieval Lookup (:4000) are running, then press “Refresh data”.</div>`;
  } finally {
    busy(null);
  }
}

function recompute() {
  try {
    state.P = runPlan(state.items, state.userCfg);
  } catch (err) {
    $('#main').innerHTML = `<div class="card warn">${esc(err.message)}</div>`;
    return;
  }
  state.famInfo = new Map(state.P.results.family.families.map((f) => [f.key, f]));
  renderStatus();
  render();
}

function busy(msg) {
  let el = $('.busy');
  if (!msg) return el?.remove();
  if (!el) document.body.append((el = Object.assign(document.createElement('div'), { className: 'busy' })));
  el.textContent = msg;
}

function renderStatus() {
  const { ds, P } = state;
  const t = ds.generatedAt ? new Date(ds.generatedAt).toLocaleString() : '—';
  $('#dataStatus').innerHTML =
    `${int(ds.items.length)} items from ${esc(SCOPE_LABEL)} · ${int(P.active.length)} active after status filter · snapshot ${esc(t)}` +
    (state.warning ? ` · <span style="color:#b45309">${esc(state.warning)}</span>` : '');
}

/* ------------------------------------------------------------------ helpers */

function cabinetHeat(res) {
  const f = state.P.f;
  return res.shelves.reduce((s, sh) => s + sh.items.reduce((a, it) => a + f[it], 0), 0);
}
function cabinetCount(res) {
  return res.shelves.reduce((s, sh) => s + sh.items.length, 0);
}
function dominantPlatform(res) {
  const m = new Map();
  for (const sh of res.shelves) for (const it of sh.items) m.set(state.P.plat[it], (m.get(state.P.plat[it]) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
function platformColors() {
  const P = state.P;
  const counts = new Map();
  P.active.forEach((i) => counts.set(P.plat[i], (counts.get(P.plat[i]) ?? 0) + 1));
  const order = [...counts].sort((a, b) => b[1] - a[1]).map((x) => x[0]);
  return new Map(order.map((p, i) => [p, PALETTE[i % PALETTE.length]]));
}
function heatColor(t) {
  const stops = [[241, 245, 249], [253, 230, 138], [249, 115, 22], [185, 28, 28]];
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const u = x - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * u));
  return `rgb(${c.join(',')})`;
}
function profileColors() {
  return new Map(state.P.ergo.profiles.map((p, i) => [p.id, PALETTE[i % PALETTE.length]]));
}

function classRule(n) {
  const C = state.P.classification;
  if (n < C.largeBelow) return `fewer than ${C.largeBelow} → Large`;
  if (n < C.tinyFrom) return `${C.largeBelow}–${C.tinyFrom - 1} → Mid-size`;
  return `${C.tinyFrom} or more → Tiny`;
}

function classReason(i) {
  const P = state.P;
  const r = P.classification.result[i];
  const it = P.items[i];
  if (r.src === 'shelf') return `Old shelf ${esc(it.cab)} / level ${esc(it.dr)} holds ${r.count} items (${classRule(r.count)}).`;
  if (r.src === 'type+system' || r.src === 'type') {
    const grp = r.src === 'type' ? `“${esc(it.type)}”` : `“${esc(it.type)}” on ${esc(it.system)}`;
    return `${esc(r.why)}, so the size is inferred: ${pct(r.share)} of ${r.votes} ${grp} items on reliable shelves are ${esc(label(r.cls))}.`;
  }
  return `${esc(r.why)} and no comparable items, so Mid-size is assumed.`;
}

function placement(algo, i) {
  const R = state.P.results[algo];
  const c = R.loc.cab[i];
  if (c === NOT_PLACED) return null;
  const cab = R.cabinets[c];
  return { cab, shelf: cab.shelves[R.loc.shelf[i]], slot: R.loc.slot[i], rank: R.loc.rank[i], room: state.P.room.cabinets[c] };
}

function placementText(algo, i) {
  const p = placement(algo, i);
  if (!p) return state.P.status[i] === 'overflow' ? 'OVERFLOW' : 'EXCLUDED';
  return `${p.cab.id} · L${p.shelf.level} · slot ${p.slot}`;
}

const liText = (li) => (li == null ? 'n/a: < 2 kg above the NIOSH range, so the reach rule applies' : fx(li, 2));

function placementReason(algo, i) {
  const P = state.P;
  const it = P.items[i];
  const c = P.cls[i];
  if (P.status[i] === 'excluded') return `Not placed: status “${esc(it.status)}” is excluded in Settings.`;
  if (P.status[i] === 'overflow') {
    return `Not placed (overflow). Lifting limits allow ${P.capacity.shelves[c]} ${label(c)} shelves × ${P.cap[c]} items = ${int(P.capacity.slots[c])} slots, and ${int(P.demand[c].length)} active ${label(c)} items compete for them. Items are housed by value = 1 + retrieval score; this item scores ${fx(P.value[i], 2)}, below the cut-off ${fx(P.cutoff[c], 2)}.`;
  }
  const p = placement(algo, i);
  const sh = p.shelf;
  const shelfTxt = `level ${sh.level} (surface ${sh.surfaceMm} mm, hand height ${fx(sh.V)} cm, lifting index ${liText(sh.li)}), slot ${p.slot}`;
  if (algo === 'frequency') {
    return `Rank #${p.rank} of ${int(P.capacity.housed[c].length)} ${label(c)} items by retrieval score (${fx(P.f[i], 2)}/yr). Cabinets are filled in order of access time; ${p.cab.id} is #${p.room.accessRank}/80 (${fx(p.room.accessSec)} s round trip: ${fx(p.room.walkM)} m walk, ${p.room.moves} carriage move${p.room.moves === 1 ? '' : 's'}). Inside the cabinet the hottest ${label(c)} group gets the shelf closest to elbow height (${fx(P.goldenCm)} cm) → ${shelfTxt}.`;
  }
  const f = state.famInfo.get(P.fam[i]);
  return `Family <b>${esc(P.fam[i])}</b> (platform ${esc(f.platform)}, ${f.n} housed items, ${fx(f.heat)} retrievals/yr) is #${f.rank} of ${int(state.famInfo.size)} in family order (busier platforms first, then busier families). The ${label(c)} stream reached ${p.cab.id} at path step ${p.cab.why.step}/80. Profile ${p.cab.profileCode} was picked there to keep the Large/Mid/Tiny streams within ${p.cab.why.spread} families of each other → ${shelfTxt}.`;
}

/* ------------------------------------------------------------------ render */

function render() {
  if (!state.P) return;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  const fn = { floor: renderFloor, classes: renderClasses, lifting: renderLifting, capacity: renderCapacity, algorithms: renderAlgorithms, find: renderFind }[state.tab];
  $('#main').innerHTML = fn();
  if (state.tab === 'find') {
    const inp = $('#q');
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  }
}

/* ---- floor plan */

function renderFloor() {
  const P = state.P;
  const R = P.results[state.algo];
  const m = R.metrics;
  const colorModes = [['heat', 'Retrieval heat'], ['profile', 'Shelf profile'], ['platform', 'Tester platform']];
  return `
  <div class="floor">
    <div>
      <div class="toolbar">
        <div class="seg">${[['frequency', '1 · Frequency based'], ['family', '2 · Family based']]
          .map(([k, t]) => `<button data-algo="${k}" class="${state.algo === k ? 'on' : ''}">${t}</button>`).join('')}</div>
        <div class="seg">${colorModes.map(([k, t]) => `<button data-color="${k}" class="${state.color === k ? 'on' : ''}">${t}</button>`).join('')}</div>
      </div>
      <div class="kpis">
        <div class="kpi"><b>${fx(m.weightedSec)} s</b><span>retrieval-weighted access</span></div>
        <div class="kpi"><b>${int(m.operatorHoursPerYear)} h</b><span>walking + handling / yr</span></div>
        <div class="kpi"><b>${fx(m.meanCabinetsPerFamily, 2)}</b><span>cabinets per family</span></div>
        <div class="kpi"><b>${pct(m.pctFamiliesOneFace)}</b><span>families on one face</span></div>
        <div class="kpi"><b>${int(Object.values(P.capacity.overflow).reduce((s, a) => s + a.length, 0))}</b><span>overflow items</span></div>
      </div>
      ${floorSvg()}
      <div class="legend" style="margin-top:6px">${floorLegend()}</div>
      <p class="muted">Cabinets are named WS1–WS40 (north block) and WS41–WS80 (south block). In each block, rows run from the west wall to the east, and positions run from the centre aisle outward. The thick edge marks the cabinet door. Click a cabinet to open its aisle and see its shelves.</p>
    </div>
    <aside class="detail">${state.sel == null ? `<div class="card muted">Select a cabinet on the plan to see its shelf elevation, its contents and why the algorithm chose them.</div>` : cabinetPanel(state.sel)}</aside>
  </div>`;
}

function floorLegend() {
  const P = state.P;
  if (state.color === 'heat') {
    return `<span>Retrieval heat per cabinet:</span>${[0, 0.25, 0.5, 0.75, 1].map((t) => `<span><i style="background:${heatColor(t)}"></i>${t === 0 ? 'low' : t === 1 ? 'high' : ''}</span>`).join('')}`;
  }
  if (state.color === 'profile') {
    const pc = profileColors();
    return P.capacity.mix.map((x) => `<span><i style="background:${pc.get(x.profile.id)}"></i>${x.profile.code} ×${x.count}</span>`).join('') + `<span class="muted">(shelf letters bottom → top)</span>`;
  }
  const pc = platformColors();
  return [...pc].slice(0, 12).map(([p, c]) => `<span><i style="background:${c}"></i>${esc(p)}</span>`).join('');
}

function floorSvg() {
  const P = state.P;
  const R = P.results[state.algo];
  const sel = state.sel != null ? P.room.cabinets[state.sel] : null;
  const parked = P.cfg.access.parkedGap;
  const heats = R.cabinets.map(cabinetHeat);
  const maxHeat = Math.max(1e-9, ...heats);
  const pcol = profileColors();
  const platCol = platformColors();
  const out = [];
  out.push(`<svg class="plan" viewBox="-450 -520 10500 11380" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <pattern id="hatch" width="120" height="120" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="120" stroke="#475569" stroke-width="18"/></pattern>
      <pattern id="rails" width="300" height="300" patternUnits="userSpaceOnUse"><line x1="0" y1="150" x2="300" y2="150" stroke="#94a3b8" stroke-width="22"/></pattern>
    </defs>
    <rect x="0" y="0" width="${PLAN.widthMm}" height="${PLAN.depthMm}" fill="#fcfcfd" stroke="#334155" stroke-width="30"/>
    <rect x="-160" y="0" width="160" height="${PLAN.depthMm}" fill="url(#hatch)" stroke="#334155" stroke-width="16"/>
    <text x="${PLAN.widthMm / 2}" y="-200" text-anchor="middle" font-size="200" fill="#64748b">9500 mm</text>
    <text x="${PLAN.widthMm / 2 - 1400}" y="${PLAN.door.y + 70}" text-anchor="middle" font-size="190" fill="#64748b">CENTRE AISLE · 1300</text>
    <rect x="${PLAN.widthMm}" y="${PLAN.door.y - 600}" width="330" height="1200" fill="url(#hatch)" stroke="#334155" stroke-width="16"/>
    <text x="${PLAN.widthMm + 200}" y="${PLAN.door.y}" font-size="200" font-weight="700" fill="#b91c1c" text-anchor="middle" transform="rotate(90 ${PLAN.widthMm + 200} ${PLAN.door.y})">EXIT</text>
    <text x="${PLAN.widthMm / 2}" y="${PLAN.depthMm + 330}" text-anchor="middle" font-size="200" fill="#64748b">North block WS1–40 (top) · South block WS41–80 (bottom) · mobile carriages run west ↔ east</text>`);
  for (const block of ['N', 'S']) {
    const open = sel && sel.block === block ? sel.gap : parked;
    const L = layoutX(open);
    const yb = block === 'N' ? [48, PLAN.aisleY0] : [PLAN.aisleY1, PLAN.depthMm - 48];
    const g = L.gaps[open];
    out.push(`<rect x="${g[0]}" y="${yb[0]}" width="${g[1] - g[0]}" height="${yb[1] - yb[0]}" fill="url(#rails)" opacity=".7"/>`);
    for (let c = 1; c <= 4; c++) {
      const x0 = L.rows[2 * c - 1][0];
      const x1 = L.rows[2 * c][1];
      const hy = block === 'N' ? PLAN.aisleY0 + 120 : PLAN.aisleY1 - 120;
      out.push(`<rect x="${x0 - 15}" y="${yb[0] - 15}" width="${x1 - x0 + 30}" height="${yb[1] - yb[0] + 30}" fill="none" stroke="#0f172a" stroke-width="22"/>
        <g stroke="#0f172a" stroke-width="22"><circle cx="${(x0 + x1) / 2}" cy="${hy}" r="70" fill="#fff"/><line x1="${(x0 + x1) / 2 - 130}" y1="${hy}" x2="${(x0 + x1) / 2 + 130}" y2="${hy}"/></g>`);
    }
    for (const cab of P.room.cabinets.filter((c) => c.block === block)) {
      const [x0, x1] = L.rows[cab.row];
      const [y0, y1] = cabinetY(block, cab.pos);
      const res = R.cabinets[cab.idx];
      let fill;
      let heatT = 0;
      if (state.color === 'heat') fill = heatColor((heatT = Math.sqrt(heats[cab.idx] / maxHeat)));
      else if (state.color === 'profile') fill = pcol.get(res.profileId);
      else fill = platCol.get(dominantPlatform(res)) ?? '#e2e8f0';
      const isSel = state.sel === cab.idx;
      const fxEdge = cab.face === 'E' ? x1 - 45 : x0;
      const dark = state.color !== 'heat' || heatT > 0.62;
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const sub = state.color === 'profile' ? res.profileCode : `${int(cabinetCount(res))} pcs`;
      out.push(`<g class="cab" data-cab="${cab.idx}">
        <rect class="body" x="${x0 + 12}" y="${y0 + 12}" width="${x1 - x0 - 24}" height="${y1 - y0 - 24}" fill="${fill}" fill-opacity="${state.color !== 'heat' ? 0.8 : 1}" stroke="${isSel ? '#0067b9' : '#334155'}" stroke-width="${isSel ? 60 : 14}"/>
        <rect x="${fxEdge}" y="${y0 + 40}" width="45" height="${y1 - y0 - 80}" fill="#0f172a"/>
        <text x="${cx}" y="${cy - 20}" text-anchor="middle" font-size="${cab.kind === 'fixed' ? 135 : 165}" font-weight="700" fill="${dark ? '#fff' : '#0f172a'}">${cab.id}</text>
        <text x="${cx}" y="${cy + 150}" text-anchor="middle" font-size="105" fill="${dark ? '#fff' : '#334155'}">${esc(sub)}</text>
        <title>${cab.id} · ${cab.blockName} · ${cab.rowName} · pos ${cab.pos}\nAccess ${fx(cab.accessSec)} s (rank ${cab.accessRank}/80)\nProfile ${res.profileCode} · ${cabinetCount(res)} items</title>
      </g>`);
    }
    if (sel && sel.block === block) {
      const gx = (g[0] + g[1]) / 2;
      const [y0, y1] = cabinetY(block, sel.pos);
      out.push(`<polyline points="${PLAN.door.x},${PLAN.door.y} ${gx},${PLAN.door.y} ${gx},${(y0 + y1) / 2}" fill="none" stroke="#0067b9" stroke-width="45" stroke-dasharray="140 90"/>`);
    }
  }
  out.push('</svg>');
  return out.join('');
}

function cabinetPanel(idx) {
  const P = state.P;
  const cab = P.room.cabinets[idx];
  const res = P.results[state.algo].cabinets[idx];
  const why = res.why;
  let whyHtml;
  if (why.algo === 'frequency') {
    const alts = why.candidates.slice(0, 4).map((c) => `${c.code}: ${fx(c.gain)}`).join(' · ');
    whyHtml = `<b>Frequency:</b> visited #${why.accessRank} of 80, ordered by access time. Profile <b>${res.profileCode}</b> was the remaining profile that captures the most retrievals/yr from the hottest items still waiting (${fx(why.gain)}/yr). Candidates: ${alts}.`;
  } else {
    const fams = why.families.slice(0, 12).map(esc).join(', ') + (why.families.length > 12 ? ` … +${why.families.length - 12}` : '');
    whyHtml = `<b>Family:</b> path step ${why.step}/80. Faces are visited nearest the exit first, and inside a face from the centre aisle outward. Profile <b>${res.profileCode}</b> keeps the Large/Mid/Tiny family streams within ${why.spread} families of each other. Families here: ${fams || '—'}.`;
  }
  const shelves = [...res.shelves].reverse();
  return `<div class="card">
    <h2>${cab.id} <span class="muted">· ${cab.blockName} · ${esc(cab.rowName)} · position ${cab.pos}${cab.pos === 1 ? ' (centre-aisle end)' : cab.pos === 4 ? ' (wall end)' : ''}</span></h2>
    <div class="kpis">
      <div class="kpi"><b>${fx(cab.accessSec)} s</b><span>round trip · rank ${cab.accessRank}/80</span></div>
      <div class="kpi"><b>${fx(cab.walkM)} m</b><span>walk from exit (one way)</span></div>
      <div class="kpi"><b>${cab.moves}</b><span>carriage moves to open aisle</span></div>
      <div class="kpi"><b>${int(cabinetCount(res))}</b><span>items · ${fx(cabinetHeat(res))} retr./yr</span></div>
    </div>
    <div class="why">${whyHtml}</div>
    ${elevationSvg(res)}
    ${shelves
      .map(
        (sh) => `<details class="shelf"><summary><span class="shelf-head" style="display:inline-flex"><b>Level ${sh.level}</b>&nbsp;${pill(sh.cls)}&nbsp;
          <span class="muted">surface ${sh.surfaceMm} mm · opening ${sh.clearMm} mm · hand ${fx(sh.V)} cm · LI ${fx(sh.li, 2)} · ${sh.items.length}/${P.cap[sh.cls]}</span></span></summary>
          ${itemTable(sh.items, (i) => `<a class="link" data-find="${esc(P.items[i].b)}">why?</a>`)}</details>`,
      )
      .join('')}
  </div>`;
}

function itemTable(list, extra) {
  const P = state.P;
  if (!list.length) return '<p class="muted">Empty (spare capacity).</p>';
  return `<div class="scroll" style="max-height:260px"><table><thead><tr><th>#</th><th>Barcode</th><th>Name</th><th>Family</th><th class="num">Retr./yr</th><th>Old loc.</th><th></th></tr></thead><tbody>
    ${list
      .map((i, k) => {
        const it = P.items[i];
        return `<tr><td>${k + 1}</td><td class="mono">${esc(it.b)}</td><td>${esc(it.name)}</td><td>${esc(P.fam[i])}</td><td class="num">${fx(P.f[i])}</td><td>${esc(it.cab)}/${esc(it.dr)}</td><td>${extra(i)}</td></tr>`;
      })
      .join('')}</tbody></table></div>`;
}

function elevationSvg(res) {
  const P = state.P;
  const lm = P.ergo.landmarks;
  const H = P.cfg.cabinet.heightMm;
  const k = 0.17; // px per mm
  const top = 12;
  const y = (mm) => top + (H - mm) * k;
  const cx0 = 120;
  const cw = 200;
  const parts = [`<svg viewBox="0 0 470 ${H * k + 30}" width="100%" style="max-width:470px">`];
  parts.push(`<rect x="${cx0}" y="${y(H)}" width="${cw}" height="${H * k}" fill="#f8fafc" stroke="#334155" stroke-width="2"/>`);
  parts.push(`<rect x="${cx0}" y="${y(P.cfg.cabinet.plinthMm)}" width="${cw}" height="${P.cfg.cabinet.plinthMm * k}" fill="#cbd5e1"/>`);
  const last = res.shelves[res.shelves.length - 1];
  const usedTop = last.surfaceMm + last.clearMm;
  if (H - usedTop > 40) {
    parts.push(`<rect x="${cx0}" y="${y(H)}" width="${cw}" height="${(H - usedTop) * k}" fill="url(#hatchE)" opacity=".5"/><text x="${cx0 + cw / 2}" y="${y((H + usedTop) / 2) + 4}" font-size="10" text-anchor="middle" fill="#475569">above safe reach · not used</text>`);
  }
  for (const sh of res.shelves) {
    const fill = sh.items.length / P.cap[sh.cls];
    parts.push(`<rect x="${cx0 + 2}" y="${y(sh.surfaceMm + sh.clearMm)}" width="${cw - 4}" height="${sh.clearMm * k}" fill="${CLS_COLOR[sh.cls]}" fill-opacity="${0.15 + 0.6 * fill}"/>
      <rect x="${cx0}" y="${y(sh.surfaceMm) - 1}" width="${cw}" height="2" fill="#0f172a"/>
      <text x="${cx0 + 8}" y="${y(sh.surfaceMm + sh.clearMm / 2) + 4}" font-size="11" fill="#0f172a">L${sh.level} ${label(sh.cls)} · ${sh.items.length}/${P.cap[sh.cls]}</text>
      <circle cx="${cx0 + cw - 12}" cy="${y(sh.V * 10)}" r="4" fill="#0f172a"/>
      <text x="${cx0 + cw - 20}" y="${y(sh.V * 10) - 6}" font-size="9" text-anchor="end" fill="#0f172a">✋ ${fx(sh.V, 0)} cm</text>`);
  }
  for (const key of ['knee', 'knuckle', 'elbow', 'shoulder', 'eye', 'reach']) {
    const yy = y(lm[key] * 10);
    parts.push(`<line x1="70" x2="${cx0 + cw + 10}" y1="${yy}" y2="${yy}" stroke="#7c3aed" stroke-dasharray="3 3" stroke-width="1"/>
      <text x="${cx0 + cw + 14}" y="${yy + 3}" font-size="10" fill="#7c3aed">${LANDMARK_LABELS[key]} ${fx(lm[key], 0)}</text>`);
  }
  // Operator silhouette at the configured stature.
  const s = lm.stature * 10;
  const hx = 60;
  parts.push(`<g stroke="#334155" stroke-width="3" fill="none" stroke-linecap="round">
    <circle cx="${hx}" cy="${y(s * 0.935)}" r="${s * 0.06 * k}" fill="#e2e8f0"/>
    <line x1="${hx}" y1="${y(s * 0.87)}" x2="${hx}" y2="${y(s * 0.53)}"/>
    <line x1="${hx}" y1="${y(s * 0.53)}" x2="${hx - 12}" y2="${y(0)}"/><line x1="${hx}" y1="${y(s * 0.53)}" x2="${hx + 12}" y2="${y(0)}"/>
    <line x1="${hx}" y1="${y(s * 0.818)}" x2="${hx + 22}" y2="${y(s * 0.63)}"/><line x1="${hx + 22}" y1="${y(s * 0.63)}" x2="${hx + 34}" y2="${y(s * 0.5)}"/>
    <line x1="${hx}" y1="${y(s * 0.818)}" x2="${hx - 14}" y2="${y(s * 0.45)}"/></g>
    <text x="${hx}" y="${y(0) + 14}" font-size="10" text-anchor="middle" fill="#334155">${lm.stature} cm</text>`);
  parts.push(`<defs><pattern id="hatchE" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="8" stroke="#94a3b8" stroke-width="3"/></pattern></defs>`);
  parts.push(`<text x="${cx0 + cw / 2}" y="${y(0) + 14}" font-size="10" text-anchor="middle" fill="#334155">${P.cfg.cabinet.widthMm} W × ${P.cfg.cabinet.depthMm} D × ${H} H mm</text></svg>`);
  return parts.join('');
}

/* ---- size classes */

function renderClasses() {
  const P = state.P;
  const C = P.classification;
  const nb = C.natural;
  const srcCount = {};
  C.result.forEach((r) => (srcCount[r.src] = (srcCount[r.src] ?? 0) + 1));
  const activeBy = { L: 0, M: 0, T: 0 };
  P.active.forEach((i) => activeBy[P.cls[i]]++);
  const allBy = { L: 0, M: 0, T: 0 };
  P.cls.forEach((c) => allBy[c]++);
  const typeRows = new Map();
  P.active.forEach((i) => {
    const t = P.items[i].type;
    if (!typeRows.has(t)) typeRows.set(t, { L: 0, M: 0, T: 0, n: 0 });
    const r = typeRows.get(t);
    r[P.cls[i]]++;
    r.n++;
  });
  const w = P.cfg.classes;
  return `
  <div class="card">
    <h2>Step 1 · Size class from shelf density</h2>
    <ol class="steps">
      <li>For every old shelf level (cabinet + drawer code such as <code>WS3/5</code> or <code>WS21/2F</code>), count the hardware stored on it. That covers ${int(C.shelves.length)} shelves. All statuses are counted, because obsolete items still take up shelf space.</li>
      <li>Shelves holding fewer than ${P.cfg.classify.minShelfItems} items are too sparse to judge item size and are skipped (${int(C.shelves.filter((s) => !s.reliable).length)} shelves).</li>
      <li><b>Large</b> = fewer than <b>${C.largeBelow}</b> items per shelf (your rule). This is confirmed by the Hardware Map packaging data: every weighed item (cases of 7.7–8.8 kg, 515–570 mm tall) sits on shelves holding 7–18 items.</li>
      <li>The remaining shelves (≥ ${C.largeBelow}) form two clusters, so a 2-class Jenks natural break on log(count) separates them. Result: <b>Mid-size = ${C.largeBelow}–${C.tinyFrom - 1}</b>, <b>Tiny ≥ ${C.tinyFrom}</b>${nb ? `. The split falls between ${nb.lower} and ${nb.upper} items, and the goodness of variance fit is ${fx(nb.gvf, 2)}.` : ' (fallback)'}</li>
      <li>Each item inherits its shelf's class. Some items have no usable shelf: cabinet O uses drawer code “O”, others are on sparse shelves. Those get the majority class of the same <i>hardware type + tester</i>, falling back to type alone. A tie goes to the heavier class, the safer choice for lifting.</li>
    </ol>
    <div class="kpis">${CLASSES.map((c) => `<div class="kpi"><b>${int(activeBy[c])}</b><span>${pill(c)} active (${int(allBy[c])} incl. excluded)</span></div>`).join('')}
      ${Object.entries(srcCount).map(([k, v]) => `<div class="kpi"><b>${int(v)}</b><span>class via ${esc(k)}</span></div>`).join('')}</div>
  </div>
  <div class="grid2">
    <div class="card"><h3>Distribution of items per shelf (log scale)</h3>${histogramSvg()}</div>
    <div class="card"><h3>Class summary</h3>
      <table><thead><tr><th>Class</th><th>Assumed weight</th><th class="num">Shelves</th><th class="num">Items/shelf p25–p75</th><th class="num">Median → capacity</th></tr></thead><tbody>
      ${CLASSES.map((c) => {
        const s = C.classStats[c];
        return `<tr><td>${pill(c)}</td><td>${c === 'T' ? `< ${w[c].maxKg} kg (mostly < 1)` : `${w[c].minKg}–${w[c].maxKg} kg`}</td><td class="num">${s.shelves}</td><td class="num">${fx(s.p25, 0)}–${fx(s.p75, 0)}</td><td class="num">${fx(s.p50, 0)} → <b>${P.cap[c]}</b>/shelf</td></tr>`;
      }).join('')}</tbody></table>
      <p class="muted">The median density of each class is used as the new shelf capacity (items per 1100 mm shelf). You can override it in Settings. As a check, Large cases are 90–115 mm thick, so a 1060 mm usable width fits about 10–12 of them.</p>
      <h3>Active items by hardware type</h3>
      <div class="scroll" style="max-height:260px"><table><thead><tr><th>Type</th><th class="num">Large</th><th class="num">Mid</th><th class="num">Tiny</th></tr></thead><tbody>
      ${[...typeRows].sort((a, b) => b[1].n - a[1].n).map(([t, r]) => `<tr><td>${esc(t)}</td>${CLASSES.map((c) => `<td class="num">${r[c] || ''}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div>
    </div>
  </div>
  <div class="card"><h3>Trend by old cabinet: items per level, coloured by class (grey = sparse)</h3>${trendGrid()}</div>`;
}

function histogramSvg() {
  const C = state.P.classification;
  const vals = C.shelves.map((s) => s.count);
  const lo = Math.log(1);
  const hi = Math.log(Math.max(320, ...vals) + 1);
  const bins = 30;
  const counts = new Array(bins).fill(0);
  const clsOf = new Array(bins).fill(null);
  for (const s of C.shelves) {
    const b = Math.min(bins - 1, Math.floor(((Math.log(s.count) - lo) / (hi - lo)) * bins));
    counts[b]++;
  }
  for (let b = 0; b < bins; b++) {
    const mid = Math.exp(lo + ((b + 0.5) / bins) * (hi - lo));
    clsOf[b] = mid < state.P.cfg.classify.minShelfItems ? null : mid < C.largeBelow ? 'L' : mid < C.tinyFrom ? 'M' : 'T';
  }
  const W = 560;
  const Hh = 230;
  const pad = 32;
  const maxC = Math.max(...counts);
  const xOf = (v) => pad + ((Math.log(v) - lo) / (hi - lo)) * (W - pad - 10);
  const bw = (W - pad - 10) / bins;
  const parts = [`<svg viewBox="0 0 ${W} ${Hh + 40}" width="100%">`];
  counts.forEach((c, b) => {
    const h = (c / maxC) * Hh;
    parts.push(`<rect x="${pad + b * bw + 1}" y="${Hh - h + 8}" width="${bw - 2}" height="${h}" fill="${clsOf[b] ? CLS_COLOR[clsOf[b]] : '#cbd5e1'}"><title>${c} shelves</title></rect>`);
  });
  for (const [v, t] of [[C.largeBelow, `${C.largeBelow} (Large below)`], [C.tinyFrom, `${C.tinyFrom} (natural break)`]]) {
    parts.push(`<line x1="${xOf(v)}" x2="${xOf(v)}" y1="4" y2="${Hh + 10}" stroke="#0f172a" stroke-dasharray="4 3"/><text x="${xOf(v) + 4}" y="16" font-size="11">${t}</text>`);
  }
  for (const v of [1, 2, 5, 10, 20, 50, 100, 200, 300]) {
    parts.push(`<text x="${xOf(v)}" y="${Hh + 26}" font-size="10" text-anchor="middle" fill="#64748b">${v}</text>`);
  }
  parts.push(`<text x="${W / 2}" y="${Hh + 38}" font-size="10" text-anchor="middle" fill="#64748b">items on one shelf level (log scale) · bar = number of shelves</text></svg>`);
  return parts.join('');
}

function trendGrid() {
  const C = state.P.classification;
  const by = new Map();
  for (const s of C.shelves) {
    if (!by.has(s.cab)) by.set(s.cab, []);
    by.get(s.cab).push(s);
  }
  const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const cabs = [...by.keys()].sort((a, b) => (a.startsWith('WS') === b.startsWith('WS') ? natural(a, b) : a.startsWith('WS') ? -1 : 1));
  return `<div class="trend">${cabs
    .map(
      (c) => `<div><b>${esc(c)}</b></div><div class="cells">${by
        .get(c)
        .sort((a, b) => natural(a.dr, b.dr))
        .map((s) => `<span class="cell ${s.cls ? '' : 'sparse'}" style="${s.cls ? `background:${CLS_COLOR[s.cls]}` : ''}" title="${esc(c)}/${esc(s.dr)}: ${s.count} items">${esc(s.dr)}:${s.count}</span>`)
        .join('')}</div>`,
    )
    .join('')}</div>`;
}

/* ---- lifting */

function renderLifting() {
  const P = state.P;
  const lm = P.ergo.landmarks;
  const cfg = P.cfg;
  const used = new Map(P.capacity.mix.map((m) => [m.profile.id, m.count]));
  const bands = Object.fromEntries(CLASSES.map((c) => [c, allowedBands(c, cfg, lm)]));
  return `
  <div class="card">
    <h2>Step 2 · OSHA lifting limits → which shelf stacks are allowed</h2>
    <p>OSHA has no fixed weight limit. Its Technical Manual (Section VII, Ch. 1) evaluates lifting with the <b>Revised NIOSH Lifting Equation</b>. Each shelf is checked for the heaviest item of its class, at the hand height where the operator grips it:</p>
    <pre class="algo">RWL = LC × HM × VM × DM × AM × FM × CM          lifting index LI = load / RWL  (must be ≤ ${cfg.niosh.maxLI})
LC = ${cfg.niosh.lcKg} kg   HM = 25/H   VM = 1 − 0.003·|V − V₀|   DM = 0.82 + 4.5/D   AM = 1 − 0.0032·A
V₀ = knuckle height of a ${lm.stature} cm operator = ${fx(lm.knuckle)} cm (NIOSH uses 75 cm for its reference population)
D = |V − ${cfg.niosh.destinationCm} cm trolley/bench|   A = ${cfg.niosh.asymmetryDeg}°   FM = ${cfg.niosh.fm} (occasional lifts)   coupling = ${cfg.niosh.coupling}
V (hand height) = shelf surface + grip height of the item;  NIOSH is undefined above 175 cm.</pre>
    <p>Classic storage guidance is also applied as hard zones: heavy items only between knee and shoulder, mid-size items no higher than eye level, and tiny items anywhere within overhead reach.</p>
  </div>
  <div class="grid2">
    <div class="card"><h3>Operator ${lm.stature} cm: body landmarks</h3>
      <table><tbody>${['knee', 'knuckle', 'elbow', 'shoulder', 'eye', 'reach'].map((k) => `<tr><td>${LANDMARK_LABELS[k]}</td><td class="num">${fx(lm[k])} cm</td><td class="muted">${fx(cfg.operator.ratios[k], 3)} × stature</td></tr>`).join('')}</tbody></table>
      <h3>Per-class rule and resulting allowed hand height</h3>
      <table><thead><tr><th>Class</th><th>Checked at</th><th>Zone</th><th>H</th><th>Opening / grip</th><th>Allowed hand height</th></tr></thead><tbody>
      ${CLASSES.map((c) => {
        const k = cfg.classes[c];
        const [a, b] = cfg.zones[c];
        return `<tr><td>${pill(c)}</td><td>${k.maxKg} kg</td><td>${LANDMARK_LABELS[a]} → ${LANDMARK_LABELS[b]}</td><td>${k.hCm} cm</td><td>${k.clearMm} / ${k.gripMm} mm</td><td><b>${bands[c].map(([x, y]) => `${fx(x, 0)}–${fx(y, 0)} cm`).join(', ') || 'none'}</b></td></tr>`;
      }).join('')}</tbody></table>
      <p class="muted">Shelf surface range = allowed hand height − grip height. For example, a Large case gripped by its top handle (${cfg.classes.L.gripMm} mm above the shelf) must sit on a surface between ${bands.L[0] ? `${fx(Math.max(0, bands.L[0][0] * 10 - cfg.classes.L.gripMm), 0)} and ${fx(bands.L[0][1] * 10 - cfg.classes.L.gripMm, 0)}` : '—'} mm.</p>
    </div>
    <div class="card"><h3>Allowed zones (cm)</h3>${zonesSvg(bands)}</div>
  </div>
  <div class="card">
    <h3>Shelf profiles (stacks from bottom to top): ${P.ergo.stacksEnumerated} safe stacks enumerated → ${P.ergo.countVectors} distinct mixes → ${P.ergo.profiles.length} Pareto-optimal profiles</h3>
    <p class="muted">Starting at the ${cfg.cabinet.plinthMm} mm plinth, a depth-first search adds a Large, Mid or Tiny shelf whenever that shelf passes every rule. Each shelf adds its opening plus a ${cfg.cabinet.shelfMm} mm board, and the stack must stay within the ${cfg.cabinet.heightMm} mm cabinet. A profile is dropped if another one has at least as many shelves of every class.</p>
    <div style="display:flex;flex-wrap:wrap;gap:12px">${P.ergo.profiles
      .map((p) => `<div style="width:180px;text-align:center">${miniProfileSvg(p)}<div><b>${p.code}</b> ${used.get(p.id) ? `<span class="pill grey">×${used.get(p.id)} in plan</span>` : ''}</div><div class="muted">L${p.counts.L} M${p.counts.M} T${p.counts.T} · max LI ${fx(p.maxLi, 2)} · top ${p.unusedTopMm} mm unused</div></div>`)
      .join('')}</div>
  </div>`;
}

function zonesSvg(bands) {
  const lm = state.P.ergo.landmarks;
  const Hc = 250;
  const k = 1.4;
  const y = (cm) => 10 + (Hc - cm) * k;
  const parts = [`<svg viewBox="0 0 530 ${Hc * k + 30}" width="100%">`];
  CLASSES.forEach((c, i) => {
    const x = 70 + i * 90;
    parts.push(`<text x="${x + 30}" y="${y(0) + 16}" text-anchor="middle" font-size="12">${label(c)}</text>`);
    for (const [a, b] of bands[c]) parts.push(`<rect x="${x}" y="${y(Math.min(b, Hc))}" width="60" height="${(Math.min(b, Hc) - a) * k}" fill="${CLS_COLOR[c]}" opacity=".75"/>`);
  });
  parts.push(`<rect x="60" y="${y(245)}" width="290" height="${245 * k}" fill="none" stroke="#334155" stroke-dasharray="2 2"/><text x="355" y="${y(245) + 4}" font-size="10">cabinet top 245</text>`);
  for (const key of ['knee', 'knuckle', 'elbow', 'shoulder', 'eye', 'reach']) {
    parts.push(`<line x1="40" x2="350" y1="${y(lm[key])}" y2="${y(lm[key])}" stroke="#7c3aed" stroke-dasharray="3 3"/><text x="355" y="${y(lm[key]) + 4}" font-size="10" fill="#7c3aed">${LANDMARK_LABELS[key]} ${fx(lm[key], 0)}</text>`);
  }
  for (let v = 0; v <= 250; v += 50) parts.push(`<text x="30" y="${y(v) + 4}" font-size="10" text-anchor="end" fill="#64748b">${v}</text>`);
  parts.push('</svg>');
  return parts.join('');
}

function miniProfileSvg(p) {
  const H = state.P.cfg.cabinet.heightMm;
  const k = 0.08;
  const y = (mm) => 4 + (H - mm) * k;
  const parts = [`<svg viewBox="0 0 120 ${H * k + 8}" width="110"><rect x="20" y="${y(H)}" width="80" height="${H * k}" fill="#f8fafc" stroke="#334155"/>`];
  for (const s of p.shelves) {
    parts.push(`<rect x="22" y="${y(s.surfaceMm + s.clearMm)}" width="76" height="${s.clearMm * k - 1}" fill="${CLS_COLOR[s.cls]}" opacity=".75"/><text x="60" y="${y(s.surfaceMm + s.clearMm / 2) + 4}" font-size="10" fill="#fff" text-anchor="middle">${s.cls}</text>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

/* ---- capacity */

function renderCapacity() {
  const P = state.P;
  const cap = P.capacity;
  const over = CLASSES.flatMap((c) => cap.overflow[c]);
  const overNoUse = over.filter((i) => P.items[i].r.y === 0).length;
  const maxL = Math.max(...P.ergo.profiles.map((p) => p.counts.L));
  const allOver = over.slice().sort((a, b) => P.value[b] - P.value[a]);
  return `
  <div class="card">
    <h2>Step 3 · Capacity plan: which shelf profile goes into how many of the ${P.cfg.cabinet.count} cabinets</h2>
    <ol class="steps">
      <li>Demand: active items per class are sorted by <b>value = 1 + retrieval score</b> (window: ${esc(WINDOWS[P.cfg.frequency.window]?.label)}). Every item counts, and busier items count more.</li>
      <li>n shelves of a class house that class's n × capacity most valuable items, so the housed value of any profile mix is a prefix sum.</li>
      <li>Search: every single-profile and two-profile mix is tried exhaustively, then a local search moves blocks of 16/8/4/2/1 cabinets between profiles until nothing improves. A tie goes to the mix with the most balanced spare capacity.</li>
      <li>Items that still do not fit are listed as <b>overflow</b>. They are the least-retrieved items of that class.</li>
    </ol>
    <table><thead><tr><th>Class</th><th class="num">Active demand</th><th class="num">Items/shelf</th><th class="num">Shelves needed</th><th class="num">Shelves in plan</th><th class="num">Slots</th><th class="num">Housed</th><th class="num">Overflow</th></tr></thead><tbody>
    ${CLASSES.map((c) => `<tr><td>${pill(c)}</td><td class="num">${int(P.demand[c].length)}</td><td class="num">${P.cap[c]}</td><td class="num">${int(Math.ceil(P.demand[c].length / P.cap[c]))}</td><td class="num">${cap.shelves[c]}</td><td class="num">${int(cap.slots[c])}</td><td class="num">${int(cap.housed[c].length)}</td><td class="num">${int(cap.overflow[c].length)}</td></tr>`).join('')}
    </tbody></table>
    <h3>Chosen mix</h3>
    <div class="kpis">${cap.mix.map((m) => `<div class="kpi"><b>${m.profile.code} × ${m.count}</b><span>L${m.profile.counts.L} M${m.profile.counts.M} T${m.profile.counts.T} per cabinet</span></div>`).join('')}
      <div class="kpi"><b>${pct(cap.valueHoused / cap.valueTotal, 1)}</b><span>of demand value housed</span></div></div>
    ${over.length
      ? `<div class="warn"><b>${int(over.length)} items do not fit.</b> For a ${P.ergo.landmarks.stature} cm operator, at most <b>${maxL}</b> Large shelves per cabinet are safe, at hand heights ${P.ergo.profiles.find((p) => p.counts.L === maxL).shelves.filter((s) => s.cls === 'L').map((s) => `${fx(s.V, 0)} cm`).join(' and ')}. A third would put a ${P.cfg.classes.L.maxKg} kg case above shoulder height. So 80 cabinets give at most ${maxL * 80} Large shelves ≈ ${int(maxL * 80 * P.cap.L)} Large items, while Mid-size items also need room in the same knee-to-eye zone.
        ${int(overNoUse)} of the overflow items (${pct(overNoUse / over.length)}) had <b>no retrievals in the last year</b>. Options: send them to off-room / archive storage, add low cabinets for Large-only storage, or review the capacity and weight assumptions in Settings.</div>`
      : `<div class="ok">Everything fits within the lifting limits.</div>`}
  </div>
  ${storageCard()}
  <div class="card"><h3>Overflow list (${int(over.length)}), most valuable first</h3>
    ${over.length ? `<div class="scroll"><table><thead><tr><th>Barcode</th><th>Name</th><th>Type</th><th>Class</th><th class="num">Last yr</th><th class="num">3 yr</th><th>Old loc.</th><th>Status</th></tr></thead><tbody>
      ${allOver.slice(0, 500).map((i) => { const it = P.items[i]; return `<tr><td class="mono"><a class="link" data-find="${esc(it.b)}">${esc(it.b)}</a></td><td>${esc(it.name)}</td><td>${esc(it.type)}</td><td>${pill(P.cls[i])}</td><td class="num">${it.r.y}</td><td class="num">${it.r.y3}</td><td>${esc(it.cab)}/${esc(it.dr)}</td><td>${esc(it.status)}</td></tr>`; }).join('')}
      </tbody></table></div>${over.length > 500 ? '<p class="muted">First 500 shown. Use Export CSV for all.</p>' : ''}` : '<p class="muted">None.</p>'}
  </div>`;
}

/* ---- capacity: size chart and storable space */

/** Storable space of the plan. Usable shelf size is taken as cabinet width × depth (outer dimensions). */
function storableSpace() {
  const P = state.P;
  const cab = P.cfg.cabinet;
  const W = cab.widthMm;
  const D = cab.depthMm;
  const nCabs = P.room.cabinets.length;
  const byClass = Object.fromEntries(CLASSES.map((c) => [c, { shelves: 0, volMm3: 0 }]));
  const profiles = P.capacity.mix.map(({ profile, count }) => {
    const per = { L: 0, M: 0, T: 0 };
    let slots = 0;
    let volMm3 = 0;
    for (const s of profile.shelves) {
      per[s.cls]++;
      slots += P.cap[s.cls];
      volMm3 += W * D * s.clearMm;
      byClass[s.cls].shelves += count;
      byClass[s.cls].volMm3 += count * W * D * s.clearMm;
    }
    return { profile, count, per, slots, volM3: volMm3 / 1e9 };
  });
  const rows = CLASSES.map((c) => {
    const b = byClass[c];
    const slots = P.capacity.slots[c];
    const housed = P.capacity.housed[c].length;
    return {
      c,
      shelves: b.shelves,
      perShelf: P.cap[c],
      slots,
      housed,
      demand: P.demand[c].length,
      overflow: P.capacity.overflow[c].length,
      used: slots ? housed / slots : 0,
      lengthM: (b.shelves * W) / 1000,
      areaM2: (b.shelves * W * D) / 1e6,
      volM3: b.volMm3 / 1e9,
    };
  });
  const totalVolM3 = (nCabs * W * D * cab.heightMm) / 1e9;
  const storableM3 = rows.reduce((s, r) => s + r.volM3, 0);
  return { rows, profiles, nCabs, W, D, H: cab.heightMm, totalVolM3, storableM3 };
}

function sizeChartSvg(S) {
  const rows = S.rows;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.demand, r.slots)));
  const Wd = 900;
  const left = 205;
  const right = 250;
  const barH = 22;
  const span = Wd - left - right;
  const sx = (v) => (v / max) * span;
  const groupH = 2 * barH + 12 + 26;
  const H = 34 + rows.length * groupH + 40;
  const parts = [`<svg viewBox="0 0 ${Wd} ${H}" width="100%" class="sizechart" xmlns="http://www.w3.org/2000/svg">
    <defs><pattern id="ovHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#fee2e2"/><line x1="0" y1="0" x2="0" y2="8" stroke="#dc2626" stroke-width="3"/></pattern></defs>`];
  const ticks = 5;
  const step = Math.pow(10, Math.floor(Math.log10(max / ticks)));
  const nice = [1, 2, 2.5, 5, 10].map((m) => m * step).find((s) => max / s <= ticks + 1) ?? step * 10;
  for (let v = 0; v <= max + 1e-9; v += nice) {
    const x = left + sx(v);
    parts.push(`<line x1="${x}" x2="${x}" y1="24" y2="${H - 34}" stroke="#e2e8f0"/><text x="${x}" y="${H - 18}" font-size="11" text-anchor="middle" fill="#64748b">${int(v)}</text>`);
  }
  parts.push(`<text x="${left + span / 2}" y="${H - 2}" font-size="11" text-anchor="middle" fill="#64748b">items</text>`);
  rows.forEach((r, i) => {
    const y = 30 + i * groupH;
    const color = CLS_COLOR[r.c];
    parts.push(`<text x="0" y="${y + barH + 10}" font-size="15" font-weight="700" fill="${color}">${esc(label(r.c))}</text>
      <text x="0" y="${y + barH + 28}" font-size="11" fill="#64748b">${r.perShelf} items / shelf</text>`);
    // Demand: housed + overflow
    const y1 = y;
    parts.push(`<text x="${left - 8}" y="${y1 + 15}" font-size="12" text-anchor="end" fill="#334155">Need a place</text>
      <rect x="${left}" y="${y1}" width="${Math.max(0, sx(r.housed))}" height="${barH}" fill="${color}"><title>${int(r.housed)} housed</title></rect>
      <rect x="${left + sx(r.housed)}" y="${y1}" width="${Math.max(0, sx(r.overflow))}" height="${barH}" fill="url(#ovHatch)" stroke="#dc2626" stroke-width="${r.overflow ? 1 : 0}"><title>${int(r.overflow)} overflow</title></rect>
      <text x="${left + sx(r.demand) + 8}" y="${y1 + 15}" font-size="12" fill="#0f172a"><tspan font-weight="700">${int(r.demand)}</tspan> items${r.overflow ? ` · <tspan fill="#dc2626" font-weight="700">${int(r.overflow)} overflow</tspan>` : ' · all housed'}</text>`);
    // Storable: used + spare
    const y2 = y + barH + 6;
    parts.push(`<text x="${left - 8}" y="${y2 + 15}" font-size="12" text-anchor="end" fill="#334155">Storable slots</text>
      <rect x="${left}" y="${y2}" width="${Math.max(0, sx(Math.min(r.housed, r.slots)))}" height="${barH}" fill="${color}" fill-opacity=".45"><title>${int(r.housed)} slots used</title></rect>
      <rect x="${left + sx(Math.min(r.housed, r.slots))}" y="${y2}" width="${Math.max(0, sx(r.slots - r.housed))}" height="${barH}" fill="#f1f5f9" stroke="#94a3b8" stroke-dasharray="3 2"><title>${int(r.slots - r.housed)} slots spare</title></rect>
      <text x="${left + sx(r.slots) + 8}" y="${y2 + 15}" font-size="12" fill="#0f172a"><tspan font-weight="700">${int(r.slots)}</tspan> slots (${r.shelves} shelves) · ${pct(r.used)} used</text>`);
  });
  parts.push('</svg>');
  return parts.join('');
}

function storageCard() {
  const S = storableSpace();
  const f2 = (x) => fx(x, 2);
  const tot = S.rows.reduce(
    (a, r) => ({ shelves: a.shelves + r.shelves, slots: a.slots + r.slots, housed: a.housed + r.housed, demand: a.demand + r.demand, lengthM: a.lengthM + r.lengthM, areaM2: a.areaM2 + r.areaM2, volM3: a.volM3 + r.volM3 }),
    { shelves: 0, slots: 0, housed: 0, demand: 0, lengthM: 0, areaM2: 0, volM3: 0 },
  );
  const notStorable = S.totalVolM3 - S.storableM3;
  return `<div class="card">
    <h2>Size chart and storable space</h2>
    <p class="muted">For each size class: how many active items need a place (housed + overflow), against how many slots the safe shelves of this plan can store (used + spare). Slots = shelves × items per shelf.</p>
    ${sizeChartSvg(S)}
    <div class="legend" style="margin:4px 0 14px">${CLASSES.map((c) => `<span><i style="background:${CLS_COLOR[c]}"></i>${esc(label(c))}: housed / used</span>`).join('')}
      <span><i style="background:repeating-linear-gradient(45deg,#fee2e2 0 3px,#dc2626 3px 5px)"></i>overflow (no slot)</span>
      <span><i style="background:#f1f5f9;border:1px dashed #94a3b8"></i>spare slots</span></div>
    <div class="grid2">
      <div>
        <h3>Storable space by size class (whole room, ${S.nCabs} cabinets)</h3>
        <table><thead><tr><th>Class</th><th class="num">Shelves</th><th class="num">Items/shelf</th><th class="num">Slots</th><th class="num">Housed</th><th class="num">Used</th><th class="num">Shelf length</th><th class="num">Shelf area</th><th class="num">Volume</th></tr></thead><tbody>
        ${S.rows.map((r) => `<tr><td>${pill(r.c)}</td><td class="num">${r.shelves}</td><td class="num">${r.perShelf}</td><td class="num">${int(r.slots)}</td><td class="num">${int(r.housed)}</td><td class="num">${pct(r.used)}</td><td class="num">${fx(r.lengthM, 1)} m</td><td class="num">${fx(r.areaM2, 1)} m²</td><td class="num">${f2(r.volM3)} m³</td></tr>`).join('')}
        <tr class="total"><td><b>Total</b></td><td class="num"><b>${tot.shelves}</b></td><td></td><td class="num"><b>${int(tot.slots)}</b></td><td class="num"><b>${int(tot.housed)}</b></td><td class="num"><b>${pct(tot.slots ? tot.housed / tot.slots : 0)}</b></td><td class="num"><b>${fx(tot.lengthM, 1)} m</b></td><td class="num"><b>${fx(tot.areaM2, 1)} m²</b></td><td class="num"><b>${f2(tot.volM3)} m³</b></td></tr>
        </tbody></table>
        <div class="kpis" style="margin-top:10px">
          <div class="kpi"><b>${f2(S.totalVolM3)} m³</b><span>total cabinet volume</span></div>
          <div class="kpi"><b>${f2(S.storableM3)} m³</b><span>storable (${pct(S.storableM3 / S.totalVolM3)})</span></div>
          <div class="kpi"><b>${f2(notStorable)} m³</b><span>not storable (${pct(notStorable / S.totalVolM3)})</span></div>
        </div>
        <p class="muted">Shelf length = shelves × cabinet width (${S.W} mm); area = length × depth (${S.D} mm); volume = area × shelf opening height (Large ${state.P.cfg.classes.L.clearMm}, Mid ${state.P.cfg.classes.M.clearMm}, Tiny ${state.P.cfg.classes.T.clearMm} mm). “Not storable” is the lowest-shelf plinth, shelf boards and the space above the safe reach height. Cabinet outer dimensions are used, so real internal space is slightly smaller.</p>
      </div>
      <div>
        <h3>By shelf profile (per cabinet → all cabinets)</h3>
        <table><thead><tr><th>Profile</th><th class="num">Cabinets</th><th class="num">L / M / T shelves</th><th class="num">Slots per cabinet</th><th class="num">Volume per cabinet</th><th class="num">Slots total</th><th class="num">Volume total</th><th class="num">Unused top</th></tr></thead><tbody>
        ${S.profiles.map((x) => `<tr><td><b>${esc(x.profile.code)}</b></td><td class="num">${x.count}</td><td class="num">${x.per.L} / ${x.per.M} / ${x.per.T}</td><td class="num">${int(x.slots)}</td><td class="num">${f2(x.volM3)} m³</td><td class="num">${int(x.slots * x.count)}</td><td class="num">${f2(x.volM3 * x.count)} m³</td><td class="num">${x.profile.unusedTopMm} mm</td></tr>`).join('')}
        </tbody></table>
        <p class="muted">Slots per cabinet = Σ shelves × items per shelf of that class. “Unused top” is the height above the highest safe shelf that is left empty for lifting safety.</p>
      </div>
    </div>
  </div>`;
}

/* ---- algorithms */

function renderAlgorithms() {
  const P = state.P;
  const fr = P.results.frequency;
  const fa = P.results.family;
  const rows = [
    ['Retrieval-weighted access time', `${fx(fr.metrics.weightedSec, 2)} s`, `${fx(fa.metrics.weightedSec, 2)} s`, 'lower = faster picking'],
    ['Operator time / year', `${int(fr.metrics.operatorHoursPerYear)} h`, `${int(fa.metrics.operatorHoursPerYear)} h`, 'Σ retrievals × round-trip'],
    ['Cabinets per family (avg)', fx(fr.metrics.meanCabinetsPerFamily, 2), fx(fa.metrics.meanCabinetsPerFamily, 2), `${int(fr.metrics.families)} families with ≥ 2 items`],
    ['Families in one cabinet', pct(fr.metrics.pctFamiliesOneCabinet, 1), pct(fa.metrics.pctFamiliesOneCabinet, 1), ''],
    ['Families on one face (4 cabinets)', pct(fr.metrics.pctFamiliesOneFace, 1), pct(fa.metrics.pctFamiliesOneFace, 1), 'one aisle opening serves the whole family'],
    ['Items in their family’s main cabinet', pct(fr.metrics.pctItemsWithFamilyCore, 1), pct(fa.metrics.pctItemsWithFamilyCore, 1), ''],
  ];
  const order = [...P.room.cabinets].sort((a, b) => a.accessRank - b.accessRank);
  const famStep = new Map(fa.path.map((idx, s) => [idx, s + 1]));
  const a = P.cfg.access;
  return `
  <div class="card"><h2>Step 4 · Placement algorithms</h2>
    <p>Both algorithms use the same housed items and the same profile mix from Step 3, so the comparison is like for like. Every shelf they fill already passed the lifting check in Step 2.</p>
    <h3>Access cost model (shared)</h3>
    <pre class="algo">round trip (s) = 2 × walk / ${a.walkSpeedMps} m/s  +  carriage moves × ${a.carriageMoveSec} s
walk           = from the exit (east end of the centre aisle) west along the centre aisle to the opened aisle,
                 then north/south to the cabinet centre
carriage moves = |parked aisle (gap ${a.parkedGap}, as drawn: between carriage 4 and the east fixed row) − aisle the cabinet faces|
in-cabinet     = + ${a.verticalSecPerCm} s per cm the hand height is away from elbow height (${fx(P.goldenCm)} cm)</pre>
    <table><thead><tr><th>Metric</th><th>1 · Frequency</th><th>2 · Family</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r[0]}</td><td><b>${r[1]}</b></td><td><b>${r[2]}</b></td><td class="muted">${r[3]}</td></tr>`).join('')}</tbody></table>
  </div>
  <div class="grid2">
    <div class="card"><h3>1 · Frequency based (popularity slotting)</h3>
      <pre class="algo">score(item) = ${esc(WINDOWS[P.cfg.frequency.window]?.label)}
queue[c]    = housed items of class c sorted by score ↓
for cabinet in cabinets sorted by round-trip time ↑:
    for each profile with cabinets left:
        gain = Σ_c  sum of score of the next shelves(c) × cap(c) items in queue[c]
    take the profile with max gain (tie → profile with most cabinets left)
    pop those items; inside the cabinet the hottest chunk of
    class c goes to that class's shelf nearest elbow height
    items inside a shelf: score ↓ from slot 1</pre>
      <p class="muted">The busiest items end up in the cabinets nearest the exit that need no carriage movement (east fixed row, carriage 4 east side, aisle end first), at elbow-to-knuckle height.</p>
    </div>
    <div class="card"><h3>2 · Family based</h3>
      <pre class="algo">family(item)   = device code in the name (CL65, MS62, RT40…)
                 else the name prefix (AP/SY, YKW/WLP, TCGTL…)
platform       = tester family of the system (TMT, TER, LTX, EAGLE…)
family order   = platform heat ↓, family heat ↓   (heat = Σ score)
path           = cabinet faces by round-trip time ↑,
                 inside a face: centre aisle → wall
stream[c]      = housed class-c items in family order
for cabinet along path:
    for each profile with cabinets left:
        F = family at the head of the slowest stream if every
            stream filled this cabinet completely
        take[c] = items of families ≤ F (≤ shelf space), but never
                  leave more empty slots than class c has spare
        spread = max(head family) − min(head family) afterwards
    take the profile with min spread (tie → more items, more left)
    so one family's Large boards, Mid DUT boards and Tiny
    probe cards land in the same cabinet / face</pre>
      <p class="muted">${int(fa.families.length)} families. Platforms stay in contiguous zones, and busier platforms sit closer to the exit.</p>
    </div>
  </div>
  <div class="card"><h3>Cabinet order and what each algorithm put there</h3>
    <div class="scroll"><table><thead><tr><th>Cabinet</th><th>Location</th><th class="num">Round trip</th><th class="num">Rank</th><th>Freq profile</th><th class="num">Freq retr./yr</th><th class="num">Family step</th><th>Family profile</th><th>Families (family algo)</th></tr></thead><tbody>
    ${order.map((c) => { const r1 = fr.cabinets[c.idx]; const r2 = fa.cabinets[c.idx]; return `<tr><td><a class="link" data-cab="${c.idx}">${c.id}</a></td><td>${c.block} · ${esc(c.rowName)} · pos ${c.pos}</td><td class="num">${fx(c.accessSec)} s</td><td class="num">${c.accessRank}</td><td>${r1.profileCode}</td><td class="num">${fx(cabinetHeat(r1))}</td><td class="num">${famStep.get(c.idx)}</td><td>${r2.profileCode}</td><td>${r2.why.families.slice(0, 6).map(esc).join(', ')}${r2.why.families.length > 6 ? ' …' : ''}</td></tr>`; }).join('')}
    </tbody></table></div></div>
  <div class="card"><h3>Busiest families: where they end up</h3>
    <div class="scroll"><table><thead><tr><th>#</th><th>Family</th><th>Platform</th><th class="num">Items</th><th class="num">Retr./yr</th><th>Frequency: cabinets</th><th>Family: cabinets</th></tr></thead><tbody>
    ${[...fa.families].sort((x, y) => y.heat - x.heat).slice(0, 60).map((f, k) => `<tr><td>${k + 1}</td><td><b>${esc(f.key)}</b></td><td>${esc(f.platform)}</td><td class="num">${f.n}</td><td class="num">${fx(f.heat)}</td><td>${famCabs(fr, f.key)}</td><td>${famCabs(fa, f.key)}</td></tr>`).join('')}
    </tbody></table></div></div>`;
}

function famCabs(R, key) {
  const P = state.P;
  const m = new Map();
  for (const c of CLASSES) for (const i of P.capacity.housed[c]) if (P.fam[i] === key) m.set(R.loc.cab[i], (m.get(R.loc.cab[i]) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${P.room.cabinets[c].id}(${n})`).join(' ');
}

/* ---- find */

function renderFind() {
  const P = state.P;
  const q = state.query.trim().toUpperCase();
  let hits = [];
  if (q.length >= 2) {
    hits = P.items.filter((it) => it.b.toUpperCase().includes(q) || it.name.toUpperCase().includes(q) || P.fam[it.i] === q).slice(0, 40);
  }
  return `<div class="card"><h2>Find an item: old location → new location and the reasoning</h2>
    <input id="q" placeholder="Barcode, name or family (e.g. A4PC5560, CL65)" value="${esc(state.query)}" style="width:420px">
    <span class="muted">${q.length >= 2 ? `${hits.length}${hits.length === 40 ? '+' : ''} match(es)` : 'type at least 2 characters'}</span></div>
    ${hits.map((it) => itemCard(it.i)).join('')}`;
}

function itemCard(i) {
  const P = state.P;
  const it = P.items[i];
  const block = (algo, title) => {
    const p = placement(algo, i);
    return `<div><h3>${title}: ${p ? `<a class="link" data-cab="${p.cab.idx}" data-algo-go="${algo}">${p.cab.id}</a> · level ${p.shelf.level} · slot ${p.slot}` : `<span class="pill grey">${P.status[i] === 'overflow' ? 'OVERFLOW' : 'EXCLUDED'}</span>`}</h3><div class="why">${placementReason(algo, i)}</div></div>`;
  };
  return `<div class="card">
    <div class="shelf-head"><div><b class="mono">${esc(it.b)}</b> · ${esc(it.name)}</div><div>${pill(P.cls[i])}</div></div>
    <div class="muted">${esc(it.type)} · ${esc(it.system)} · family <b>${esc(P.fam[i])}</b> (${esc(P.plat[i])}) · status ${esc(it.status)} · ${esc(it.loc)}</div>
    <div class="muted">Old location ${esc(it.cab)} / level ${esc(it.dr) || '—'} / slot ${esc(it.slot) || '—'} · retrievals: month ${it.r.m}, year ${it.r.y}, 3 yr ${it.r.y3}, 5 yr ${it.r.y5}, all ${it.r.all} → score ${fx(P.f[i], 2)}/yr</div>
    <h3>Size class</h3><div class="why">${classReason(i)}</div>
    <div class="grid2">${block('frequency', '1 · Frequency')}${block('family', '2 · Family')}</div>
  </div>`;
}

/* ------------------------------------------------------------------ settings */

function openSettings() {
  const P = state.P;
  const cfg = P.cfg;
  const statuses = new Map();
  P.items.forEach((it) => statuses.set(it.status, (statuses.get(it.status) ?? 0) + 1));
  const num = (name, val, lbl, step = 'any', placeholder = '') =>
    `<label>${lbl}<input type="number" step="${step}" name="${name}" value="${val ?? ''}" placeholder="${placeholder}"></label>`;
  const dlg = $('#settings');
  dlg.innerHTML = `<form method="dialog" id="setForm"><div class="set-body"><h2>Settings</h2>
    <fieldset><legend>Operator & scope</legend><div class="form">
      ${num('operator.statureCm', cfg.operator.statureCm, 'Operator height (cm)', '1')}
      <label>Retrieval score window<select name="frequency.window">${Object.entries(WINDOWS).map(([k, w]) => `<option value="${k}" ${k === cfg.frequency.window ? 'selected' : ''}>${esc(w.label)}</option>`).join('')}</select></label>
    </div>
    <p class="muted" style="margin:8px 0 4px">Exclude statuses (not placed in the new room):</p>
    <div class="form">${[...statuses].sort((a, b) => b[1] - a[1]).map(([s, n]) => `<label class="chk"><input type="checkbox" name="exclude" value="${esc(s)}" ${cfg.statusExclude.includes(s) ? 'checked' : ''}>${esc(s)} (${n})</label>`).join('')}</div></fieldset>
    <fieldset><legend>Size classification</legend><div class="form">
      ${num('classify.largeBelow', cfg.classify.largeBelow, 'Large if items/shelf below', '1')}
      ${num('classify.minShelfItems', cfg.classify.minShelfItems, 'Ignore shelves with fewer than', '1')}
    </div></fieldset>
    ${CLASSES.map((c) => `<fieldset><legend>${cfg.classes[c].label}</legend><div class="form">
      ${num(`classes.${c}.maxKg`, cfg.classes[c].maxKg, 'Max weight checked (kg)')}
      ${num(`classes.${c}.clearMm`, cfg.classes[c].clearMm, 'Shelf opening (mm)', '1')}
      ${num(`classes.${c}.gripMm`, cfg.classes[c].gripMm, 'Grip height above shelf (mm)', '1')}
      ${num(`classes.${c}.hCm`, cfg.classes[c].hCm, 'NIOSH horizontal distance H (cm)')}
      ${num(`classes.${c}.capacity`, cfg.classes[c].capacity, 'Items per shelf (blank = data median)', '1', `auto: ${P.cap[c]}`)}
    </div></fieldset>`).join('')}
    <fieldset><legend>Cabinet</legend><div class="form">
      ${num('cabinet.heightMm', cfg.cabinet.heightMm, 'Height (mm)', '1')}
      ${num('cabinet.shelfMm', cfg.cabinet.shelfMm, 'Shelf thickness (mm)')}
      ${num('cabinet.plinthMm', cfg.cabinet.plinthMm, 'Bottom shelf / plinth (mm)', '1')}
    </div></fieldset>
    <fieldset><legend>NIOSH lifting equation</legend><div class="form">
      ${num('niosh.destinationCm', cfg.niosh.destinationCm, 'Destination height: trolley (cm)')}
      ${num('niosh.asymmetryDeg', cfg.niosh.asymmetryDeg, 'Trunk twist A (°)')}
      ${num('niosh.fm', cfg.niosh.fm, 'Frequency multiplier FM')}
      <label>Coupling<select name="niosh.coupling">${['good', 'fair', 'poor'].map((v) => `<option ${v === cfg.niosh.coupling ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      ${num('niosh.maxLI', cfg.niosh.maxLI, 'Max lifting index')}
    </div></fieldset>
    <fieldset><legend>Access model</legend><div class="form">
      ${num('access.walkSpeedMps', cfg.access.walkSpeedMps, 'Walking speed (m/s)')}
      ${num('access.carriageMoveSec', cfg.access.carriageMoveSec, 'Seconds per carriage move')}
      <label>Parked aisle position<select name="access.parkedGap">${[0, 1, 2, 3, 4].map((g) => `<option value="${g}" ${g === cfg.access.parkedGap ? 'selected' : ''}>gap ${g}${g === 4 ? ' (as drawn, next to the east fixed row)' : g === 0 ? ' (next to the west fixed row)' : ''}</option>`).join('')}</select></label>
      ${num('access.verticalSecPerCm', cfg.access.verticalSecPerCm, 'Seconds per cm away from elbow height')}
    </div></fieldset>
    </div><div class="set-foot"><button type="button" id="setReset">Reset to defaults</button><span><button value="cancel">Cancel</button> <button class="primary" id="setApply" value="apply">Apply</button></span></div></form>`;
  $('#setReset').onclick = () => {
    state.userCfg = {};
    localStorage.removeItem(CFG_KEY);
    dlg.close();
    withBusy(recompute);
  };
  $('#setApply').onclick = (e) => {
    e.preventDefault();
    const form = $('#setForm');
    const over = {};
    const setPath = (path, v) => {
      const ks = path.split('.');
      let o = over;
      ks.slice(0, -1).forEach((k) => (o = o[k] ??= {}));
      o[ks[ks.length - 1]] = v;
    };
    for (const el of form.querySelectorAll('input[type=number], select')) {
      if (!el.name) continue;
      const raw = el.value.trim();
      if (el.name.endsWith('.capacity')) setPath(el.name, raw === '' ? null : Number(raw));
      else if (el.tagName === 'SELECT') setPath(el.name, el.name === 'access.parkedGap' ? Number(raw) : raw);
      else if (raw !== '') setPath(el.name, Number(raw));
    }
    over.statusExclude = [...form.querySelectorAll('input[name=exclude]:checked')].map((x) => x.value);
    state.userCfg = over;
    localStorage.setItem(CFG_KEY, JSON.stringify(over));
    dlg.close();
    withBusy(recompute);
  };
  dlg.showModal();
}

function withBusy(fn) {
  busy('Recomputing plan…');
  setTimeout(() => {
    try {
      fn();
    } finally {
      busy(null);
    }
  }, 20);
}

/* ------------------------------------------------------------------ export */

function exportCsv() {
  const P = state.P;
  if (!P) return;
  const algo = state.algo;
  const head = ['barcode', 'name', 'type', 'system', 'family', 'platform', 'size_class', 'class_source', 'status', 'old_cabinet', 'old_level', 'old_slot', 'retrieval_score', 'last_year', 'new_cabinet', 'new_level', 'shelf_surface_mm', 'hand_height_cm', 'lifting_index', 'new_slot', 'placement'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [head.join(',')];
  for (const it of P.items) {
    const i = it.i;
    const p = placement(algo, i);
    lines.push(
      [it.b, it.name, it.type, it.system, P.fam[i], P.plat[i], label(P.cls[i]), P.classification.result[i].src, it.status, it.cab, it.dr, it.slot, P.f[i].toFixed(2), it.r.y,
        p?.cab.id ?? '', p?.shelf.level ?? '', p?.shelf.surfaceMm ?? '', p ? p.shelf.V.toFixed(1) : '', p?.shelf.li != null ? p.shelf.li.toFixed(2) : '', p?.slot ?? '', p ? 'housed' : P.status[i]]
        .map(q)
        .join(','),
    );
  }
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `hwc-room-plan-${algo}.csv` });
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ------------------------------------------------------------------ events */

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  state.tab = b.dataset.tab;
  render();
});
$('#btnRefresh').onclick = () => loadData(true);
$('#btnSettings').onclick = () => state.P && openSettings();
$('#btnExport').onclick = exportCsv;

$('#main').addEventListener('click', (e) => {
  const algoBtn = e.target.closest('[data-algo]');
  if (algoBtn) {
    state.algo = algoBtn.dataset.algo;
    if (state.algo === 'family' && state.color === 'heat') state.color = 'platform';
    if (state.algo === 'frequency' && state.color === 'platform') state.color = 'heat';
    return render();
  }
  const colorBtn = e.target.closest('[data-color]');
  if (colorBtn) {
    state.color = colorBtn.dataset.color;
    return render();
  }
  const find = e.target.closest('[data-find]');
  if (find) {
    state.query = find.dataset.find;
    state.tab = 'find';
    return render();
  }
  const cab = e.target.closest('[data-cab]');
  if (cab) {
    const idx = Number(cab.dataset.cab);
    if (cab.dataset.algoGo) state.algo = cab.dataset.algoGo;
    state.sel = state.tab === 'floor' && state.sel === idx ? null : idx;
    state.tab = 'floor';
    render();
  }
});

let qTimer;
$('#main').addEventListener('input', (e) => {
  if (e.target.id !== 'q') return;
  state.query = e.target.value;
  clearTimeout(qTimer);
  qTimer = setTimeout(render, 250);
});

loadData();
