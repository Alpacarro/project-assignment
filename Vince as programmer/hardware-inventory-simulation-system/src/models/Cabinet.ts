import type { Shelf } from "./Shelf";
import type { ShelfFacing } from "./Shelf";

export interface Cabinet {
  id: string;
  name: string;
  x: number;
  y: number;
  /** Canvas footprint in mm: width across, height = depth front-to-back. */
  width: number;
  height: number;
  /** True vertical height of the unit in mm. */
  unitHeightMm?: number;
  movable: boolean;
  openTimeSeconds: number;
  bodyColor?: string;
  trimColor?: string;
  storageType?: "cabinet" | "shelf";
  facing?: ShelfFacing;
  shelves: Shelf[];
}

export interface CabinetTemplate {
  id: string;
  name: string;
  numberOfShelves: number;
  widthMm: number;
  lengthMm: number;
  heightMm: number;
  movable?: boolean;
  openTimeSeconds?: number;
  width?: number;
  height?: number;
  bodyColor?: string;
  trimColor?: string;
}
