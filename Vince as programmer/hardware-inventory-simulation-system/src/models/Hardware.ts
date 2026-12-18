export type HardwareBoxColor = "blue" | "black" | "silver" | "white" | "clear" | "brown";
export type HardwareTrimColor = "blue" | "black" | "silver";

export interface HardwareDimension {
  widthCm: number;
  heightCm: number;
  depthCm: number;
}

export interface Hardware {
  id: string;
  name: string;
  size: number;
  weight: number;
  quantity: number;
  dimension: HardwareDimension;
  boxColor: HardwareBoxColor;
  trimColor: HardwareTrimColor;
}

export interface HardwareTemplate extends Omit<Hardware, "id"> {
  id: string;
  widthMm?: number;
  lengthMm?: number;
  heightMm?: number;
  notes?: string;
}
