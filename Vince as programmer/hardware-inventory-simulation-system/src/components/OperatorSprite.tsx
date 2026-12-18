import { useEffect, useState } from "react";
import type { OperatorGender } from "@/models/Operator";

export const OPERATOR_HEIGHT_CM: Record<OperatorGender, number> = {
  male: 170,
  female: 160,
  other: 165
};

/**
 * Drop a sprite sheet at these paths to replace the built-in placeholder art.
 * Expected sheet layout: FRAME_COLUMNS walk frames per row, one row per facing
 * (row 0 = front/down). Each cell is FRAME_WIDTH x FRAME_HEIGHT source pixels.
 */
export const SPRITE_SHEETS: Record<OperatorGender, string> = {
  male: "/sprites/operator-male.png",
  female: "/sprites/operator-female.png",
  other: "/sprites/operator-other.png"
};

export const FRAME_WIDTH = 16;
export const FRAME_HEIGHT = 32;
export const FRAME_COLUMNS = 4;

export type OperatorDirection = "north" | "south" | "east" | "west";

interface OperatorSpriteProps {
  heightPx: number;
  gender: OperatorGender;
  carrying?: boolean;
  walking?: boolean;
  selected?: boolean;
  direction?: OperatorDirection;
}

const SKIN = "#f0c8a0";
const SKIN_SHADE = "#d9a87e";
const SUIT = "#f7f7f2";
const SUIT_SHADE = "#dededa";
const SUIT_DARK = "#c3c3bf";
const OUTLINE = "#3b3b38";
const BOOT = "#4a4a44";
const HAT = "#2f6f8f";
const HAT_SHADE = "#20536b";

const SHEET_ROW_BY_DIRECTION: Record<OperatorDirection, number> = {
  south: 0,
  west: 1,
  east: 2,
  north: 3
};

function useSpriteSheet(src: string) {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    let active = true;
    const image = new Image();
    image.onload = () => active && setAvailable(true);
    image.onerror = () => active && setAvailable(false);
    image.src = src;
    return () => {
      active = false;
    };
  }, [src]);

  return available;
}

/**
 * Stardew Valley style chibi sprite: oversized head (~45% of height), short body
 * and legs, wearing a white smog/hazmat coverall with the hood pushed back.
 */
