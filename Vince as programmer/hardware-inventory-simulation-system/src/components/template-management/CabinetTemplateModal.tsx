import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import type { CabinetTemplate } from "@/models/Cabinet";
import { ColorCirclePicker } from "./ColorCirclePicker";
import { IsometricPreview } from "./IsometricPreview";

interface CabinetTemplateModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (template: Omit<CabinetTemplate, "id">) => void;
  initialTemplate?: Partial<Omit<CabinetTemplate, "id">>;
  title?: string;
  submitLabel?: string;
}

const cabinetBodyColorOptions = [
  { label: "Signal Blue", value: "#4f7fd9" },
  { label: "Slate Gray", value: "#64748b" },
  { label: "Graphite", value: "#334155" },
  { label: "Industrial Orange", value: "#ea580c" },
  { label: "Light Steel", value: "#cbd5e1" }
];

const cabinetTrimColorOptions = [
  { label: "Charcoal", value: "#1f2937" },
  { label: "Deep Blue", value: "#1d4ed8" },
  { label: "Zinc", value: "#9ca3af" },
  { label: "Black", value: "#0f172a" }
];

export function CabinetTemplateModal({
  open,
  onClose,
  onSubmit,
  initialTemplate,
  title = "Cabinet Template",
  submitLabel = "Add Cabinet Template"
}: CabinetTemplateModalProps) {
  const [name, setName] = useState("WS Standard");
  const [numberOfShelves, setNumberOfShelves] = useState(4);
  const [widthMm, setWidthMm] = useState(900);
  const [lengthMm, setLengthMm] = useState(550);
  const [heightMm, setHeightMm] = useState(1800);
  const [bodyColor, setBodyColor] = useState(cabinetBodyColorOptions[0].value);
  const [trimColor, setTrimColor] = useState(cabinetTrimColorOptions[0].value);

  useEffect(() => {
    if (!open) {
      return;
    }

    setName(initialTemplate?.name ?? "WS Standard");
    setNumberOfShelves(initialTemplate?.numberOfShelves ?? 4);
    setWidthMm(initialTemplate?.widthMm ?? 900);
    setLengthMm(initialTemplate?.lengthMm ?? 550);
    setHeightMm(initialTemplate?.heightMm ?? 1800);
    setBodyColor(initialTemplate?.bodyColor ?? cabinetBodyColorOptions[0].value);
    setTrimColor(initialTemplate?.trimColor ?? cabinetTrimColorOptions[0].value);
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

        <div className="grid gap-4 lg:grid-cols-[1.25fr_1fr]">
          <div className="space-y-3 rounded-xl border border-steel-100 bg-steel-50 p-4">
            <label className="text-xs text-steel-700">
              Cabinet Type Name
              <input value={name} onChange={(event) => setName(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs text-steel-700">
                Number of Shelves
                <input type="number" min={1} max={20} value={numberOfShelves} onChange={(event) => setNumberOfShelves(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
              </label>
              <label className="text-xs text-steel-700">
                Width (mm)
                <input type="number" min={100} value={widthMm} onChange={(event) => setWidthMm(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
              </label>
              <label className="text-xs text-steel-700">
                Length (mm)
                <input type="number" min={100} value={lengthMm} onChange={(event) => setLengthMm(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
              </label>
              <label className="text-xs text-steel-700">
                Height (mm)
                <input type="number" min={100} value={heightMm} onChange={(event) => setHeightMm(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm" />
              </label>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <ColorCirclePicker label="Body Color" options={cabinetBodyColorOptions} value={bodyColor} onChange={setBodyColor} />
              <ColorCirclePicker label="Trim Color" options={cabinetTrimColorOptions} value={trimColor} onChange={setTrimColor} />
            </div>
            <p className="text-[11px] text-steel-600">Shelf 1 will be generated at the TOP shelf, then numbering increases downward.</p>
          </div>

          <div className="space-y-3 rounded-xl border border-steel-100 bg-steel-50 p-4">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-steel-600">Isometric Preview</p>
            <IsometricPreview widthMm={widthMm} lengthMm={lengthMm} heightMm={heightMm} bodyColor={bodyColor} trimColor={trimColor} />
            <div className="rounded-lg border border-steel-200 bg-white p-3 text-xs text-steel-700">
              <p>W: {widthMm} mm</p>
              <p>L: {lengthMm} mm</p>
              <p>H: {heightMm} mm</p>
              <p>Shelves: {Math.max(1, numberOfShelves)}</p>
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

              onSubmit({
                name: finalName,
                numberOfShelves: Math.max(1, Math.round(numberOfShelves)),
                widthMm: Math.max(100, Math.round(widthMm)),
                lengthMm: Math.max(100, Math.round(lengthMm)),
                heightMm: Math.max(100, Math.round(heightMm)),
                movable: true,
                openTimeSeconds: 6,
                bodyColor,
                trimColor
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
