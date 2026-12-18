interface IsometricPreviewProps {
  widthMm: number;
  lengthMm: number;
  heightMm: number;
  bodyColor: string;
  trimColor: string;
  compact?: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function IsometricPreview({
  widthMm,
  lengthMm,
  heightMm,
  bodyColor,
  trimColor,
  compact = false
}: IsometricPreviewProps) {
  const frontWidth = clamp(widthMm / 14, compact ? 40 : 56, compact ? 84 : 116);
  const depth = clamp(lengthMm / 18, compact ? 12 : 16, compact ? 30 : 42);
  const height = clamp(heightMm / 20, compact ? 34 : 48, compact ? 76 : 116);

  const originX = 80;
  const originY = compact ? 68 : 84;

  const front = `${originX},${originY} ${originX + frontWidth},${originY} ${originX + frontWidth},${originY - height} ${originX},${originY - height}`;
  const side = `${originX + frontWidth},${originY} ${originX + frontWidth + depth},${originY - depth * 0.55} ${originX + frontWidth + depth},${originY - height - depth * 0.55} ${originX + frontWidth},${originY - height}`;
  const top = `${originX},${originY - height} ${originX + frontWidth},${originY - height} ${originX + frontWidth + depth},${originY - height - depth * 0.55} ${originX + depth},${originY - height - depth * 0.55}`;

  const wrapperHeight = compact ? "h-24" : "h-36";

  return (
    <div className={`rounded-xl border border-steel-200 bg-white ${wrapperHeight}`}>
      <svg viewBox="0 0 180 120" className="h-full w-full" role="img" aria-label="Template isometric preview">
        <polygon points={side} fill={trimColor} opacity={0.9} />
        <polygon points={top} fill={trimColor} opacity={0.75} />
        <polygon points={front} fill={bodyColor} />
      </svg>
    </div>
  );
}