export function OperatorSprite({ heightPx, gender, carrying, walking, selected, direction = "south" }: OperatorSpriteProps) {
  const height = Math.max(20, Math.round(heightPx));
  const sheetSrc = SPRITE_SHEETS[gender] ?? SPRITE_SHEETS.other;
  const hasSheet = useSpriteSheet(sheetSrc);

  if (hasSheet) {
    const scale = height / FRAME_HEIGHT;
    const row = SHEET_ROW_BY_DIRECTION[direction];
    return (
      <div
        className={walking ? "sdv-sheet-walk" : undefined}
        style={{
          width: Math.round(FRAME_WIDTH * scale),
          height,
          backgroundImage: `url(${sheetSrc})`,
          backgroundRepeat: "no-repeat",
          backgroundSize: `${FRAME_WIDTH * FRAME_COLUMNS * scale}px auto`,
          backgroundPosition: `0px -${row * FRAME_HEIGHT * scale}px`,
          imageRendering: "pixelated",
          filter: selected ? "drop-shadow(0 0 2px #1e88e5)" : undefined,
          ["--sdv-frame-step" as string]: `-${FRAME_WIDTH * scale}px`,
          ["--sdv-sheet-width" as string]: `-${FRAME_WIDTH * FRAME_COLUMNS * scale}px`
        }}
      />
    );
  }

  const width = Math.max(14, Math.round(height * 0.62));
  const hairColor = gender === "female" ? "#8a4b2a" : "#5b3a22";
  const facingSide = direction === "east" || direction === "west";
  const facingAway = direction === "north";

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 -4 26 50"
      shapeRendering="crispEdges"
      className={walking ? "sdv-walk" : undefined}
      style={{
        imageRendering: "pixelated",
        overflow: "visible",
        filter: selected ? "drop-shadow(0 0 2px #1e88e5)" : undefined
      }}
    >
      {/* contact shadow grounds the figure in the 3/4 view */}
      <ellipse cx="13" cy="43" rx="8" ry="2.5" fill="rgba(0,0,0,0.25)" />

      <g transform={direction === "west" ? "translate(26,0) scale(-1,1)" : undefined}>
      <g className="sdv-leg-l">
        <rect x={facingSide ? "9" : "7"} y="31" width="5" height="7" fill={SUIT} stroke={OUTLINE} strokeWidth="1" />
        <rect x={facingSide ? "8" : "6"} y="37" width="7" height="4" fill={BOOT} stroke={OUTLINE} strokeWidth="1" />
      </g>
      <g className="sdv-leg-r">
        <rect x={facingSide ? "12" : "14"} y="31" width="5" height="7" fill={SUIT_SHADE} stroke={OUTLINE} strokeWidth="1" />
        <rect x={facingSide ? "11" : "13"} y="37" width="7" height="4" fill={BOOT} stroke={OUTLINE} strokeWidth="1" />
      </g>

      {/* hood collar behind the head */}
      <rect x="4" y="15" width="18" height="4" fill={SUIT_SHADE} stroke={OUTLINE} strokeWidth="1" />

      {/* head */}
      <rect x="6" y="3" width="14" height="14" fill={facingAway ? hairColor : SKIN} stroke={OUTLINE} strokeWidth="1" />
      {!facingAway && <rect x="18" y="4" width="2" height="12" fill={SKIN_SHADE} />}
      {!facingAway && <rect x="6" y="3" width="14" height="3" fill={hairColor} />}
      {gender === "female" && !facingSide && (
        <>
          <rect x="4" y="7" width="2" height="9" fill={hairColor} />
          <rect x="20" y="7" width="2" height="9" fill={hairColor} />
        </>
      )}

      {direction === "south" && (
        <>
          <rect x="9" y="9" width="2" height="3" fill="#2f2f2f" />
          <rect x="15" y="9" width="2" height="3" fill="#2f2f2f" />
          <rect x="8" y="13" width="2" height="1" fill={SKIN_SHADE} />
          <rect x="16" y="13" width="2" height="1" fill={SKIN_SHADE} />
          <rect x="12" y="13" width="2" height="1" fill="#a9613f" />
        </>
      )}
      {facingSide && (
        <>
          <rect x="15" y="9" width="2" height="3" fill="#2f2f2f" />
          <rect x="16" y="13" width="3" height="1" fill="#a9613f" />
        </>
      )}

      {/* hard hat with brim pointing the way the operator faces */}
      <rect x="5" y="0" width="16" height="4" fill={HAT} stroke={OUTLINE} strokeWidth="1" />
      <rect x="7" y="-2" width="12" height="3" fill={HAT} stroke={OUTLINE} strokeWidth="1" />
      <rect x="5" y="2" width="16" height="2" fill={HAT_SHADE} />
      {direction === "south" && <rect x="6" y="4" width="14" height="2" fill={HAT_SHADE} stroke={OUTLINE} strokeWidth="1" />}
      {facingSide && <rect x="19" y="3" width="6" height="2" fill={HAT_SHADE} stroke={OUTLINE} strokeWidth="1" />}

      {/* coverall body with a lit and a shaded side for volume */}
      <rect x="6" y="19" width="14" height="12" fill={SUIT} stroke={OUTLINE} strokeWidth="1" />
      <rect x="17" y="20" width="2" height="10" fill={SUIT_DARK} />
      {!facingAway && <rect x="12.5" y="20" width="1" height="10" fill={SUIT_SHADE} />}
      {direction === "south" && <rect x="15" y="22" width="3" height="3" fill="#e4b83e" stroke={OUTLINE} strokeWidth="0.5" />}

      <g className="sdv-arm-l">
        <rect x={facingSide ? "8" : "2"} y="20" width="4" height="9" fill={SUIT} stroke={OUTLINE} strokeWidth="1" />
        <rect x={facingSide ? "8" : "2"} y="28" width="4" height="3" fill={SKIN} stroke={OUTLINE} strokeWidth="1" />
      </g>
      <g className="sdv-arm-r">
        <rect x={facingSide ? "14" : "20"} y="20" width="4" height="9" fill={SUIT_SHADE} stroke={OUTLINE} strokeWidth="1" />
        <rect x={facingSide ? "14" : "20"} y="28" width="4" height="3" fill={SKIN_SHADE} stroke={OUTLINE} strokeWidth="1" />
      </g>

      {carrying && (
        <>
          <rect x="7" y="24" width="12" height="8" fill="#7c5f2b" stroke="#3d2f17" strokeWidth="1" />
          <rect x="7" y="24" width="12" height="2" fill="#9a7737" />
        </>
      )}
      </g>
    </svg>
  );
}
