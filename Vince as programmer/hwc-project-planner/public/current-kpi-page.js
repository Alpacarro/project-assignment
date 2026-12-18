import { $, esc, fx, int, api, busy, yieldToBrowser } from './ui/shared.js';
import { decodeDataset, runPlan } from './lib/plan.js';
import { standardSet, STANDARD_SCOPE } from './lib/standard-set.js';
import { DEFAULTS, mergeConfig } from './lib/config.js';
import { validateCurrentRoomMap, MAP_STORAGE_KEY, DRAWING_WIDTH, DRAWING_HEIGHT } from './lib/current-room.js';
import { routeCabinets, routeLayout, currentRoomKpis, pathTo, isDesk, CURRENT_LEVELS } from './lib/current-kpi.js';
import { normCabinet } from './lib/scope.js';
import { SOURCE_CABINETS } from './lib/packed-shelves.js';
import { handlingIndicators } from './lib/handling.js';
import { assignmentCoverage } from './lib/assign.js';

const pct = (x, d = 1) => (x == null ? '—' : `${(x * 100).toFixed(d)}%`);
const state = { map: null, items: null, caseData: null, projects: [], project: null, route: null, kpi: null, selected: null, compare: null, generatedAt: null };
const LEVELS_KEY = 'hwc-current-kpi-levels-v1';

function savedLevels() {
  try {
    const saved = JSON.parse(localStorage.getItem(LEVELS_KEY) ?? 'null');
    if (Array.isArray(saved)) return CURRENT_LEVELS.map((d) => ({ ...d, ...saved.find((s) => s.names === d.names) }));
  } catch { /* fall back to the defaults */ }
  return CURRENT_LEVELS.map((d) => ({ ...d }));
}

function renderLevels(levels) {
  $('#levels').innerHTML = `<table><thead><tr><th>Cabinets</th><th class="num">Cabinet height (mm)</th><th>Level numbers</th><th class="num">Lowest level number</th>
    <th class="num">Number of levels</th><th class="num">Lowest shelf surface (mm)</th><th class="num">Level spacing (mm)</th></tr></thead><tbody>
    ${levels.map((l, i) => {
    const h = SOURCE_CABINETS.find((s) => s.names === l.names)?.heightMm;
    return `<tr><td>${esc(l.names)}</td><td class="num">${int(h)}</td>
      <td><select name="lv-top-${i}"><option value="top"${l.fromTop ? ' selected' : ''}>from the top (1 = top shelf)</option><option value="bottom"${l.fromTop ? '' : ' selected'}>from the bottom</option></select></td>
      <td class="num"><input type="number" name="lv-first-${i}" value="${l.first}" min="0" max="9" step="1" required></td>
      <td class="num"><input type="number" name="lv-count-${i}" value="${l.levels}" min="1" max="30" step="1" required></td>
      <td class="num"><input type="number" name="lv-bottom-${i}" value="${l.bottomMm}" min="0" step="1" required></td>
      <td class="num">${int((h - l.bottomMm) / l.levels)}</td></tr>`;
  }).join('')}</tbody></table>`;
}

function readLevels() {
  const f = $('#params').elements;
  return CURRENT_LEVELS.map((d, i) => ({ names: d.names, first: Number(f[`lv-first-${i}`].value), levels: Number(f[`lv-count-${i}`].value), bottomMm: Number(f[`lv-bottom-${i}`].value),
    fromTop: f[`lv-top-${i}`].value === 'top' }));
}

function message(text, type = 'err') {
  $('#message').innerHTML = text ? `<div class="${type}">${esc(text)}</div>` : '';
}

