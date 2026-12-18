import { type DragEvent, useMemo, useState } from "react";
import { Archive, Boxes, MoreVertical, Plus } from "lucide-react";
import type { CabinetTemplate } from "@/models/Cabinet";
import type { HardwareTemplate } from "@/models/Hardware";
import { getHardwareBoxColor, getHardwareTrimColor } from "@/utils/hardwareColors";
import { CabinetTemplateModal } from "./CabinetTemplateModal";
import { HardwareCaseTemplateModal } from "./HardwareCaseTemplateModal";
import { IsometricPreview } from "./IsometricPreview";

interface TemplateLibraryProps {
  cabinetTemplates: CabinetTemplate[];
  hardwareTemplates: HardwareTemplate[];
  onCreateCabinetTemplate: (template: Omit<CabinetTemplate, "id">) => void;
  onCreateHardwareTemplate: (template: Omit<HardwareTemplate, "id">) => void;
  onUpdateCabinetTemplate: (templateId: string, patch: Partial<Omit<CabinetTemplate, "id">>) => void;
  onDeleteCabinetTemplate: (templateId: string) => void;
  onUpdateHardwareTemplate: (templateId: string, patch: Partial<Omit<HardwareTemplate, "id">>) => void;
  onDeleteHardwareTemplate: (templateId: string) => void;
  onTemplateDragStart: (event: DragEvent<HTMLElement>, payload: { kind: "cabinet" | "hardwareCase"; templateId: string }) => void;
}

type TabKind = "cabinets" | "hardwareCases";

interface TabItem {
  id: TabKind;
  label: string;
  icon: typeof Archive;
}

const tabs: TabItem[] = [
  { id: "cabinets", label: "Cabinets", icon: Archive },
  { id: "hardwareCases", label: "Hardware Cases", icon: Boxes }
];

function getCabinetDimension(template: CabinetTemplate) {
  return {
    widthMm: template.widthMm ?? (template.width ? template.width * 10 : 900),
    lengthMm: template.lengthMm ?? 550,
    heightMm: template.heightMm ?? (template.height ? template.height * 10 : 1800)
  };
}

function getHardwareDimension(template: HardwareTemplate) {
  return {
    widthMm: template.widthMm ?? template.dimension.widthCm * 10,
    lengthMm: template.lengthMm ?? template.dimension.depthCm * 10,
    heightMm: template.heightMm ?? template.dimension.heightCm * 10
  };
}

