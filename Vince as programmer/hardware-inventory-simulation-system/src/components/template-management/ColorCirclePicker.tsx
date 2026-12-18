interface ColorOption {
  label: string;
  value: string;
}

interface ColorCirclePickerProps {
  label: string;
  options: ColorOption[];
  value: string;
  onChange: (value: string) => void;
}

export function ColorCirclePicker({ label, options, value, onChange }: ColorCirclePickerProps) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold uppercase tracking-[0.08em] text-steel-600">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              title={option.label}
              aria-label={option.label}
              onClick={() => onChange(option.value)}
              className={`h-7 w-7 rounded-full border-2 transition ${selected ? "border-steel-900 scale-105" : "border-steel-200 hover:border-steel-400"}`}
              style={{ backgroundColor: option.value }}
            />
          );
        })}
      </div>
    </div>
  );
}