function heat(t) {
  const stops = [[254, 243, 199], [251, 146, 60], [185, 28, 28]];
  const x = Math.max(0, Math.min(1, t)) * 2, i = Math.min(1, Math.floor(x)), f = x - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c.join(',')})`;
}

function readForm() {
  const f = $('#params');
  const project = state.projects.find((p) => p.id === f.elements.project.value) ?? state.projects[0];
  const desk = f.elements.desk.value;
  return {
    project,
    plan: f.elements.plan.value, moveSec: Number(f.elements.moveSec.value),
    deskMode: desk === 'nearest' || desk === 'average' ? desk : Number(desk),
    walk: Number(f.elements.walk.value), pick: Number(f.elements.pick.value), putBack: Number(f.elements.putBack.value),
    height: Number(f.elements.height.value), partition: f.elements.partition.checked,
    stature: Number(f.elements.stature.value), vertical: Number(f.elements.vertical.value), stepCm: Number(f.elements.stepCm.value),
    stairSec: Number(f.elements.stairSec.value), assistSec: Number(f.elements.assistSec.value), heightRules: f.elements.heightRules.checked,
    fitLevels: f.elements.fitLevels.checked,
    levels: readLevels(),
  };
}

/** A project layout whose cabinets carry Hardware Map names (like Room 1) can be timed with the hardware where it is. */
function hasNamedLayout(project) {
  const L = project?.layout;
  if (!L) return false;
  const named = (L.placed ?? []).filter((p) => p.category === 'cabinet' && /^(WS\d+|[JKLO])$/.test(normCabinet(p.name))).length;
  return named + (L.blocks ?? []).filter((b) => /^WS$/i.test(b.naming?.prefix ?? '')).length * 10 >= 10;
}

function fillFromProject(project) {
  const cfg = mergeConfig(DEFAULTS, project.settings ?? {});
  const f = $('#params');
  f.elements.plan.value = hasNamedLayout(project) ? 'layout' : 'map';
  f.elements.moveSec.value = cfg.access.carriageMoveSec;
  f.elements.walk.value = cfg.access.walkSpeedMps;
  f.elements.pick.value = cfg.access.pickSec;
  f.elements.putBack.value = cfg.access.returnSec ?? cfg.access.pickSec;
  f.elements.stature.value = cfg.operator.statureCm;
  f.elements.vertical.value = cfg.access.verticalSecPerCm;
  f.elements.stepCm.value = cfg.stair.stepCm;
  f.elements.stairSec.value = cfg.stair.penaltySec;
  f.elements.assistSec.value = cfg.fitAll.assistSec;
  if (!f.elements.height.value) f.elements.height.value = 2000;
}

function compute() {
  const p = readForm();
  const nums = [p.walk, p.pick, p.putBack, p.height, p.stature, p.vertical, p.stepCm, p.stairSec, p.assistSec, p.moveSec];
  if (!(p.walk > 0) || !(p.height > 0) || !(p.stature > 0) || nums.some((v) => !(v >= 0)) ||
      p.levels.some((l) => !Number.isInteger(l.first) || !(l.levels >= 1) || !(l.bottomMm >= 0))) { message('Enter valid parameters.'); return; }
  localStorage.setItem(LEVELS_KEY, JSON.stringify(p.levels));
  const cfg = mergeConfig(DEFAULTS, p.project.settings ?? {});
  cfg.access = { ...cfg.access, walkSpeedMps: p.walk, pickSec: p.pick, returnSec: p.putBack, verticalSecPerCm: p.vertical, carriageMoveSec: p.moveSec };
  cfg.operator = { ...cfg.operator, statureCm: p.stature };
  cfg.stair = { ...cfg.stair, stepCm: p.stepCm, penaltySec: p.stairSec };
  cfg.fitAll = { ...cfg.fitAll, assistSec: p.assistSec };
  cfg.currentRoom = { cabinetHeightMm: p.height, heightRules: p.heightRules, levels: p.levels, fitLevels: p.fitLevels };
  try {
    if (p.plan === 'layout') {
      if (!p.project.layout) throw new Error(`Project “${p.project.name}” has no room layout.`);
      state.route = routeLayout(p.project.layout, cfg);
    } else {
      if (!state.map) throw new Error(state.mapError ?? 'No room map in this browser yet.');
      state.route = routeCabinets(state.map, { topPartition: p.partition, deskMode: p.deskMode });
    }
    const standard = p.project.settings?.planning?.standardSet ? standardSet(state.items, state.caseData) : null;
    if (standard) cfg.statusExclude = [];
    state.standard = standard;
    state.kpi = currentRoomKpis({ map: state.map, items: standard ? standard.items : state.items, caseData: state.caseData, cfg, scope: standard ? STANDARD_SCOPE : p.project.scope, route: state.route });
    state.cfg = cfg;
    state.scope = standard ? STANDARD_SCOPE : p.project.scope;
    message('');
  } catch (err) {
    message(err.message);
    $('#results').innerHTML = '';
    return;
  }
  render();
}

function kpiCards(k) {
  const t = k.time, s = k.space;
  return `<div class="kpis">
    <div class="kpi" title="Barcodes whose recorded cabinet is on the room map${state.standard ? ', out of the standard comparison set' : ', out of the active barcodes in the scope'}"><b>${int(k.totals.located)}</b><span>${state.standard ? `of the standard set of ${int(k.totals.active)} matched hardware located in the room` : 'active barcodes located in the room'}${k.totals.active > k.totals.located ? ` · ${int(k.totals.active - k.totals.located)} in cabinets not on the room map` : ''}</span></div>
    <div class="kpi key" title="Main decision KPI. Retrieval-weighted mean time of a desk → cabinet → desk retrieval, including the picking time and, with the shelf-height rules, the vertical, step and lift-assist time"><b>${fx(t.retrievalSec)} s</b><span>retrieval time · return ${fx(t.returnSec)} s${k.height.enabled ? ` · ${fx(t.heightSecPerRetrieval)} s of it for shelf height` : ''}</span></div>
    <div class="kpi" title="Modeled operator time per year for all retrievals and their returns"><b>${int(t.totalHoursPerYear)} h</b><span>retrieval + return / yr (${int(t.retrievalHoursPerYear)} + ${int(t.returnHoursPerYear)})</span></div>
    ${state.route?.layout && t.carriageMovesPerYear ? `<div class="kpi" title="Mobile carriages moved to open the aisle of the target cabinet from the parked aisle, on each retrieval and each return (${fx(k.params.carriageMoveSec, 0)} s each)"><b>${fx(t.carriageMovesPerRetrieval, 2)}</b><span>carriage moves per retrieval · ${int(t.carriageMovesPerYear)} / yr incl. returns</span></div>` : ''}
    <div class="kpi" title="Retrieval-weighted walking distance per retrieval, there and back"><b>${fx(t.metresPerRetrieval)} m</b><span>walked per retrieval · ${int(t.walkKmPerYear)} km / yr incl. returns</span></div>
    <div class="kpi"><b>${int(t.retrievalsPerYear)}</b><span>retrievals / yr (retrieval score)</span></div>
    ${k.height.enabled ? `<div class="kpi" title="Share of retrievals from shelves above reach that are handled from the step, and from shelves that fail the lifting rules (lift assist), for a ${fx(k.height.statureCm, 0)} cm operator"><b>${pct(k.height.stairShare)} · ${pct(k.height.assistShare)}</b><span>retrievals needing the step · a lift assist (${int(k.height.stairItems)} · ${int(k.height.assistItems)} barcodes)</span></div>` : ''}
    <div class="kpi" title="Cabinets holding at least one active barcode, out of the Hardware Map cabinets on the room map"><b>${int(s.cabinetsUsed)} / ${int(s.cabinetsMapped)}</b><span>cabinets in use</span></div>
    <div class="kpi key" title="Main decision KPI. Combined case volume of matched hardware (shared boxes once) divided by the volume of the cabinets in use: width × depth × height of each cabinet from the supplied cabinet dimensions (drawing footprint × the fallback height for any other cabinet). Only matched hardware has a box size."><b>${pct(s.boxesVsUsed)}</b><span>boxes vs used cabinet space · ${fx(s.boxMm3 / 1e9, 1)} / ${fx(s.usedVolumeMm3 / 1e9, 1)} m³${state.standard ? '' : ` (${int(s.matchedItems)} barcodes with a matched box)`}</span></div>
    <div class="kpi"><b>${fx(k.family.meanCabinetsPerFamily, 2)}</b><span>cabinets per family · ${pct(k.family.oneCabinet, 0)} of families in one cabinet</span></div>
  </div>`;
}

function layoutPlanSvg() {
  const k = state.kpi, L = state.route.layout, W = L.room.widthMm, H = L.room.depthMm;
  const maxH = Math.max(1e-9, ...k.cabinets.map((c) => c.retrievalSec + c.returnSec));
  const walls = (L.walls ?? []).map((w) => `<rect x="${w.xMm}" y="${w.yMm}" width="${w.widthMm}" height="${w.depthMm}" fill="#cbd5e1" stroke="#0f172a" stroke-width="20"></rect>`).join('');
  const others = (L.placed ?? []).filter((p) => p.category !== 'cabinet').map((p) => `<rect x="${p.xMm}" y="${p.yMm}" width="${p.sizeXMm}" height="${p.sizeYMm}" fill="#94a3b8" fill-opacity=".5" stroke="#475569" stroke-width="15"><title>${esc(p.name || p.notes || 'Obstacle')}</title></rect>`).join('');
  const labels = (L.labels ?? []).map((l) => `<text x="${l.xMm}" y="${l.yMm}" font-size="${l.sizeMm ?? 300}" text-anchor="middle" fill="#64748b">${esc(l.text)}</text>`).join('');
  const parts = k.cabinets.filter((c) => c.part).map((c) => {
    const p = c.part, hrs = (c.retrievalSec + c.returnSec) / 3600;
    const tip = `${c.name}: ${int(c.items)} barcodes · ${fx(c.retrievals, 0)} retrievals/yr · ${fx(hrs, 1)} h/yr · ${fx(c.oneWayM)} m one way${c.mobile ? ` · ${int(c.moves)} carriage moves` : ''} · ${fx(c.meanRetrievalSec)} s per retrieval`;
    const fs = Math.max(120, Math.min(260, Math.min(p.width, p.height) * 0.4));
    return `<g data-cab="${esc(c.name)}" style="cursor:pointer"><title>${esc(tip)}</title>
      <rect x="${p.x}" y="${p.y}" width="${p.width}" height="${p.height}" fill="${heat((c.retrievalSec + c.returnSec) / maxH)}" fill-opacity=".85"
        stroke="${state.selected === c.name ? '#0284c7' : '#0f172a'}" stroke-width="${state.selected === c.name ? 70 : 15}"></rect>
      <text x="${p.x + p.width / 2}" y="${p.y + p.height / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="central"
        ${p.height > p.width ? `transform="rotate(-90 ${p.x + p.width / 2} ${p.y + p.height / 2})"` : ''}>${esc(c.name)}</text></g>`;
  }).join('');
  const sel = k.cabinets.find((c) => c.name === state.selected);
  const pts = sel?.path ?? [];
  const routeLine = pts.length ? `<polyline class="route" points="${pts.map((q) => `${q.x.toFixed(0)},${q.y.toFixed(0)}`).join(' ')}" style="stroke-width:60"></polyline>` : '';
  const ex = L.exit;
  const start = `<circle cx="${ex.xMm}" cy="${ex.yMm}" r="220" fill="#b91c1c"></circle><text x="${ex.xMm}" y="${ex.yMm - 320}" font-size="320" text-anchor="middle" fill="#b91c1c" font-weight="700">${esc(ex.label ?? 'Start')}</text>`;
  return `<div class="drawing-scroll"><svg id="kpiPlan" viewBox="-200 -200 ${W + 400} ${H + 400}" role="img" aria-label="Room layout coloured by retrieval and return hours per cabinet">
    <rect x="0" y="0" width="${W}" height="${H}" fill="#fff" stroke="#0f172a" stroke-width="30"></rect>${walls}${labels}${others}${parts}${routeLine}${start}</svg></div>`;
}

function planSvg() {
  if (state.route.layout) return layoutPlanSvg();
  const k = state.kpi, route = state.route;
  const byOutline = new Map();
  for (const c of k.cabinets) {
    if (!byOutline.has(c.outlineId)) byOutline.set(c.outlineId, []);
    byOutline.get(c.outlineId).push(c);
  }
  const maxH = Math.max(1e-9, ...k.cabinets.map((c) => c.retrievalSec + c.returnSec));
  const parts = k.cabinets.map((c) => {
    const p = c.part, hrs = (c.retrievalSec + c.returnSec) / 3600;
    const tip = `${c.name}: ${int(c.items)} barcodes · ${fx(c.retrievals, 0)} retrievals/yr · ${fx(hrs, 1)} h/yr · ${fx(c.oneWayM)} m one way · ${fx(c.roundTripSec)} s per retrieval`;
    const fs = Math.max(9, Math.min(15, Math.min(p.width, p.height) * 0.42));
    return `<g data-cab="${esc(c.name)}" style="cursor:pointer"><title>${esc(tip)}</title>
      <rect x="${p.x}" y="${p.y}" width="${p.width}" height="${p.height}" fill="${heat((c.retrievalSec + c.returnSec) / maxH)}" fill-opacity=".85"
        stroke="${state.selected === c.name ? '#0284c7' : '#0f172a'}" stroke-width="${state.selected === c.name ? 5 : 1.2}"></rect>
      <text x="${p.x + p.width / 2}" y="${p.y + p.height / 2}" font-size="${fs}" text-anchor="middle" dominant-baseline="central"
        ${p.height > p.width ? `transform="rotate(-90 ${p.x + p.width / 2} ${p.y + p.height / 2})"` : ''}>${esc(c.name)}</text></g>`;
  }).join('');
  const others = state.map.cabinets.filter((c) => c.kind !== 'ws').map((c) => `<rect x="${c.x}" y="${c.y}" width="${c.width}" height="${c.height}"
    fill="${isDesk(c) ? '#38bdf8' : '#94a3b8'}" fill-opacity="${isDesk(c) ? 0.6 : 0.25}" stroke="${isDesk(c) ? '#0369a1' : '#64748b'}" stroke-width="1"><title>${esc(isDesk(c) ? 'Work desk' : (c.name || c.notes || 'Obstacle'))}</title></rect>`).join('');
  let routeLine = '';
  const sel = k.cabinets.find((c) => c.name === state.selected);
  if (sel?.cell != null) {
    const pts = pathTo(route.grid, route.fields[sel.desk], sel.cell);
    routeLine = `<polyline class="route" points="${pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ')}"></polyline>
      <circle cx="${pts[0].x}" cy="${pts[0].y}" r="7" class="route-end"></circle><circle cx="${pts.at(-1).x}" cy="${pts.at(-1).y}" r="7" class="route-end"></circle>`;
  }
  const walls = $('#params').elements.partition.checked ? '<rect x="57" y="223" width="1108" height="8" fill="#0f172a"></rect><rect x="1266" y="223" width="118" height="8" fill="#0f172a"></rect>' : '';
  return `<div class="drawing-scroll"><svg id="kpiPlan" viewBox="0 0 ${DRAWING_WIDTH} ${DRAWING_HEIGHT}" role="img" aria-label="Room plan coloured by retrieval and return hours per cabinet">
    <image href="current-room-plan.png" width="${DRAWING_WIDTH}" height="${DRAWING_HEIGHT}" opacity=".55"></image>${walls}${others}${parts}${routeLine}</svg></div>`;
}

function selectedCard() {
  const c = state.kpi.cabinets.find((x) => x.name === state.selected);
  if (!c) return '<p class="muted">Select a cabinet</p>';
  const hrs = (c.retrievalSec + c.returnSec) / 3600;
  const desk = state.route.desks[c.desk];
  return `<div class="kpis">
    <div class="kpi"><b>${esc(c.name)}</b><span>${state.route.layout ? (c.mobile ? `mobile cabinet · ${int(c.moves)} carriage moves to open its aisle` : 'fixed cabinet') + ' · from the start point' : `${c.double ? 'half of a double cabinet' : 'single cabinet'} · ${desk ? `from the ${state.route.desks.length > 1 ? (c.desk === 0 ? 'left' : 'right') : ''} work desk` : ''}`}</span></div>
    <div class="kpi"><b>${fx(c.oneWayM)} m</b><span>one way · ${fx(2 * c.oneWayM)} m there and back</span></div>
    <div class="kpi"><b>${fx(c.meanRetrievalSec)} s</b><span>per retrieval (walk ${fx(2 * c.oneWayM / state.kpi.params.walk)} s${c.moves ? ` + carriages ${fx(c.moves * state.kpi.params.carriageMoveSec, 0)} s` : ''} + pick ${fx(state.kpi.params.pick, 0)} s${state.kpi.height.enabled ? ` + shelf height ${fx(c.meanRetrievalSec - c.roundTripSec)} s` : ''})</span></div>
    ${state.kpi.height.enabled ? `<div class="kpi"><b>${pct(c.stairShare, 0)} · ${pct(c.assistShare, 0)}</b><span>retrievals needing the step · a lift assist</span></div>` : ''}
    <div class="kpi"><b>${int(c.items)}</b><span>active barcodes · ${fx(c.retrievals, 0)} retrievals / yr</span></div>
    <div class="kpi"><b>${fx(hrs, 1)} h</b><span>retrieval + return / yr · ${pct(hrs / state.kpi.time.totalHoursPerYear)} of the room</span></div>
  </div>`;
}

function barChart(rows) {
  const max = Math.max(1e-9, ...rows.map((r) => r.v));
  const rowH = 18, labelW = 70, w = 520;
  return `<svg viewBox="0 0 ${labelW + w + 70} ${rows.length * rowH + 6}" width="100%" style="max-width:680px" role="img" aria-label="Hours per year by cabinet">
    ${rows.map((r, i) => `<g><title>${esc(`${r.label}: ${fx(r.v, 1)} h/yr`)}</title><text x="${labelW - 6}" y="${i * rowH + 13}" font-size="11" text-anchor="end">${esc(r.label)}</text>
      <rect x="${labelW}" y="${i * rowH + 3}" width="${Math.max(1, (r.v / max) * w)}" height="${rowH - 6}" fill="#c2410c" rx="2"></rect>
      <text x="${labelW + (r.v / max) * w + 4}" y="${i * rowH + 13}" font-size="10" fill="#334155">${fx(r.v, 1)} h</text></g>`).join('')}</svg>`;
}

function render() {
  const k = state.kpi, t = k.time;
  const rows = k.cabinets.slice().sort((a, b) => (b.retrievalSec + b.returnSec) - (a.retrievalSec + a.returnSec));
  const notMapped = k.totals.notMapped;
  $('#status').textContent = state.standard
    ? `Standard comparison set: ${int(k.totals.active)} hardware with a matched, measured case from ${state.scope}, all statuses (Maxim HWCDB + ADI) · snapshot ${state.generatedAt}`
    : `${int(k.totals.inScope)} hardware records in scope ${state.scope} (Maxim HWCDB + ADI) · ${int(k.totals.active)} active after the status filter · snapshot ${state.generatedAt}`;
  const who = state.standard ? 'barcodes of the standard set' : 'active barcodes';
  $('#results').innerHTML = `
    <section class="card"><h2>Key indicators</h2>${kpiCards(k)}
      ${notMapped.length ? `<p class="warn">${int(notMapped.reduce((n, [, c]) => n + c, 0))} ${who} are in cabinets that are not on the room map: ${notMapped.slice(0, 12).map(([n, c]) => `${esc(n)} (${int(c)})`).join(', ')}${notMapped.length > 12 ? ' …' : ''}.</p>` : `<p class="ok">Every one of the ${who} is in a cabinet on the room map.</p>`}
      ${k.totals.unreachable ? `<p class="warn">${int(k.totals.unreachable)} barcodes are in cabinets with no walking route from a desk; they are left out of the times.</p>` : ''}
      ${k.height.fitted?.over ? `<p class="warn">In ${int(k.height.fitted.over)} of ${int(k.height.fitted.cabinets)} cabinets the levels built from the floor (tallest measured box + ${int(k.height.fitted.allowanceMm)} mm per level, the level spacing for levels with unknown sizes) reach above the cabinet top: ${k.height.fitted.overCabinets.sort((a, b) => b.overMm - a.overMm).slice(0, 12).map((c) => `${esc(c.name)} +${int(c.overMm)} mm`).join(', ')}${k.height.fitted.over > 12 ? ' …' : ''}. Check the recorded levels and box heights there (a box may lie on its side, or a level may be recorded wrongly).</p>` : ''}
    </section>
    <section class="card"><h2>Room plan: retrieval + return hours per cabinet</h2>
      <div class="legend"><span>Hours / yr:</span>${[0, 0.25, 0.5, 0.75, 1].map((x) => `<span><i style="background:${heat(x)}"></i>${x === 0 ? 'low' : x === 1 ? 'high' : ''}</span>`).join('')}<span><i style="background:#38bdf8"></i>Work desk</span><span><i style="background:#0f172a"></i>Wall</span><span><i style="background:#0284c7"></i>Walking route</span></div>
      <div id="selected">${selectedCard()}</div>
      ${planSvg()}
    </section>
    <section class="card"><h2>Busiest cabinets (retrieval + return hours / yr)</h2>${barChart(rows.slice(0, 20).map((c) => ({ label: c.name, v: (c.retrievalSec + c.returnSec) / 3600 })))}</section>
    <section class="card"><h2>Cabinet space</h2>${spaceTable(k.space)}</section>
    <section class="card"><h2>All cabinets</h2>
      <div class="hardware-list-scroll"><table><thead><tr><th>Cabinet</th><th class="num">One way (m)</th><th class="num">Retrieval (s)</th><th class="num">Active barcodes</th><th class="num">Retrievals / yr</th>
        <th class="num">Retrieval + return h / yr</th><th class="num">Share of time</th><th class="num">Step</th><th class="num">Lift assist</th><th class="num">Matched boxes</th><th class="num">Boxes vs cabinet space</th></tr></thead><tbody>
        ${rows.map((c) => `<tr><td><button class="hardware-item-link" data-cab="${esc(c.name)}">${esc(c.name)}</button></td><td class="num">${fx(c.oneWayM)}</td><td class="num">${fx(c.meanRetrievalSec)}</td><td class="num">${int(c.items)}</td>
          <td class="num">${fx(c.retrievals, 0)}</td><td class="num">${fx((c.retrievalSec + c.returnSec) / 3600, 1)}</td><td class="num">${pct(t.totalHoursPerYear ? (c.retrievalSec + c.returnSec) / 3600 / t.totalHoursPerYear : 0)}</td>
          <td class="num">${pct(c.stairShare, 0)}</td><td class="num">${pct(c.assistShare, 0)}</td>
          <td class="num">${int(c.packages)}</td><td class="num">${pct(c.volumeMm3 ? c.boxMm3 / c.volumeMm3 : null, 0)}</td></tr>`).join('')}
      </tbody></table></div></section>
    ${k.height.enabled ? `<section class="card"><h2>Shelf height: floor, step or lift assist</h2>${levelTable(k.height)}</section>` : ''}
    <section class="card"><h2>Compare with the planner projects</h2>
      <button class="primary" id="compareBtn">${state.compare ? 'Recalculate comparison' : 'Compare with planner projects'}</button>
      <div id="compare">${compareTable()}</div></section>`;
}

function levelTable(h) {
  return `<div class="hardware-list-scroll"><table><thead><tr><th>Cabinets</th><th class="num">Level</th><th class="num">Shelf (cm)</th><th class="num">Hand height (cm)</th>
      <th class="num">Floor</th><th class="num">Step</th><th class="num">Lift assist</th><th class="num">Retrievals / yr</th></tr></thead><tbody>
      ${h.levels.map((l) => `<tr><td>${esc(l.names)}</td><td class="num">${l.level}</td><td class="num">${l.minSurfaceMm === l.maxSurfaceMm ? fx(l.surfaceMm / 10, 0) : `${fx(l.minSurfaceMm / 10, 0)}–${fx(l.maxSurfaceMm / 10, 0)}`}</td>
        <td class="num">${l.minV === l.maxV ? fx(l.minV, 0) : `${fx(l.minV, 0)}–${fx(l.maxV, 0)}`}</td>
        ${l.items.map((n) => `<td class="num">${n ? int(n) : ''}</td>`).join('')}<td class="num">${fx(l.retrievals.reduce((a, b) => a + b, 0), 0)}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function spaceTable(s) {
  const m3 = (v) => fx(v / 1e9, 2);
  const rows = s.groups.map((g) => `<tr><td>${esc(g.names)}</td><td class="num">${int(g.count)}</td>
    <td class="num">${g.dims ? g.dims.map(int).join(' × ') : '—'}</td><td class="num">${g.dims ? m3(g.dims[0] * g.dims[1] * g.dims[2]) : '—'}</td>
    <td class="num">${m3(g.volumeMm3)}</td><td class="num">${m3(g.boxMm3)}</td><td class="num">${pct(g.volumeMm3 ? g.boxMm3 / g.volumeMm3 : null, 0)}</td></tr>`).join('');
  return `<div class="hardware-list-scroll"><table><thead><tr><th>Cabinets</th><th class="num">Count</th><th class="num">W × D × H (mm)</th><th class="num">Each (m³)</th>
      <th class="num">Total (m³)</th><th class="num">Matched boxes (m³)</th><th class="num">Boxes vs space</th></tr></thead><tbody>${rows}
      <tr style="font-weight:600"><td>All cabinets on the map</td><td class="num">${int(s.cabinetsMapped)}</td><td></td><td></td><td class="num">${m3(s.volumeMm3)}</td>
        <td class="num">${m3(s.boxMm3)}</td><td class="num">${pct(s.volumeMm3 ? s.boxMm3 / s.volumeMm3 : null, 0)}</td></tr></tbody></table></div>`;
}

function compareTable() {
  const k = state.kpi;
  const rows = [{ name: 'Current room (this page)', algo: 'as stored today', located: k.totals.located, retrievalSec: k.time.retrievalSec, returnSec: k.time.returnSec, hours: k.time.totalHoursPerYear, current: true },
    ...(state.compare ?? [])];
  return `<div class="hardware-list-scroll"><table><thead><tr><th>Plan</th><th>Algorithm</th><th class="num">Barcodes placed</th><th class="num">Retrieval s</th><th class="num">Return s</th><th class="num">Retrieval + return h / yr</th></tr></thead><tbody>
    ${rows.map((r) => r.error ? `<tr><td>${esc(r.name)}</td><td colspan="5" class="muted">Could not be planned: ${esc(r.error)}</td></tr>`
      : `<tr${r.current ? ' style="font-weight:600"' : ''}><td>${r.id ? `<a class="link" href="project.html?id=${encodeURIComponent(r.id)}">${esc(r.name)}</a>` : esc(r.name)}${r.standardSet ? ' <span class="muted">(standard set)</span>' : ''}</td><td>${esc(r.algo)}</td><td class="num">${int(r.located)}</td>
        <td class="num">${fx(r.retrievalSec)}</td><td class="num">${fx(r.returnSec)}</td><td class="num">${int(r.hours)}</td></tr>`).join('')}
  </tbody></table></div>`;
}

async function compareProjects() {
  busy('Recalculating the planner projects…');
  await yieldToBrowser();
  const rows = [];
  try {
    for (const meta of state.projects) {
      busy(`Recalculating “${meta.name}”…`);
      await yieldToBrowser();
      try {
        const P = runPlan(state.items, meta, state.caseData);
        const excluded = new Set(P.cfg.statusExclude.map((s) => s.toUpperCase()));
        const eligible = P.measured ? P.measured.eligible : (it) => !excluded.has(it.status.toUpperCase());
        for (const algo of Object.keys(P.results)) {
          const h = handlingIndicators(P, algo), cov = assignmentCoverage(P.items, P.results[algo].loc, eligible);
          rows.push({ id: meta.id, name: meta.name, algo: { asis: '0 · As stored now', frequency: '1 · Frequency', family: '2 · Family', fitall: '3 · Fit-all', space: '3 · Space-saving' }[algo] ?? algo,
            standardSet: !!P.standardSet, located: cov.assigned, retrievalSec: h.retrievalSec, returnSec: h.returnSec, hours: h.totalHoursPerYear });
        }
      } catch (err) { rows.push({ name: meta.name, error: err.message }); }
    }
    state.compare = rows;
  } finally { busy(null); }
  $('#compare').innerHTML = compareTable();
  $('#compareBtn').textContent = 'Recalculate comparison';
}

function exportCsv() {
  if (!state.kpi) return;
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['cabinet', 'one_way_m', 'retrieval_s', 'return_s', 'active_barcodes', 'retrievals_per_year', 'retrieval_return_hours_per_year', 'step_share', 'lift_assist_share', 'matched_boxes', 'box_volume_m3', 'cabinet_volume_m3'];
  const lines = [head.join(','), ...state.kpi.cabinets.map((c) => [c.name, fx(c.oneWayM, 2), fx(c.meanRetrievalSec, 1), fx(c.retrievals ? c.returnSec / c.retrievals : c.meanRetrievalSec == null ? null : c.meanRetrievalSec - state.kpi.params.pick + state.kpi.params.putBack, 1),
    c.items, fx(c.retrievals, 2), fx((c.retrievalSec + c.returnSec) / 3600, 2), fx(c.stairShare, 3), fx(c.assistShare, 3), c.packages, fx(c.boxMm3 / 1e9, 4), fx(c.volumeMm3 / 1e9, 4)].map(q).join(','))];
  const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'current-room-kpi.csv' });
  a.click();
  URL.revokeObjectURL(a.href);
}

document.addEventListener('click', (event) => {
  const cab = event.target.closest('[data-cab]');
  if (cab) {
    state.selected = state.selected === cab.dataset.cab ? null : cab.dataset.cab;
    const scroll = document.querySelector('#results .drawing-scroll')?.scrollTop;
    render();
    const s = document.querySelector('#results .drawing-scroll');
    if (s && scroll != null) s.scrollTop = scroll;
    if (event.target.closest('table')) document.querySelector('#selected')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  if (event.target.closest('#compareBtn')) compareProjects();
});
$('#exportCsv').addEventListener('click', exportCsv);
$('#params').addEventListener('change', (event) => {
  if (event.target.name === 'project') fillFromProject(readForm().project);
  if (event.target.name?.startsWith('lv-')) renderLevels(readLevels());
  state.compare = null;
  compute();
});
$('#resetLevels').addEventListener('click', () => {
  renderLevels(CURRENT_LEVELS);
  state.compare = null;
  compute();
});
renderLevels(savedLevels());

(async () => {
  try {
    const raw = localStorage.getItem(MAP_STORAGE_KEY);
    if (!raw) throw new Error('No room map in this browser yet. Identify the cabinets on the Current room mapping page first, or choose the floor plan “Room layout of the selected project”.');
    state.map = validateCurrentRoomMap(JSON.parse(raw));
  } catch (err) {
    state.mapError = err.message;
  }
  busy('Loading hardware, retrieval history and case data…');
  try {
    const [ds, caseData, list] = await Promise.all([api('/api/dataset'), api('/api/case-data').catch(() => null), api('/api/projects')]);
    state.items = decodeDataset(ds);
    state.caseData = caseData;
    state.generatedAt = ds.generatedAt ? new Date(ds.generatedAt).toLocaleString() : 'unknown';
    state.projects = await Promise.all(list.map((p) => api(`/api/projects/${encodeURIComponent(p.id)}`)));
    const want = new URLSearchParams(location.search).get('project');
    const preferred = state.projects.find((p) => p.id === want) ?? state.projects.find((p) => p.settings?.planning?.matchedPack && !p.settings?.planning?.cylinderStack) ?? state.projects[0];
    $('#params').elements.project.innerHTML = state.projects.map((p) => `<option value="${esc(p.id)}"${p === preferred ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    fillFromProject(preferred);
  } catch (err) {
    $('#results').innerHTML = `<div class="card warn">Could not load the data: ${esc(err.message)}</div>`;
    return;
  } finally { busy(null); }
  compute();
})();
