import type { ReactNode } from "react";
import type { ShelfTemplate } from "@/models/Shelf";
import { ShelfPreview } from "@/components/ShelfPreview";

interface ShelfTemplateCardProps {
  shelf: ShelfTemplate;
  actions?: ReactNode;
}

export function ShelfTemplateCard({ shelf, actions }: ShelfTemplateCardProps) {
  const width = shelf.widthCm ?? 90;
  const height = shelf.heightCm ?? 180;
  const depth = shelf.depthCm ?? 45;

  return (
    <article className="flex items-center gap-4 rounded-2xl border border-steel-100 bg-white p-4 shadow-panel motion-rise">
      <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-xl border border-steel-200 bg-steel-50">
        <ShelfPreview shelf={shelf} boxPx={104} />
      </div>

      <div className="min-w-0 flex-1">
        <h3 className="font-heading text-lg text-steel-800">{shelf.name}</h3>
        <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm text-steel-600">
          <div className="flex gap-1">
            <dt className="text-steel-500">Shelves:</dt>
            <dd>{shelf.shelfCount}</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-steel-500">Wall thickness:</dt>
            <dd>{shelf.wallThicknessCm ?? 3} cm</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-steel-500">Shelf thickness:</dt>
            <dd>{shelf.shelfThicknessCm ?? 2} cm</dd>
          </div>
          <div className="flex gap-1">
            <dt className="text-steel-500">Level height:</dt>
            <dd>{shelf.defaultShelfHeight} cm</dd>
          </div>
          <div className="col-span-2 flex gap-1">
            <dt className="text-steel-500">W x H x D:</dt>
            <dd>
              {width} x {height} x {depth} cm
            </dd>
          </div>
        </dl>
      </div>

      {actions && <div className="flex shrink-0 flex-col gap-2">{actions}</div>}
    </article>
  );
}
