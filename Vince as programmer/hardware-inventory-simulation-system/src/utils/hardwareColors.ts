import type { HardwareBoxColor, HardwareTrimColor } from "@/models/Hardware";

const boxColorMap: Record<HardwareBoxColor, string> = {
  blue: "#2e67d1",
  black: "#1f2937",
  silver: "#c7ccd5",
  white: "#f8fafc",
  clear: "rgba(219, 234, 254, 0.45)",
  brown: "#8a5a44"
};

const trimColorMap: Record<HardwareTrimColor, string> = {
  blue: "#1f4bb8",
  black: "#111827",
  silver: "#9ca3af"
};

export function getHardwareBoxColor(color: HardwareBoxColor): string {
  return boxColorMap[color];
}

export function getHardwareTrimColor(color: HardwareTrimColor): string {
  return trimColorMap[color];
}
