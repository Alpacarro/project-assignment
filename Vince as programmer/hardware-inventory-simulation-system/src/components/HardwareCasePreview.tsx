import type { HardwareBoxColor, HardwareDimension, HardwareTrimColor } from "@/models/Hardware";
import { getHardwareBoxColor, getHardwareTrimColor } from "@/utils/hardwareColors";

interface HardwareCasePreviewProps {
  dimension: HardwareDimension;
  boxColor: HardwareBoxColor;
  trimColor: HardwareTrimColor;
  /** Rendered box size in px; the case is fitted inside while keeping proportions. */
  boxPx?: number;
}

/** Depth foreshortening for the 3/4 angled top-down view used on the canvas. */
const DEPTH_X = 0.5;
const DEPTH_Y = 0.35;

/**
 * Draws a hardware case in the same 3/4 angled top-down projection as the
 * workspace canvas, viewed horizontally so the front face reads straight on.
 */
export function HardwareCasePreview({ dimension, boxColor, trimColor, boxPx = 96 }: HardwareCasePreviewProps) {
  const w = Math.max(1, dimension.widthCm);
  const h = Math.max(1, dimension.heightCm);
  const d = Math.max(1, dimension.depthCm);

  const dx = d * DEPTH_X;
  const dy = d * DEPTH_Y;
  const totalW = w + dx;
  const totalH = h + dy;

  const face = getHardwareBoxColor(boxColor);
  const trim = getHardwareTrimColor(trimColor);
  const isTransparent = boxColor === "clear";

  // Corner points of the projected box.
  const A = { x: 0, y: dy };
  const B = { x: w, y: dy };
  const C = { x: w, y: h + dy };
  const D = { x: 0, y: h + dy };
  const E = { x: dx, y: 0 };
  const F = { x: dx + w, y: 0 };
  const G = { x: dx + w, y: h };

  const edgeWidth = Math.max(0.8, Math.min(totalW, totalH) * 0.05);
  const cornerSize = edgeWidth * 1.8;
  const corners = [A, B, C, D, E, F, G];

  return (
    <svg
      width={boxPx}
      height={boxPx}
      viewBox={`-1 -1 ${totalW + 2} ${totalH + 2}`}
      preserveAspectRatio="xMidYMid meet"
      style={{ imageRendering: "pixelated" }}
    >
      {/* top face */}
      <polygon points={`${A.x},${A.y} ${E.x},${E.y} ${F.x},${F.y} ${B.x},${B.y}`} fill={face} fillOpacity={isTransparent ? 0.5 : 1} />
      <polygon points={`${A.x},${A.y} ${E.x},${E.y} ${F.x},${F.y} ${B.x},${B.y}`} fill="#ffffff" fillOpacity={0.28} />

      {/* right side face */}
      <polygon points={`${B.x},${B.y} ${F.x},${F.y} ${G.x},${G.y} ${C.x},${C.y}`} fill={face} fillOpacity={isTransparent ? 0.5 : 1} />
      <polygon points={`${B.x},${B.y} ${F.x},${F.y} ${G.x},${G.y} ${C.x},${C.y}`} fill="#000000" fillOpacity={0.22} />

      {/* front face */}
      <rect x={A.x} y={A.y} width={w} height={h} fill={face} fillOpacity={isTransparent ? 0.45 : 1} />

      {/* trim: metal extrusion running along every visible edge */}
      <g stroke={trim} strokeWidth={edgeWidth} strokeLinecap="square" fill="none">
        <polygon points={`${A.x},${A.y} ${B.x},${B.y} ${C.x},${C.y} ${D.x},${D.y}`} />
        <polyline points={`${A.x},${A.y} ${E.x},${E.y} ${F.x},${F.y} ${B.x},${B.y}`} />
        <polyline points={`${F.x},${F.y} ${G.x},${G.y} ${C.x},${C.y}`} />
      </g>

      {/* reinforced corner caps */}
      {corners.map((point) => (
        <rect
          key={`${point.x}-${point.y}`}
          x={point.x - cornerSize / 2}
          y={point.y - cornerSize / 2}
          width={cornerSize}
          height={cornerSize}
          fill={trim}
          stroke="#2b2b2b"
          strokeWidth={edgeWidth * 0.25}
        />
      ))}
    </svg>
  );
}
