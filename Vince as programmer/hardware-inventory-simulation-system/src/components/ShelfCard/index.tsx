import type { Shelf } from "@/models/Shelf";

interface ShelfCardProps {
  shelf: Shelf;
}

export function ShelfCard({ shelf }: ShelfCardProps) {
  return (
    <article className="rounded-2xl border border-steel-100 bg-white p-4 shadow-panel motion-rise">
      <h3 className="font-heading text-lg text-steel-800">Shelf L{shelf.level}</h3>
      <p className="mt-2 text-sm text-steel-600">Height: {shelf.heightFromGround} cm</p>
      <p className="text-sm text-steel-600">Requires Ladder: {shelf.requiresLadder ? "Yes" : "No"}</p>
      <p className="text-sm text-steel-600">Hardware Items: {shelf.hardware.length}</p>
    </article>
  );
}
