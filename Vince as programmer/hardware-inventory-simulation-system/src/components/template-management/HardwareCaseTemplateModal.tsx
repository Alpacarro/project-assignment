import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import type { HardwareBoxColor, HardwareTemplate, HardwareTrimColor } from "@/models/Hardware";
import { ColorCirclePicker } from "./ColorCirclePicker";
import { IsometricPreview } from "./IsometricPreview";

interface HardwareCaseTemplateModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (template: Omit<HardwareTemplate, "id">) => void;
  initialTemplate?: Partial<Omit<HardwareTemplate, "id">>;
  title?: string;
  submitLabel?: string;
}

const hardwareBodyColorOptions: Array<{ label: string; value: HardwareBoxColor }> = [
  { label: "Blue", value: "blue" },
  { label: "Black", value: "black" },
  { label: "Silver", value: "silver" },
  { label: "White", value: "white" },
  { label: "Clear", value: "clear" },
  { label: "Brown", value: "brown" }
];

const hardwareTrimColorOptions: Array<{ label: string; value: HardwareTrimColor }> = [
  { label: "Blue", value: "blue" },
  { label: "Black", value: "black" },
  { label: "Silver", value: "silver" }
];

const hardwareBodyCssColor: Record<HardwareBoxColor, string> = {
  blue: "#2e67d1",
  black: "#1f2937",
  silver: "#c7ccd5",
  white: "#f8fafc",
  clear: "#c7d2fe",
  brown: "#8a5a44"
};

const hardwareTrimCssColor: Record<HardwareTrimColor, string> = {
  blue: "#1f4bb8",
  black: "#111827",
  silver: "#9ca3af"
};

export function HardwareCaseTemplateModal({
  open,
  onClose,
  onSubmit,
  initialTemplate,
  title = "Hardware Case Template",
  submitLabel = "Add Hardware Case Template"
}: HardwareCaseTemplateModalProps) {
  const [name, setName] = useState("Hardware Case A");
  const [widthMm, setWidthMm] = useState(220);
  const [lengthMm, setLengthMm] = useState(300);
  const [heightMm, setHeightMm] = useState(120);
  const [boxColor, setBoxColor] = useState<HardwareBoxColor>("blue");
  const [trimColor, setTrimColor] = useState<HardwareTrimColor>("silver");

  useEffect(() => {
    if (!open) {
      return;
    }

    setName(initialTemplate?.name ?? "Hardware Case A");
    setWidthMm(initialTemplate?.widthMm ?? 220);
    setLengthMm(initialTemplate?.lengthMm ?? 300);
    setHeightMm(initialTemplate?.heightMm ?? 120);
    setBoxColor(initialTemplate?.boxColor ?? "blue");
    setTrimColor(initialTemplate?.trimColor ?? "silver");
  }, [initialTemplate, open]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
      <div className="w-full max-w-3xl rounded-2xl border border-steel-200 bg-white p-5 shadow-panel">
        <header className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="font-heading text-xl text-steel-900">{title}</h3>
            <p className="text-xs text-steel-600">Width = front, Length = depth, Height = vertical</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg border border-steel-300 p-2 text-steel-700 hover:bg-steel-50">
            <X size={16} />
          </button>
        </header>

        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <div className="space-y-3 rounded-xl border border-steel-100 bg-steel-50 p-4">
            <label className="text-xs text-steel-700">
              Hardware Case Name
              <input value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
            </label>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs text-steel-700">
                Width (mm)
                <input type="number" min={40} value={widthMm} onChange={(event) => setWidthMm(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
              </label>
              <label className="text-xs text-steel-700">
                Length (mm)
                <input type="number" min={40} value={lengthMm} onChange={(event) => setLengthMm(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
              </label>
              <label className="text-xs text-steel-700">
                Height (mm)
                <input type="number" min={40} value={heightMm} onChange={(event) => setHeightMm(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <ColorCirclePicker
                label="Body Color"
                options={hardwareBodyColorOptions.map((item) => ({ label: item.label, value: hardwareBodyCssColor[item.value] }))}
                value={hardwareBodyCssColor[boxColor]}
                onChange={(cssValue) => {
                  const mapped = hardwareBodyColorOptions.find((item) => hardwareBodyCssColor[item.value] === cssValue);
                  if (mapped) {
                    setBoxColor(mapped.value);
                  }
                }}
              />
              <ColorCirclePicker
                label="Trim Color"
                options={hardwareTrimColorOptions.map((item) => ({ label: item.label, value: hardwareTrimCssColor[item.value] }))}
                value={hardwareTrimCssColor[trimColor]}
                onChange={(cssValue) => {
                  const mapped = hardwareTrimColorOptions.find((item) => hardwareTrimCssColor[item.value] === cssValue);
                  if (mapped) {
                    setTrimColor(mapped.value);
                  }
                }}
              />
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-steel-100 bg-steel-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-steel-600">Isometric Preview</p>
            <IsometricPreview
              widthMm={widthMm}
              lengthMm={lengthMm}
              heightMm={heightMm}
              bodyColor={hardwareBodyCssColor[boxColor]}
              trimColor={hardwareTrimCssColor[trimColor]}
            />
            <div className="rounded-lg border border-steel-200 bg-white p-3 text-xs text-steel-700">
              <p>W: {widthMm} mm</p>
              <p>L: {lengthMm} mm</p>
              <p>H: {heightMm} mm</p>
            </div>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700 hover:bg-steel-50">Cancel</button>
          <button
            type="button"
            onClick={() => {
              const finalName = name.trim();
              if (!finalName) {
                return;
              }

              const safeWidthMm = Math.max(40, Math.round(widthMm));
              const safeLengthMm = Math.max(40, Math.round(lengthMm));
              const safeHeightMm = Math.max(40, Math.round(heightMm));

              onSubmit({
                name: finalName,
                size: 1,
                weight: 1,
                quantity: 1,
                dimension: {
                  widthCm: Math.round(safeWidthMm / 10),
                  depthCm: Math.round(safeLengthMm / 10),
                  heightCm: Math.round(safeHeightMm / 10)
                },
                widthMm: safeWidthMm,
                lengthMm: safeLengthMm,
                heightMm: safeHeightMm,
                boxColor,
                trimColor,
                notes: "Template created from hardware case modal"
              });
              onClose();
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white hover:bg-steel-800"
          >
            <Plus size={16} />
            {submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