export function TemplateLibrary({
  cabinetTemplates,
  hardwareTemplates,
  onCreateCabinetTemplate,
  onCreateHardwareTemplate,
  onUpdateCabinetTemplate,
  onDeleteCabinetTemplate,
  onUpdateHardwareTemplate,
  onDeleteHardwareTemplate,
  onTemplateDragStart
}: TemplateLibraryProps) {
  const [activeTab, setActiveTab] = useState<TabKind>("cabinets");
  const [cabinetModalOpen, setCabinetModalOpen] = useState(false);
  const [hardwareModalOpen, setHardwareModalOpen] = useState(false);
  const [editingCabinetTemplateId, setEditingCabinetTemplateId] = useState<string | null>(null);
  const [editingHardwareTemplateId, setEditingHardwareTemplateId] = useState<string | null>(null);
  const [activeMenuTemplateId, setActiveMenuTemplateId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: TabKind; templateId: string; name: string } | null>(null);

  const activeCards = useMemo(() => {
    if (activeTab === "cabinets") {
      return cabinetTemplates.map((template) => {
        const dimension = getCabinetDimension(template);
        return {
          id: template.id,
          kind: "cabinet" as const,
          name: template.name,
          dimension,
          bodyColor: template.bodyColor ?? "#4f7fd9",
          trimColor: template.trimColor ?? "#1f2937",
          detail: `${template.numberOfShelves ?? 1} shelves`
        };
      });
    }

    return hardwareTemplates.map((template) => {
      const dimension = getHardwareDimension(template);
      return {
        id: template.id,
        kind: "hardwareCase" as const,
        name: template.name,
        dimension,
        bodyColor: getHardwareBoxColor(template.boxColor),
        trimColor: getHardwareTrimColor(template.trimColor),
        detail: "Hardware case"
      };
    });
  }, [activeTab, cabinetTemplates, hardwareTemplates]);

  return (
    <section className="rounded-2xl border border-steel-200 bg-white p-4 shadow-panel">
      <header className="mb-3 flex items-center justify-between gap-3">
        <div>
          <h2 className="font-heading text-lg text-steel-900">Template Library</h2>
          <p className="text-xs text-steel-600">Drag templates onto workspace. Expand with additional template types later.</p>
        </div>
        <div className="inline-flex rounded-xl border border-steel-200 bg-steel-50 p-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${selected ? "bg-white text-steel-900 shadow-sm" : "text-steel-600 hover:text-steel-800"}`}
              >
                <Icon size={16} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      <div className="flex gap-3 overflow-x-auto pb-2">
        {activeCards.map((card) => (
          <div
            key={card.id}
            draggable
            onDragStart={(event) => onTemplateDragStart(event, { kind: card.kind, templateId: card.id })}
            className="relative min-w-[220px] rounded-xl border border-steel-200 bg-steel-50 p-3 text-left transition hover:border-steel-400 hover:bg-white"
          >
            <div className="absolute right-2 top-2">
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  setActiveMenuTemplateId(activeMenuTemplateId === card.id ? null : card.id);
                }}
                className="rounded-md border border-steel-200 bg-white p-1 text-steel-700 hover:bg-steel-50"
                aria-label="Template options"
              >
                <MoreVertical size={14} />
              </button>
              {activeMenuTemplateId === card.id && (
                <div className="absolute right-0 top-9 z-20 min-w-[140px] rounded-lg border border-steel-200 bg-white p-1 shadow-lg">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveMenuTemplateId(null);
                      if (card.kind === "cabinet") {
                        setEditingCabinetTemplateId(card.id);
                        return;
                      }
                      setEditingHardwareTemplateId(card.id);
                    }}
                    className="block w-full rounded-md px-3 py-2 text-left text-xs text-steel-700 hover:bg-steel-50"
                  >
                    Edit template
                  </button>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveMenuTemplateId(null);
                      setDeleteTarget({
                        kind: card.kind === "cabinet" ? "cabinets" : "hardwareCases",
                        templateId: card.id,
                        name: card.name
                      });
                    }}
                    className="block w-full rounded-md px-3 py-2 text-left text-xs text-red-700 hover:bg-red-50"
                  >
                    Delete template
                  </button>
                </div>
              )}
            </div>
            <p className="truncate font-semibold text-steel-900">{card.name}</p>
            <p className="mb-2 text-xs text-steel-600">{card.detail}</p>
            <IsometricPreview
              widthMm={card.dimension.widthMm}
              lengthMm={card.dimension.lengthMm}
              heightMm={card.dimension.heightMm}
              bodyColor={card.bodyColor}
              trimColor={card.trimColor}
              compact
            />
            <p className="mt-2 text-xs text-steel-700">W {card.dimension.widthMm} / L {card.dimension.lengthMm} / H {card.dimension.heightMm} mm</p>
          </div>
        ))}

        <button
          type="button"
          onClick={() => {
            if (activeTab === "cabinets") {
              setCabinetModalOpen(true);
              return;
            }
            setHardwareModalOpen(true);
          }}
          className="min-w-[220px] rounded-xl border border-dashed border-steel-300 bg-white p-3 text-left transition hover:border-steel-500 hover:bg-steel-50"
        >
          <div className="flex h-full flex-col items-start justify-center gap-2 text-steel-700">
            <Plus size={18} />
            <p className="font-semibold">+ Add New Template</p>
            <p className="text-xs text-steel-500">
              {activeTab === "cabinets" ? "Open Cabinet Template Modal" : "Open Hardware Case Template Modal"}
            </p>
          </div>
        </button>
      </div>

      <CabinetTemplateModal
        open={cabinetModalOpen}
        onClose={() => setCabinetModalOpen(false)}
        onSubmit={onCreateCabinetTemplate}
      />

      <CabinetTemplateModal
        open={Boolean(editingCabinetTemplateId)}
        onClose={() => setEditingCabinetTemplateId(null)}
        title="Edit Cabinet Template"
        submitLabel="Save Changes"
        initialTemplate={cabinetTemplates.find((template) => template.id === editingCabinetTemplateId)}
        onSubmit={(template) => {
          if (!editingCabinetTemplateId) {
            return;
          }
          onUpdateCabinetTemplate(editingCabinetTemplateId, template);
          setEditingCabinetTemplateId(null);
        }}
      />

      <HardwareCaseTemplateModal
        open={hardwareModalOpen}
        onClose={() => setHardwareModalOpen(false)}
        onSubmit={onCreateHardwareTemplate}
      />

      <HardwareCaseTemplateModal
        open={Boolean(editingHardwareTemplateId)}
        onClose={() => setEditingHardwareTemplateId(null)}
        title="Edit Hardware Case Template"
        submitLabel="Save Changes"
        initialTemplate={hardwareTemplates.find((template) => template.id === editingHardwareTemplateId)}
        onSubmit={(template) => {
          if (!editingHardwareTemplateId) {
            return;
          }
          onUpdateHardwareTemplate(editingHardwareTemplateId, template);
          setEditingHardwareTemplateId(null);
        }}
      />

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-md rounded-2xl border border-steel-200 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Delete Template?</h3>
            <p className="mt-2 text-sm text-steel-700">
              This will permanently delete <span className="font-semibold">{deleteTarget.name}</span>.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700 hover:bg-steel-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (deleteTarget.kind === "cabinets") {
                    onDeleteCabinetTemplate(deleteTarget.templateId);
                  } else {
                    onDeleteHardwareTemplate(deleteTarget.templateId);
                  }
                  setDeleteTarget(null);
                }}
                className="rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm font-medium text-red-700 hover:bg-red-100"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
