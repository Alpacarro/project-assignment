import { useState } from "react";
import { Link } from "react-router-dom";
import { Home } from "lucide-react";
import { HardwareCard } from "@/components/HardwareCard";
import { ShelfTemplateCard } from "@/components/ShelfTemplateCard";
import type { HardwareBoxColor, HardwareTrimColor } from "@/models/Hardware";
import { useAppStore } from "@/store/useAppStore";

const templateOptions = [
  { key: "hardware", label: "Hardware Cases" },
  { key: "shelves", label: "Shelves" },
  { key: "stations", label: "Stations" }
] as const;

export function ElementLibraryPage() {
  const [activeTab, setActiveTab] = useState<(typeof templateOptions)[number]["key"]>("hardware");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [hardwareSize, setHardwareSize] = useState(1);
  const [hardwareWeight, setHardwareWeight] = useState(1);
  const [hardwareQuantity, setHardwareQuantity] = useState(10);
  const [hardwareWidth, setHardwareWidth] = useState(20);
  const [hardwareHeight, setHardwareHeight] = useState(12);
  const [hardwareDepth, setHardwareDepth] = useState(30);
  const [boxColor, setBoxColor] = useState<HardwareBoxColor>("blue");
  const [trimColor, setTrimColor] = useState<HardwareTrimColor>("silver");
  const [shelfCount, setShelfCount] = useState(5);
  const [shelfWidth, setShelfWidth] = useState(90);
  const [shelfHeight, setShelfHeight] = useState(180);
  const [shelfDepth, setShelfDepth] = useState(45);
  const [shelfWallThickness, setShelfWallThickness] = useState(3);
  const [shelfBoardThickness, setShelfBoardThickness] = useState(2);
  const [editListMode, setEditListMode] = useState(false);
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const {
    templates,
    addHardwareTemplate,
    updateHardwareTemplate,
    deleteHardwareTemplate,
    addShelfTemplate,
    updateShelfTemplate,
    deleteShelfTemplate
  } = useAppStore();

  const hardwareBoxColors: HardwareBoxColor[] = ["blue", "black", "silver", "white", "clear", "brown"];
  const hardwareTrimColors: HardwareTrimColor[] = ["blue", "black", "silver"];

  const activeTemplates = activeTab === "stations" ? [{ id: "passbox" }, { id: "office-table" }] : templates[activeTab];

  const resetForm = () => {
    setName("");
    setEditingTemplateId(null);
    setIsModalOpen(false);
  };

  const startCreate = () => {
    setEditingTemplateId(null);
    setName("");
    setIsModalOpen(true);
  };

  const startEditHardware = (templateId: string) => {
    const template = templates.hardware.find((item) => item.id === templateId);
    if (!template) {
      return;
    }

    setName(template.name);
    setHardwareSize(template.size);
    setHardwareWeight(template.weight);
    setHardwareQuantity(template.quantity);
    setHardwareWidth(template.dimension?.widthCm ?? 20);
    setHardwareHeight(template.dimension?.heightCm ?? 12);
    setHardwareDepth(template.dimension?.depthCm ?? 30);
    setBoxColor(template.boxColor ?? "blue");
    setTrimColor(template.trimColor ?? "silver");
    setEditingTemplateId(templateId);
    setIsModalOpen(true);
  };

  const startEditShelf = (templateId: string) => {
    const template = templates.shelves.find((item) => item.id === templateId);
    if (!template) {
      return;
    }

    setName(template.name);
    setShelfCount(template.shelfCount);
    setShelfWidth(template.widthCm ?? 90);
    setShelfHeight(template.heightCm ?? 180);
    setShelfDepth(template.depthCm ?? 45);
    setShelfWallThickness(template.wallThicknessCm ?? 3);
    setShelfBoardThickness(template.shelfThicknessCm ?? 2);
    setEditingTemplateId(templateId);
    setIsModalOpen(true);
  };

  const onAdd = () => {
    const value = name.trim();
    if (!value) {
      return;
    }

    if (activeTab === "hardware") {
      const payload = {
        name: value,
        size: hardwareSize,
        weight: hardwareWeight,
        quantity: hardwareQuantity,
        dimension: {
          widthCm: hardwareWidth,
          heightCm: hardwareHeight,
          depthCm: hardwareDepth
        },
        boxColor,
        trimColor,
        notes: "Created from hardware editor"
      };

      if (editingTemplateId) {
        updateHardwareTemplate(editingTemplateId, payload);
      } else {
        addHardwareTemplate(payload);
      }
      resetForm();
      return;
    }

    const shelfPayload = {
      name: value,
      shelfCount,
      defaultShelfHeight: Math.round(shelfHeight / Math.max(1, shelfCount)),
      widthCm: shelfWidth,
      heightCm: shelfHeight,
      depthCm: shelfDepth,
      wallThicknessCm: shelfWallThickness,
      shelfThicknessCm: shelfBoardThickness
    };

    if (editingTemplateId) {
      updateShelfTemplate(editingTemplateId, shelfPayload);
    } else {
      addShelfTemplate(shelfPayload);
    }
    resetForm();
  };

  return (
    <main className="min-h-screen p-6 md:p-10 bg-[#e9e9e6]">
      <section className="mx-auto flex max-w-5xl flex-col gap-6 rounded-3xl border-2 border-sdv-darkwood bg-sdv-lightwood p-6 md:p-8" style={{boxShadow: '6px 6px 0 rgba(0, 0, 0, 0.3)'}}>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-pixel text-2xl text-sdv-darkgrass">Library</h1>
            <p className="mt-1 text-sm text-sdv-darkwood font-body">
              Create reusable template elements for rapid simulation setup.
            </p>
          </div>
          <Link to="/" className="link-button inline-flex items-center gap-2 rounded-xl border-2 border-sdv-darkwood px-4 py-2 text-sm text-sdv-darkwood hover:bg-sdv-lightgrass font-body" style={{backgroundColor: '#e4b83e', boxShadow: '3px 3px 0 rgba(0, 0, 0, 0.2)'}}>
            <Home size={16} />
            Back to Home
          </Link>
        </header>

        <nav className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {templateOptions.map((option) => (
            <button
              key={option.key}
              type="button"
              onClick={() => setActiveTab(option.key)}
              className={`rounded-xl border px-3 py-2 text-sm font-medium transition ${
                activeTab === option.key
                  ? "border-steel-700 bg-steel-700 text-white"
                  : "border-steel-200 bg-white text-steel-700 hover:bg-steel-50"
              }`}
            >
              {option.label}
            </button>
          ))}
        </nav>

        <section className="rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
          <div className="flex items-center justify-between">
            <h2 className="font-heading text-xl text-steel-900">
              {templateOptions.find((item) => item.key === activeTab)?.label}
            </h2>
            {activeTab !== "stations" && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditListMode((current) => !current)}
                  className={`rounded-xl px-4 py-2 text-sm font-semibold ${
                    editListMode ? "bg-steel-700 text-white" : "bg-steel-100 text-steel-700 hover:bg-steel-200"
                  }`}
                >
                  {editListMode ? "Done Editing" : "Edit List"}
                </button>
                <button
                  type="button"
                  onClick={startCreate}
                  className="rounded-xl bg-amberglass px-4 py-2 text-sm font-semibold text-[#3b2a16] hover:bg-[#f5b95a]"
                >
                  Add Template
                </button>
              </div>
            )}
          </div>

          <div className="mt-5 grid gap-3">
            {activeTemplates.length === 0 && (
              <p className="rounded-xl border border-dashed border-steel-300 p-4 text-sm text-steel-600">
                No templates yet for this category.
              </p>
            )}
            {activeTab === "shelves" && (
              <div className="grid gap-3">
                {templates.shelves.map((template) => (
                  <ShelfTemplateCard
                    key={template.id}
                    shelf={template}
                    actions={
                      <>
                        <button
                          type="button"
                          onClick={() => startEditShelf(template.id)}
                          className="rounded-lg border border-steel-300 px-3 py-1 text-xs text-steel-700 hover:bg-steel-50"
                        >
                          Edit
                        </button>
                        {editListMode && (
                          <button
                            type="button"
                            onClick={() => deleteShelfTemplate(template.id)}
                            className="rounded-lg border border-red-300 px-3 py-1 text-xs text-red-700 hover:bg-red-50"
                          >
                            Delete
                          </button>
                        )}
                      </>
                    }
                  />
                ))}
              </div>
            )}

            {activeTab === "hardware" && (
              <div className="grid gap-3">
                {templates.hardware.map((template) => (
                  <HardwareCard
                    key={template.id}
                    hardware={template}
                    actions={
                      <>
                        <button
                          type="button"
                          onClick={() => startEditHardware(template.id)}
                          className="rounded-lg border border-steel-300 px-3 py-1 text-xs text-steel-700 hover:bg-steel-50"
                        >
                          Edit
                        </button>
                        {editListMode && (
                          <button
                            type="button"
                            onClick={() => deleteHardwareTemplate(template.id)}
                            className="rounded-lg border border-red-300 px-3 py-1 text-xs text-red-700 hover:bg-red-50"
                          >
                            Delete
                          </button>
                        )}
                      </>
                    }
                  />
                ))}
              </div>
            )}

            {activeTab === "stations" && (
              <div className="grid gap-3 md:grid-cols-2">
                <article className="rounded-xl border border-steel-200 bg-steel-50 p-4">
                  <h3 className="font-heading text-lg text-steel-900">Passbox</h3>
                  <p className="mt-1 text-sm text-steel-600">Material transfer station between controlled areas.</p>
                  <span className="mt-3 inline-block rounded-full bg-steel-200 px-2 py-1 text-xs text-steel-700">Station</span>
                </article>
                <article className="rounded-xl border border-steel-200 bg-steel-50 p-4">
                  <h3 className="font-heading text-lg text-steel-900">Office Table</h3>
                  <p className="mt-1 text-sm text-steel-600">Work surface used as the operator drop-off station.</p>
                  <span className="mt-3 inline-block rounded-full bg-steel-200 px-2 py-1 text-xs text-steel-700">Placeable</span>
                </article>
              </div>
            )}
          </div>
        </section>

        {isModalOpen && (
          <div className="fixed inset-0 flex items-center justify-center bg-black bg-opacity-50 z-50 p-4">
            <div className="bg-white rounded-3xl p-6 shadow-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-heading text-2xl text-steel-900">{editingTemplateId ? "Edit" : "Add"} {templateOptions.find((item) => item.key === activeTab)?.label}</h2>
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-steel-500 hover:text-steel-700 text-2xl"
                >
                  ×
                </button>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="text-sm font-medium text-steel-700">Name</label>
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder={activeTab === "hardware" ? "Hardware case name" : "Template name"}
                    className="w-full mt-2 rounded-xl border border-steel-200 px-3 py-2 text-sm outline-none focus:border-steel-400"
                  />
                </div>

                {activeTab === "hardware" && (
                  <section className="grid gap-3 md:grid-cols-2 border-t border-steel-100 pt-4">
                    <label className="text-xs text-steel-700">
                      Size
                      <input
                        type="number"
                        min={1}
                        value={hardwareSize}
                        onChange={(event) => setHardwareSize(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Weight (kg)
                      <input
                        type="number"
                        min={0.1}
                        step={0.1}
                        value={hardwareWeight}
                        onChange={(event) => setHardwareWeight(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Quantity
                      <input
                        type="number"
                        min={1}
                        value={hardwareQuantity}
                        onChange={(event) => setHardwareQuantity(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Width (cm)
                      <input
                        type="number"
                        min={1}
                        value={hardwareWidth}
                        onChange={(event) => setHardwareWidth(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Height (cm)
                      <input
                        type="number"
                        min={1}
                        value={hardwareHeight}
                        onChange={(event) => setHardwareHeight(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Depth (cm)
                      <input
                        type="number"
                        min={1}
                        value={hardwareDepth}
                        onChange={(event) => setHardwareDepth(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Box Color
                      <select
                        value={boxColor}
                        onChange={(event) => setBoxColor(event.target.value as HardwareBoxColor)}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      >
                        {hardwareBoxColors.map((color) => (
                          <option key={color} value={color}>
                            {color}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs text-steel-700">
                      Trim Color
                      <select
                        value={trimColor}
                        onChange={(event) => setTrimColor(event.target.value as HardwareTrimColor)}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      >
                        {hardwareTrimColors.map((color) => (
                          <option key={color} value={color}>
                            {color}
                          </option>
                        ))}
                      </select>
                    </label>
                  </section>
                )}

                {activeTab === "shelves" && (
                  <section className="grid gap-3 md:grid-cols-2 border-t border-steel-100 pt-4">
                    <label className="text-xs text-steel-700">
                      Number of shelves
                      <input
                        type="number"
                        min={1}
                        value={shelfCount}
                        onChange={(event) => setShelfCount(Math.max(1, Number(event.target.value) || 1))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Width (cm)
                      <input
                        type="number"
                        min={1}
                        value={shelfWidth}
                        onChange={(event) => setShelfWidth(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Height (cm)
                      <input
                        type="number"
                        min={1}
                        value={shelfHeight}
                        onChange={(event) => setShelfHeight(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Depth (cm)
                      <input
                        type="number"
                        min={1}
                        value={shelfDepth}
                        onChange={(event) => setShelfDepth(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Wall thickness (cm)
                      <input
                        type="number"
                        min={0.5}
                        step={0.5}
                        value={shelfWallThickness}
                        onChange={(event) => setShelfWallThickness(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-xs text-steel-700">
                      Shelf thickness (cm)
                      <input
                        type="number"
                        min={0.5}
                        step={0.5}
                        value={shelfBoardThickness}
                        onChange={(event) => setShelfBoardThickness(Number(event.target.value))}
                        className="mt-1 w-full rounded-lg border border-steel-200 bg-white px-3 py-2 text-sm"
                      />
                    </label>
                  </section>
                )}

                <div className="flex gap-3 justify-end border-t border-steel-100 pt-4">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="rounded-xl border border-steel-300 px-4 py-2 text-sm font-medium text-steel-700 hover:bg-steel-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={onAdd}
                    className="rounded-xl bg-amberglass px-4 py-2 text-sm font-semibold text-[#3b2a16] hover:bg-[#f5b95a]"
                  >
                    {editingTemplateId ? "Save Changes" : "Add Template"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
