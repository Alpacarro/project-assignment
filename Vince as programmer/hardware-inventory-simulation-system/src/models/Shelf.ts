import type { Hardware } from "./Hardware";

export interface Shelf {
  id: string;
  level: number;
  heightFromGround: number;
  requiresLadder: boolean;
  hardware: Hardware[];
}

export type ShelfFacing = "north" | "south" | "east" | "west";

/** A shelving unit placed on the workspace canvas. */
export interface PlacedShelf {
  id: string;
  templateId: string;
  name: string;
  /** Top-left position in workspace mm. */
  x: number;
  y: number;
  facing: ShelfFacing;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  shelfCount: number;
  wallThicknessCm: number;
  shelfThicknessCm: number;
  /** Hardware stored per level, indexed from the bottom shelf up. */
  levels: Hardware[][];
}

export interface ShelfTemplate {
  id: string;
  name: string;
  shelfCount: number;
  defaultShelfHeight: number;
  /** Outer dimensions of the whole shelving unit, in cm. */
  widthCm?: number;
  heightCm?: number;
  depthCm?: number;
  /** Thickness of the outer frame walls, in cm. */
  wallThicknessCm?: number;
  /** Thickness of each individual shelf board, in cm. */
  shelfThicknessCm?: number;
}
