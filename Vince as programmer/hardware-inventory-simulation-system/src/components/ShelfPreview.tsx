import type { ShelfTemplate } from "@/models/Shelf";

interface ShelfPreviewProps {
  shelf: Pick<ShelfTemplate, "shelfCount"> &
    Partial<Pick<ShelfTemplate, "widthCm" | "heightCm" | "depthCm" | "wallThicknessCm" | "shelfThicknessCm">>;
  /** Rendered box size in px; the unit is fitted inside while keeping proportions. */
  boxPx?: number;
}

/** Depth foreshortening for the 3/4 angled top-down view used on the canvas. */
const DEPTH_X = 0.5;
const DEPTH_Y = 0.35;

const FRAME = "#8b6f47";
const FRAME_TOP = "#a8875a";
const FRAME_SIDE = "#6d5636";
const CAVITY = "#3b3128";
const BOARD = "#b8956a";
const OUTLINE = "#2b2b2b";

/**
 * Draws a shelving unit in the same 3/4 angled top-down projection as the
 * workspace canvas, viewed horizontally so the open front reads straight on.
 */
export function ShelfPreview({ shelf, boxPx = 104 }: ShelfPreviewProps) {
  const w = Math.max(1, shelf.widthCm ?? 90);
  const h = Math.max(1, shelf.heightCm ?? 180);
  const d = Math.max(1, shelf.depthCm ?? 45);
  const wall = Math.max(0.5, Math.min(shelf.wallThicknessCm ?? 3, w / 4));
  const board = Math.max(0.5, Math.min(shelf.shelfThicknessCm ?? 2, h / 8));
  const levels = Math.max(1, Math.round(shelf.shelfCount || 1));

  const dx = d * DEPTH_X;
  const dy = d * DEPTH_Y;
  const totalW = w + dx;
  const totalH = h + dy;

  // Interior cavity of the frame, on the front face.
  const innerX = wall;
  const innerY = dy + wall;
  const innerW = Math.max(0.5, w - wall * 2);
  const innerH = Math.max(0.5, h - wall * 2);

  // Evenly distribute the shelf boards inside the cavity.
  const gap = (innerH - board * (levels - 1)) / levels;
  const boards = Array.from({ length: Math.max(0, levels - 1) }, (_value, index) => innerY + (index + 1) * (gap + board) - board);

  return (
    <svg
      width={boxPx}
      height={boxPx}
      viewBox={`-1 -1 ${totalW + 2} ${totalH + 2}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ imageRendering: "pixelated" }}
    >
      {/* top face */}
      <polygon points={`0,${dy} ${dx},0 ${dx + w},0 ${w},${dy}`} fill={FRAME_TOP} stroke={OUTLINE} strokeWidth={0.6} />
      {/* right side face */}
      <polygon
        points={`${w},${dy} ${dx + w},0 ${dx + w},${h} ${w},${h + dy}`}
        fill={FRAME_SIDE}
        stroke={OUTLINE}
        strokeWidth={0.6}
      />

      {/* front frame */}
      <rect x={0} y={dy} width={w} height={h} fill={FRAME} stroke={OUTLINE} strokeWidth={0.6} />
      {/* hollow interior */}
      <rect x={innerX} y={innerY} width={innerW} height={innerH} fill={CAVITY} />
      {/* interior back wall catches a little light */}
      <rect x={innerX} y={innerY} width={innerW} height={innerH} fill="#ffffff" fillOpacity={0.06} />

      {/* shelf boards, drawn with their depth edge */}
      {boards.map((y) => (
        <g key={y}>
          <rect x={innerX} y={y} width={innerW} height={board} fill={BOARD} stroke={OUTLINE} strokeWidth={0.35} />
        </g>
      ))}
    </svg>
  );
}
