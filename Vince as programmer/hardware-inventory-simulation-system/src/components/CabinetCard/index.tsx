import type { Cabinet } from "@/models/Cabinet";

interface CabinetCardProps {
  cabinet: Cabinet;
}

export function CabinetCard({ cabinet }: CabinetCardProps) {
  return (
    <article className="rounded-2xl border border-steel-100 bg-white p-4 shadow-panel motion-rise">
      <h3 className="font-heading text-lg text-steel-800">{cabinet.name}</h3>
      <p className="mt-2 text-sm text-steel-600">
        Position: ({cabinet.x}, {cabinet.y})
      </p>
      <p className="text-sm text-steel-600">Size: {cabinet.width} x {cabinet.height}</p>
      <p className="text-sm text-steel-600">Shelves: {cabinet.shelves.length}</p>
    </article>
  );
}
