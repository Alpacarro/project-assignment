// Geometry taken from the room drawing (all dimensions in mm, x = west→east, y = north→south).
export const PLAN = {
  widthMm: 9500,
  depthMm: 10336,
  wallGapW: 60,
  fixedDepth: 550,
  rowDepth: 805, // a 1610 mm mobile carriage carries two back-to-back rows
  closedGap: 203.75, // (9500 − 60 − 2·550 − 4·1610 − 1020 − 65) / 4
  openGap: 1020,
  cabW: 1100,
  endPanel: 35,
  aisleY0: 4518, // north block ends / centre aisle starts
  aisleY1: 5818, // centre aisle ends / south block starts
  door: { x: 9500, y: 5168, width: 1200 },
  gaps: 5,
};

/** Row index 0..9 west→east. `gap` is the moving-aisle position the row's doors face. */
export const ROWS = [
  { r: 0, name: 'West fixed row', kind: 'fixed', carriage: null, face: 'E', gap: 0 },
  { r: 1, name: 'Carriage 1 · west side', kind: 'mobile', carriage: 1, face: 'W', gap: 0 },
  { r: 2, name: 'Carriage 1 · east side', kind: 'mobile', carriage: 1, face: 'E', gap: 1 },
  { r: 3, name: 'Carriage 2 · west side', kind: 'mobile', carriage: 2, face: 'W', gap: 1 },
  { r: 4, name: 'Carriage 2 · east side', kind: 'mobile', carriage: 2, face: 'E', gap: 2 },
  { r: 5, name: 'Carriage 3 · west side', kind: 'mobile', carriage: 3, face: 'W', gap: 2 },
  { r: 6, name: 'Carriage 3 · east side', kind: 'mobile', carriage: 3, face: 'E', gap: 3 },
  { r: 7, name: 'Carriage 4 · west side', kind: 'mobile', carriage: 4, face: 'W', gap: 3 },
  { r: 8, name: 'Carriage 4 · east side', kind: 'mobile', carriage: 4, face: 'E', gap: 4 },
  { r: 9, name: 'East fixed row', kind: 'fixed', carriage: null, face: 'W', gap: 4 },
];

/** Row x-extents when the single moving aisle is opened at gap `openGap` (0..4). */
export function layoutX(openGap) {
  const rows = [];
  const gaps = [];
  const g = (i) => (i === openGap ? PLAN.openGap : PLAN.closedGap);
  let x = PLAN.wallGapW;
  rows[0] = [x, x + PLAN.fixedDepth];
  x += PLAN.fixedDepth;
  for (let c = 1; c <= 4; c++) {
    gaps[c - 1] = [x, x + g(c - 1)];
    x += g(c - 1);
    rows[2 * c - 1] = [x, x + PLAN.rowDepth];
    x += PLAN.rowDepth;
    rows[2 * c] = [x, x + PLAN.rowDepth];
    x += PLAN.rowDepth;
  }
  gaps[4] = [x, x + g(4)];
  x += g(4);
  rows[9] = [x, x + PLAN.fixedDepth];
  x += PLAN.fixedDepth;
  return { rows, gaps, endX: x };
}

/** Cabinet y-extent. pos 1 is next to the centre aisle, pos 4 against the outer wall. */
export function cabinetY(block, pos) {
  if (block === 'N') {
    const y0 = PLAN.aisleY0 - PLAN.endPanel - PLAN.cabW * pos;
    return [y0, y0 + PLAN.cabW];
  }
  const y0 = PLAN.aisleY1 + PLAN.endPanel + PLAN.cabW * (pos - 1);
  return [y0, y0 + PLAN.cabW];
}

/**
 * 80 cabinets, WS1–WS40 north block and WS41–WS80 south block. Inside a block they are numbered
 * row by row from the west wall, and inside a row from the centre aisle outwards.
 */
export function buildRoom(cfg) {
  const a = cfg.access;
  const cabinets = [];
  for (const block of ['N', 'S']) {
    for (const row of ROWS) {
      const open = layoutX(row.gap);
      const gx = (open.gaps[row.gap][0] + open.gaps[row.gap][1]) / 2;
      for (let pos = 1; pos <= 4; pos++) {
        const idx = (block === 'N' ? 0 : 40) + row.r * 4 + (pos - 1);
        const [y0, y1] = cabinetY(block, pos);
        const cy = (y0 + y1) / 2;
        const walkM = (Math.abs(PLAN.door.x - gx) + Math.abs(PLAN.door.y - cy)) / 1000;
        const moves = Math.abs(a.parkedGap - row.gap);
        const accessSec = (2 * walkM) / a.walkSpeedMps + moves * a.carriageMoveSec;
        cabinets.push({
          idx,
          id: `WS${idx + 1}`,
          block,
          blockName: block === 'N' ? 'North block' : 'South block',
          row: row.r,
          rowName: row.name,
          kind: row.kind,
          face: row.face,
          gap: row.gap,
          pos,
          faceId: `${block}${row.r}`,
          y0,
          y1,
          walkM,
          moves,
          accessSec,
        });
      }
    }
  }
  cabinets.sort((p, q) => p.idx - q.idx);
  const byCost = [...cabinets].sort((p, q) => p.accessSec - q.accessSec || p.idx - q.idx);
  byCost.forEach((c, i) => (c.accessRank = i + 1));
  return { cabinets, plan: PLAN, rows: ROWS };
}
