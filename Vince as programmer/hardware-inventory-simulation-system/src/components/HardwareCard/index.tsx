import type { ReactNode } from "react";
import type { Hardware } from "@/models/Hardware";
import { HardwareCasePreview } from "@/components/HardwareCasePreview";

interface HardwareCardProps {
  hardware: Hardware;
  actions?: ReactNode;
}

export function HardwareCard({ hardware, actions }: HardwareCardProps) {
  const dimension = hardware.dimension ?? { widthCm: 0, heightCm: 0, depthCm: 0 };
  const boxColor = hardware.boxColor ?? "blue";
  const trimColor = hardware.trimColor ?? "silver";

  return (
    <article className="flex items-center gap-4 rounded-2xl border border-steel-100 bg-white p-4 shadow-panel motion-rise">
      <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-xl border border-steel-200 bg-steel-50">
        <HardwareCasePreview dimension={dimension} boxColor={boxColor} trimColor={trimColor} boxPx={104} />
      </div>

      <div className="min-w-0 flex-1">
        <h3 className="font-heading text-lg text-steel-800">{hardware.name}</h3>
        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-steel-600">
          <div className="flex gap-1">
            <dt className="text-steel-500">Size:</dt>
            <dd>{hardware.size}</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-steel-500">Weight:</dt>
            <dd>{hardware.weight} kg</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-steel-500">Quantity:</dt>
            <dd>{hardware.quantity}</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-steel-500">Colors:</dt>
            <dd>
              {boxColor} / {trimColor}
            </dd>
          </div>
          <div className="col-span-2 flex gap-1">
            <dt className="text-steel-500">W x H x D:</dt>
            <dd>
              {dimension.widthCm} x {dimension.heightCm} x {dimension.depthCm} cm
            </dd>
          </div>
        </dl>
      </div>

      {actions && <div className="flex shrink-0 flex-col gap-2">{actions}</div>}
    </article>
  );
}
