import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Home } from "lucide-react";
import { CabinetCard } from "@/components/CabinetCard";
import { HardwareCard } from "@/components/HardwareCard";
import { LayoutEditor } from "@/components/LayoutEditor";
import { ShelfCard } from "@/components/ShelfCard";
import type { HardwareBoxColor, HardwareTrimColor } from "@/models/Hardware";
import type { OperatorGender } from "@/models/Operator";
import { parseSnapshot } from "@/services/projectFileService";
import { runSimulation } from "@/simulation/engine";
import type { SimulationResult } from "@/simulation/types";
import { useAppStore } from "@/store/useAppStore";
import { formatDate } from "@/utils/date";

export function ProjectPage() {
  const [statusMessage, setStatusMessage] = useState("");
  const [projectSearch, setProjectSearch] = useState("");
  const [showAddProjectModal, setShowAddProjectModal] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [renameProjectName, setRenameProjectName] = useState("");
  const [activeProjectMenuId, setActiveProjectMenuId] = useState<string | null>(null);

  const [roomName, setRoomName] = useState("Main Room");
  const [roomWidth, setRoomWidth] = useState(1200);
  const [roomHeight, setRoomHeight] = useState(900);
  const [startX, setStartX] = useState(60);
  const [startY, setStartY] = useState(60);
  const [exitX, setExitX] = useState(1140);
  const [exitY, setExitY] = useState(60);

  const [cabinetName, setCabinetName] = useState("Cabinet");
  const [cabinetX, setCabinetX] = useState(120);
  const [cabinetY, setCabinetY] = useState(160);
  const [cabinetWidth, setCabinetWidth] = useState(120);
  const [cabinetHeight, setCabinetHeight] = useState(200);
  const [cabinetOpenTime, setCabinetOpenTime] = useState(6);
  const [cabinetMovable, setCabinetMovable] = useState(true);

  const [selectedCabinetForShelf, setSelectedCabinetForShelf] = useState("");
  const [shelfLevel, setShelfLevel] = useState(1);
  const [shelfHeightFromGround, setShelfHeightFromGround] = useState(40);
  const [requiresLadder, setRequiresLadder] = useState(false);

  const [selectedCabinetForHardware, setSelectedCabinetForHardware] = useState("");
  const [selectedShelfForHardware, setSelectedShelfForHardware] = useState("");
  const [hardwareName, setHardwareName] = useState("M3 Screws");
  const [hardwareSize, setHardwareSize] = useState(1);
  const [hardwareWeight, setHardwareWeight] = useState(1);
  const [hardwareQuantity, setHardwareQuantity] = useState(20);
  const [hardwareWidth, setHardwareWidth] = useState(20);
  const [hardwareHeight, setHardwareHeight] = useState(10);
  const [hardwareDepth, setHardwareDepth] = useState(30);
  const [hardwareBoxColor, setHardwareBoxColor] = useState<HardwareBoxColor>("blue");
  const [hardwareTrimColor, setHardwareTrimColor] = useState<HardwareTrimColor>("silver");

  const [selectedCabinetForSimulation, setSelectedCabinetForSimulation] = useState("");
  const [selectedShelfForSimulation, setSelectedShelfForSimulation] = useState("");
  const [selectedHardwareForSimulation, setSelectedHardwareForSimulation] = useState("");
  const [selectedOperatorId, setSelectedOperatorId] = useState<string | null>(null);
  const [retrievalQuantity, setRetrievalQuantity] = useState(1);
  const [simulationResult, setSimulationResult] = useState<SimulationResult | null>(null);

  const [operatorPopupOpen, setOperatorPopupOpen] = useState(false);
  const [operatorName, setOperatorName] = useState("Operator");
  const [operatorGender, setOperatorGender] = useState<OperatorGender>("other");
  const [operatorWalkingSpeed, setOperatorWalkingSpeed] = useState(1.2);
  const [operatorPickingSpeed, setOperatorPickingSpeed] = useState(3);
  const [pathDrawMode, setPathDrawMode] = useState(false);

  const {
    projects,
    selectedProjectId,
    workspaces,
    createProject,
    openProject,
    renameProject,
    deleteProject,
    updateRoomForProject,
    addCabinetToProject,
    addShelfToCabinet,
    addHardwareToShelf,
    moveCabinetInProject,
    addOperatorToProject,
    moveOperatorInProject,
    updateOperatorInProject,
    addOperatorPathPoint,
    clearOperatorPath,
    exportSnapshot,
    importSnapshot
  } = useAppStore();

  const allowedBoxColors: HardwareBoxColor[] = ["blue", "black", "silver", "white", "clear", "brown"];
  const allowedTrimColors: HardwareTrimColor[] = ["blue", "black", "silver"];

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId]
  );

  const selectedWorkspace = useMemo(
    () => (selectedProjectId ? workspaces[selectedProjectId] ?? null : null),
    [selectedProjectId, workspaces]
  );

  const workspaceRoom = selectedWorkspace?.room ?? {
    id: "room_fallback",
    name: "Main Room",
    width: 1200,
    height: 900,
    startPoint: { x: 60, y: 60 },
    exitPoint: { x: 1140, y: 60 }
  };

  const cabinets = Array.isArray(selectedWorkspace?.cabinets) ? selectedWorkspace.cabinets : [];
  const operators = Array.isArray(selectedWorkspace?.operators) ? selectedWorkspace.operators : [];

  const filteredProjects = useMemo(() => {
    const keyword = projectSearch.trim().toLowerCase();
    if (!keyword) {
      return projects;
    }
    return projects.filter((project) => project.name.toLowerCase().includes(keyword));
  }, [projects, projectSearch]);

  const shelvesForHardware = useMemo(() => {
    const cabinet = cabinets.find((item) => item.id === selectedCabinetForHardware);
    return cabinet?.shelves ?? [];
  }, [cabinets, selectedCabinetForHardware]);

  const shelvesForSimulation = useMemo(() => {
    const cabinet = cabinets.find((item) => item.id === selectedCabinetForSimulation);
    return cabinet?.shelves ?? [];
  }, [cabinets, selectedCabinetForSimulation]);

  const hardwareForSimulation = useMemo(() => {
    const shelf = shelvesForSimulation.find((item) => item.id === selectedShelfForSimulation);
    return shelf?.hardware ?? [];
  }, [shelvesForSimulation, selectedShelfForSimulation]);

  const selectedOperator = useMemo(
    () => operators.find((item) => item.id === selectedOperatorId) ?? null,
    [operators, selectedOperatorId]
  );

  useEffect(() => {
    if (!selectedWorkspace) {
      return;
    }

    setRoomName(workspaceRoom.name);
    setRoomWidth(workspaceRoom.width);
    setRoomHeight(workspaceRoom.height);
    setStartX(workspaceRoom.startPoint?.x ?? 0);
    setStartY(workspaceRoom.startPoint?.y ?? 0);
    setExitX(workspaceRoom.exitPoint?.x ?? workspaceRoom.width);
    setExitY(workspaceRoom.exitPoint?.y ?? 0);
  }, [selectedWorkspace, workspaceRoom]);

  useEffect(() => {
    if (cabinets.length === 0) {
      setSelectedCabinetForShelf("");
      setSelectedCabinetForHardware("");
      setSelectedCabinetForSimulation("");
      return;
    }

    if (!selectedCabinetForShelf || !cabinets.some((item) => item.id === selectedCabinetForShelf)) {
      setSelectedCabinetForShelf(cabinets[0].id);
    }
    if (!selectedCabinetForHardware || !cabinets.some((item) => item.id === selectedCabinetForHardware)) {
      setSelectedCabinetForHardware(cabinets[0].id);
    }
    if (!selectedCabinetForSimulation || !cabinets.some((item) => item.id === selectedCabinetForSimulation)) {
      setSelectedCabinetForSimulation(cabinets[0].id);
    }
  }, [cabinets, selectedCabinetForHardware, selectedCabinetForShelf, selectedCabinetForSimulation]);

  useEffect(() => {
    if (shelvesForHardware.length === 0) {
      setSelectedShelfForHardware("");
      return;
    }

    if (!shelvesForHardware.some((item) => item.id === selectedShelfForHardware)) {
      setSelectedShelfForHardware(shelvesForHardware[0].id);
    }
  }, [shelvesForHardware, selectedShelfForHardware]);

  useEffect(() => {
    if (shelvesForSimulation.length === 0) {
      setSelectedShelfForSimulation("");
      setSelectedHardwareForSimulation("");
      return;
    }

    if (!shelvesForSimulation.some((item) => item.id === selectedShelfForSimulation)) {
      setSelectedShelfForSimulation(shelvesForSimulation[0].id);
    }
  }, [shelvesForSimulation, selectedShelfForSimulation]);

  useEffect(() => {
    if (hardwareForSimulation.length === 0) {
      setSelectedHardwareForSimulation("");
      return;
    }

    if (!hardwareForSimulation.some((item) => item.id === selectedHardwareForSimulation)) {
      setSelectedHardwareForSimulation(hardwareForSimulation[0].id);
    }
  }, [hardwareForSimulation, selectedHardwareForSimulation]);

  useEffect(() => {
    if (!selectedOperator) {
      return;
    }

    setOperatorName(selectedOperator.name);
    setOperatorGender(selectedOperator.gender);
    setOperatorWalkingSpeed(selectedOperator.walkingSpeed);
    setOperatorPickingSpeed(selectedOperator.pickingSpeedSeconds);
  }, [selectedOperator]);

  const onCreateProject = () => {
    const name = newProjectName.trim();
    if (!name) {
      return;
    }

    createProject(name);
    setNewProjectName("");
    setShowAddProjectModal(false);
  };

  const onRenameProject = () => {
    if (!editingProjectId) {
      return;
    }
    const name = renameProjectName.trim();
    if (!name) {
      return;
    }

    renameProject(editingProjectId, name);
    setEditingProjectId(null);
    setRenameProjectName("");
  };

  const saveProjectFile = async () => {
    if (!window.desktopApp) {
      setStatusMessage("Desktop bridge unavailable. Run this in desktop mode to save project files.");
      return;
    }

    const snapshot = exportSnapshot();
    const result = await window.desktopApp.saveProjectFile(snapshot);

    if (result.canceled) {
      setStatusMessage("Save canceled.");
      return;
    }

    setStatusMessage(`Saved project data to ${result.filePath}`);
  };

  const openProjectFile = async () => {
    if (!window.desktopApp) {
      setStatusMessage("Desktop bridge unavailable. Run this in desktop mode to open project files.");
      return;
    }

    const result = await window.desktopApp.openProjectFile();

    if (result.canceled || !result.text) {
      setStatusMessage("Open canceled.");
      return;
    }

    try {
      const snapshot = parseSnapshot(result.text);
      importSnapshot(snapshot);
      setStatusMessage(`Opened project data from ${result.filePath}`);
    } catch {
      setStatusMessage("Failed to open file: invalid project file format.");
    }
  };

  const saveRoomSettings = () => {
    if (!selectedProjectId) {
      return;
    }

    updateRoomForProject(selectedProjectId, {
      name: roomName,
      width: roomWidth,
      height: roomHeight,
      startPoint: { x: startX, y: startY },
      exitPoint: { x: exitX, y: exitY }
    });
    setStatusMessage("Room settings updated.");
  };

  const addCabinet = () => {
    if (!selectedProjectId) {
      return;
    }

    addCabinetToProject(selectedProjectId, {
      name: cabinetName,
      x: cabinetX,
      y: cabinetY,
      width: cabinetWidth,
      height: cabinetHeight,
      movable: cabinetMovable,
      openTimeSeconds: cabinetOpenTime
    });
    setStatusMessage("Cabinet added.");
  };

  const addShelf = () => {
    if (!selectedProjectId || !selectedCabinetForShelf) {
      return;
    }

    addShelfToCabinet(selectedProjectId, selectedCabinetForShelf, {
      level: shelfLevel,
      heightFromGround: shelfHeightFromGround,
      requiresLadder
    });
    setStatusMessage("Shelf added.");
  };

  const addHardware = () => {
    if (!selectedProjectId || !selectedCabinetForHardware || !selectedShelfForHardware) {
      return;
    }

    addHardwareToShelf(selectedProjectId, selectedCabinetForHardware, selectedShelfForHardware, {
      name: hardwareName,
      size: hardwareSize,
      weight: hardwareWeight,
      quantity: hardwareQuantity,
      dimension: {
        widthCm: hardwareWidth,
        heightCm: hardwareHeight,
        depthCm: hardwareDepth
      },
      boxColor: hardwareBoxColor,
      trimColor: hardwareTrimColor
    });
    setStatusMessage("Hardware added.");
  };

  const addOperator = () => {
    if (!selectedProjectId) {
      return;
    }

    addOperatorToProject(selectedProjectId, {
      name: `Operator ${operators.length + 1}`,
      x: 220,
      y: 240,
      gender: "other",
      walkingSpeed: 1.2,
      pickingSpeedSeconds: 3
    });
    setStatusMessage("Operator added to workspace.");
  };

  const saveOperatorSettings = () => {
    if (!selectedProjectId || !selectedOperatorId) {
      return;
    }

    updateOperatorInProject(selectedProjectId, selectedOperatorId, {
      name: operatorName,
      gender: operatorGender,
      walkingSpeed: operatorWalkingSpeed,
      pickingSpeedSeconds: operatorPickingSpeed
    });

    setOperatorPopupOpen(false);
    setStatusMessage("Operator settings updated.");
  };

  const runRetrieval = () => {
    if (!selectedProjectId) {
      return;
    }

    if (!selectedCabinetForSimulation || !selectedShelfForSimulation || !selectedHardwareForSimulation) {
      setStatusMessage("Select cabinet, shelf, and hardware before simulation.");
      return;
    }

    const operator = operators.find((item) => item.id === selectedOperatorId);
    const result = runSimulation({
      request: {
        projectId: selectedProjectId,
        cabinetId: selectedCabinetForSimulation,
        shelfId: selectedShelfForSimulation,
        hardwareId: selectedHardwareForSimulation,
        quantity: retrievalQuantity
      },
      room: {
        ...workspaceRoom,
        startPoint: { x: startX, y: startY },
        exitPoint: { x: exitX, y: exitY }
      },
      cabinets,
      handler: {
        id: operator?.id ?? "handler",
        name: operator?.name ?? "Default",
        walkingSpeed: operator?.walkingSpeed ?? 1.2,
        ladderClimbSpeed: 0.7,
        hardwarePickSeconds: operator?.pickingSpeedSeconds ?? 3
      }
    });

    setSimulationResult(result);
    setStatusMessage(result.message);
  };

  return (
    <main className="min-h-screen p-6 md:p-10 bg-[#e9e9e6]">
      <section className="mx-auto flex max-w-7xl flex-col gap-6 rounded-3xl border-2 border-sdv-darkwood bg-sdv-lightwood p-6 md:p-8" style={{boxShadow: '6px 6px 0 rgba(0, 0, 0, 0.3)'}}>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-pixel text-2xl text-sdv-darkgrass">Project Editor</h1>
            <p className="mt-1 text-sm text-sdv-darkwood font-body">Open project, place elements on a 10 x 10 cm grid, and run retrieval simulation.</p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={openProjectFile} className="rounded-xl border-2 border-sdv-darkwood px-4 py-2 text-sm text-sdv-darkwood font-body" style={{backgroundColor: '#9fe7cb', boxShadow: '2px 2px 0 rgba(0, 0, 0, 0.2)'}}>Open File</button>
            <button type="button" onClick={saveProjectFile} className="rounded-xl border-2 border-sdv-darkwood px-4 py-2 text-sm text-sdv-darkwood font-body" style={{backgroundColor: '#e4b83e', boxShadow: '2px 2px 0 rgba(0, 0, 0, 0.2)'}}>Save File</button>
            <Link to="/" className="link-button inline-flex items-center gap-2 rounded-xl border-2 border-sdv-darkwood px-4 py-2 text-sm text-sdv-darkwood hover:bg-sdv-lightgrass font-body" style={{backgroundColor: '#9fe7cb', boxShadow: '2px 2px 0 rgba(0, 0, 0, 0.2)'}}><Home size={16} />Back to Home</Link>
          </div>
        </header>

        <section className="rounded-2xl border-2 border-sdv-darkwood bg-sdv-grass p-5" style={{boxShadow: '4px 4px 0 rgba(0, 0, 0, 0.2)'}}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={() => setShowAddProjectModal(true)} className="rounded-xl bg-steel-700 px-4 py-2 text-sm font-medium text-white hover:bg-steel-800">Add New Project</button>
            <input
              value={projectSearch}
              onChange={(event) => setProjectSearch(event.target.value)}
              placeholder="Search project..."
              className="w-full max-w-xs rounded-xl border border-steel-200 px-3 py-2 text-sm outline-none focus:border-steel-400"
            />
          </div>

          <div className="mt-4 grid gap-3">
            {filteredProjects.length === 0 && (
              <p className="rounded-xl border border-dashed border-steel-300 p-4 text-sm text-steel-600">No matching projects.</p>
            )}

            {filteredProjects.map((project) => {
              const selected = project.id === selectedProjectId;
              return (
                <article
                  key={project.id}
                  onClick={() => openProject(project.id)}
                  className={`cursor-pointer rounded-xl border p-4 ${selected ? "border-steel-400 bg-steel-50" : "border-steel-100 bg-white"}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-heading text-lg text-steel-900">{project.name}</h3>
                      <p className="text-xs text-steel-600">Created: {formatDate(new Date(project.createdDate))}</p>
                    </div>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setActiveProjectMenuId(activeProjectMenuId === project.id ? null : project.id);
                        }}
                        className="rounded-lg border border-steel-300 px-3 py-1 text-xs text-steel-700 hover:bg-steel-100"
                      >
                        Edit Project
                      </button>
                      {activeProjectMenuId === project.id && (
                        <div className="absolute right-0 top-9 z-10 min-w-[150px] rounded-lg border border-steel-200 bg-white p-1 shadow-lg">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setEditingProjectId(project.id);
                              setRenameProjectName(project.name);
                              setActiveProjectMenuId(null);
                            }}
                            className="block w-full rounded-md px-3 py-2 text-left text-xs text-steel-700 hover:bg-steel-100"
                          >
                            Rename Project
                          </button>
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              deleteProject(project.id);
                              setActiveProjectMenuId(null);
                            }}
                            className="block w-full rounded-md px-3 py-2 text-left text-xs text-red-700 hover:bg-red-50"
                          >
                            Delete Project
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {!selectedProject && (
          <section className="rounded-2xl border border-dashed border-steel-300 bg-white/70 p-6 text-steel-700">
            Select a project from above to open simulation workspace.
          </section>
        )}

        {selectedProject && selectedWorkspace && (
          <>
            <section className="rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-heading text-xl text-steel-900">Simulation Workspace</h2>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={addOperator} className="rounded-lg border border-steel-300 px-3 py-1 text-xs text-steel-700 hover:bg-steel-100">Add Operator</button>
                  <button
                    type="button"
                    onClick={() => setPathDrawMode((value) => !value)}
                    className={`rounded-lg border px-3 py-1 text-xs ${pathDrawMode ? "border-amber-400 bg-amber-50 text-amber-800" : "border-steel-300 text-steel-700 hover:bg-steel-100"}`}
                  >
                    {pathDrawMode ? "Path Tool: ON" : "Path Tool: OFF"}
                  </button>
                  {selectedOperatorId && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!selectedProjectId || !selectedOperatorId) return;
                        clearOperatorPath(selectedProjectId, selectedOperatorId);
                      }}
                      className="rounded-lg border border-red-300 px-3 py-1 text-xs text-red-700 hover:bg-red-50"
                    >
                      Clear Path
                    </button>
                  )}
                </div>
              </div>
              <p className="mb-2 text-xs text-steel-600">Grid scale: each square is 10 cm x 10 cm. Use mouse wheel or controls to zoom. Drag cabinets/operators on the grid.</p>
              <LayoutEditor
                cabinets={cabinets}
                operators={operators}
                walls={selectedWorkspace.walls}
                walkPaths={selectedWorkspace.walkPaths}
                workspaceScale={selectedWorkspace.scale}
                toolMode={pathDrawMode ? "operatorPath" : "pointer"}
                selectedOperatorId={selectedOperatorId}
                onCabinetMove={(cabinetId, x, y) => {
                  if (!selectedProjectId) return;
                  moveCabinetInProject(selectedProjectId, cabinetId, { x, y });
                }}
                onOperatorMove={(operatorId, x, y) => {
                  if (!selectedProjectId) return;
                  moveOperatorInProject(selectedProjectId, operatorId, { x, y });
                }}
                onOperatorSelect={(operatorId) => {
                  setSelectedOperatorId(operatorId);
                  setOperatorPopupOpen(true);
                }}
                onAddPathPoint={(operatorId, x, y) => {
                  if (!selectedProjectId) return;
                  addOperatorPathPoint(selectedProjectId, operatorId, { x, y });
                }}
              />
            </section>

            <section className="grid gap-6 rounded-2xl border border-steel-100 bg-white p-5 shadow-panel lg:grid-cols-2">
              <article className="space-y-3">
                <h3 className="font-heading text-lg text-steel-900">Room</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-xs text-steel-700">Room Name<input value={roomName} onChange={(event) => setRoomName(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Width (cm)<input type="number" value={roomWidth} onChange={(event) => setRoomWidth(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Height (cm)<input type="number" value={roomHeight} onChange={(event) => setRoomHeight(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Start X<input type="number" value={startX} onChange={(event) => setStartX(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Start Y<input type="number" value={startY} onChange={(event) => setStartY(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Exit X<input type="number" value={exitX} onChange={(event) => setExitX(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Exit Y<input type="number" value={exitY} onChange={(event) => setExitY(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                </div>
                <button type="button" onClick={saveRoomSettings} className="rounded-xl bg-steel-700 px-4 py-2 text-sm font-medium text-white hover:bg-steel-800">Save Room</button>

                <h3 className="pt-2 font-heading text-lg text-steel-900">Add Cabinet</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-xs text-steel-700">Name<input value={cabinetName} onChange={(event) => setCabinetName(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">X<input type="number" value={cabinetX} onChange={(event) => setCabinetX(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Y<input type="number" value={cabinetY} onChange={(event) => setCabinetY(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Width<input type="number" value={cabinetWidth} onChange={(event) => setCabinetWidth(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Height<input type="number" value={cabinetHeight} onChange={(event) => setCabinetHeight(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Open Time(s)<input type="number" value={cabinetOpenTime} onChange={(event) => setCabinetOpenTime(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                </div>
                <label className="inline-flex items-center gap-2 text-sm text-steel-700"><input type="checkbox" checked={cabinetMovable} onChange={(event) => setCabinetMovable(event.target.checked)} /> Movable</label>
                <button type="button" onClick={addCabinet} className="rounded-xl border border-steel-300 px-4 py-2 text-sm text-steel-700 hover:bg-steel-100">Add Cabinet</button>
              </article>

              <article className="space-y-3">
                <h3 className="font-heading text-lg text-steel-900">Add Shelf and Hardware</h3>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-xs text-steel-700">Cabinet<select value={selectedCabinetForShelf} onChange={(event) => setSelectedCabinetForShelf(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{cabinets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                  <label className="text-xs text-steel-700">Level<input type="number" value={shelfLevel} onChange={(event) => setShelfLevel(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Height From Ground<input type="number" value={shelfHeightFromGround} onChange={(event) => setShelfHeightFromGround(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                </div>
                <label className="inline-flex items-center gap-2 text-sm text-steel-700"><input type="checkbox" checked={requiresLadder} onChange={(event) => setRequiresLadder(event.target.checked)} /> Requires Ladder</label>
                <button type="button" onClick={addShelf} className="rounded-xl border border-steel-300 px-4 py-2 text-sm text-steel-700 hover:bg-steel-100">Add Shelf</button>

                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-xs text-steel-700">Cabinet<select value={selectedCabinetForHardware} onChange={(event) => setSelectedCabinetForHardware(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{cabinets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                  <label className="text-xs text-steel-700">Shelf<select value={selectedShelfForHardware} onChange={(event) => setSelectedShelfForHardware(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{shelvesForHardware.map((item) => <option key={item.id} value={item.id}>Level {item.level}</option>)}</select></label>
                  <label className="text-xs text-steel-700">Hardware Name<input value={hardwareName} onChange={(event) => setHardwareName(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Size<input type="number" value={hardwareSize} onChange={(event) => setHardwareSize(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Weight<input type="number" value={hardwareWeight} onChange={(event) => setHardwareWeight(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Quantity<input type="number" value={hardwareQuantity} onChange={(event) => setHardwareQuantity(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Width<input type="number" value={hardwareWidth} onChange={(event) => setHardwareWidth(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Height<input type="number" value={hardwareHeight} onChange={(event) => setHardwareHeight(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Depth<input type="number" value={hardwareDepth} onChange={(event) => setHardwareDepth(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                  <label className="text-xs text-steel-700">Box Color<select value={hardwareBoxColor} onChange={(event) => setHardwareBoxColor(event.target.value as HardwareBoxColor)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{allowedBoxColors.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
                  <label className="text-xs text-steel-700">Trim Color<select value={hardwareTrimColor} onChange={(event) => setHardwareTrimColor(event.target.value as HardwareTrimColor)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{allowedTrimColors.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
                </div>
                <button type="button" onClick={addHardware} className="rounded-xl border border-steel-300 px-4 py-2 text-sm text-steel-700 hover:bg-steel-100">Add Hardware</button>
              </article>
            </section>

            <section className="rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
              <h3 className="font-heading text-lg text-steel-900">Retrieval Simulation</h3>
              <div className="mt-3 grid gap-3 md:grid-cols-4">
                <label className="text-xs text-steel-700">Cabinet<select value={selectedCabinetForSimulation} onChange={(event) => setSelectedCabinetForSimulation(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{cabinets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label className="text-xs text-steel-700">Shelf<select value={selectedShelfForSimulation} onChange={(event) => setSelectedShelfForSimulation(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{shelvesForSimulation.map((item) => <option key={item.id} value={item.id}>Level {item.level}</option>)}</select></label>
                <label className="text-xs text-steel-700">Hardware<select value={selectedHardwareForSimulation} onChange={(event) => setSelectedHardwareForSimulation(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{hardwareForSimulation.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                <label className="text-xs text-steel-700">Operator<select value={selectedOperatorId ?? ""} onChange={(event) => setSelectedOperatorId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">{operators.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              </div>
              <div className="mt-3 flex items-end gap-3">
                <label className="text-xs text-steel-700">Quantity<input type="number" min={1} value={retrievalQuantity} onChange={(event) => setRetrievalQuantity(Number(event.target.value))} className="mt-1 w-28 rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
                <button type="button" onClick={runRetrieval} className="rounded-xl bg-amberglass px-4 py-2 text-sm font-semibold text-[#3b2a16] hover:bg-[#f5b95a]">Run Simulation</button>
              </div>
              {simulationResult && (
                <div className="mt-3 rounded-xl border border-steel-100 bg-steel-50 p-4 text-sm text-steel-800">
                  <p className="font-semibold">{simulationResult.message}</p>
                  <p>Distance: {simulationResult.metrics.travelDistanceMeters} m</p>
                  <p>Total Time: {simulationResult.metrics.totalRetrievalTimeSeconds} sec</p>
                  <p>Walking Time: {simulationResult.metrics.walkingTimeSeconds} sec</p>
                  <p>Pick Time: {simulationResult.metrics.hardwarePickTimeSeconds} sec</p>
                  <p>Storage Utilization: {simulationResult.metrics.storageUtilizationPercent}%</p>
                </div>
              )}
            </section>

            <section className="grid gap-6 rounded-2xl border border-steel-100 bg-white p-5 shadow-panel lg:grid-cols-3">
              <article>
                <h3 className="mb-3 font-heading text-lg text-steel-900">Cabinets</h3>
                <div className="space-y-3">
                  {cabinets.map((cabinet) => <CabinetCard key={cabinet.id} cabinet={cabinet} />)}
                  {cabinets.length === 0 && <p className="text-sm text-steel-600">No cabinets yet.</p>}
                </div>
              </article>
              <article>
                <h3 className="mb-3 font-heading text-lg text-steel-900">Shelves</h3>
                <div className="space-y-3">
                  {cabinets.flatMap((cabinet) => cabinet.shelves).map((shelf) => <ShelfCard key={shelf.id} shelf={shelf} />)}
                  {cabinets.flatMap((cabinet) => cabinet.shelves).length === 0 && <p className="text-sm text-steel-600">No shelves yet.</p>}
                </div>
              </article>
              <article>
                <h3 className="mb-3 font-heading text-lg text-steel-900">Hardware</h3>
                <div className="space-y-3">
                  {cabinets.flatMap((cabinet) => cabinet.shelves).flatMap((shelf) => shelf.hardware).map((hardware) => <HardwareCard key={hardware.id} hardware={hardware} />)}
                  {cabinets.flatMap((cabinet) => cabinet.shelves).flatMap((shelf) => shelf.hardware).length === 0 && <p className="text-sm text-steel-600">No hardware yet.</p>}
                </div>
              </article>
            </section>
          </>
        )}
      </section>

      {showAddProjectModal && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Add New Project</h3>
            <input
              value={newProjectName}
              onChange={(event) => setNewProjectName(event.target.value)}
              placeholder="Project name"
              className="mt-3 w-full rounded-xl border border-steel-200 px-3 py-2 text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddProjectModal(false)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Cancel</button>
              <button type="button" onClick={onCreateProject} className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white">Create</button>
            </div>
          </div>
        </div>
      )}

      {editingProjectId && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Rename Project</h3>
            <input
              value={renameProjectName}
              onChange={(event) => setRenameProjectName(event.target.value)}
              placeholder="Project name"
              className="mt-3 w-full rounded-xl border border-steel-200 px-3 py-2 text-sm"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setEditingProjectId(null)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Cancel</button>
              <button type="button" onClick={onRenameProject} className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white">Save</button>
            </div>
          </div>
        </div>
      )}

      {operatorPopupOpen && selectedOperator && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Operator Parameter Setting</h3>
            <div className="mt-3 grid gap-3">
              <label className="text-xs text-steel-700">Name<input value={operatorName} onChange={(event) => setOperatorName(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
              <label className="text-xs text-steel-700">Gender<select value={operatorGender} onChange={(event) => setOperatorGender(event.target.value as OperatorGender)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm"><option value="male">male</option><option value="female">female</option><option value="other">other</option></select></label>
              <label className="text-xs text-steel-700">Walking Speed (m/s)<input type="number" step={0.1} value={operatorWalkingSpeed} onChange={(event) => setOperatorWalkingSpeed(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
              <label className="text-xs text-steel-700">Picking Speed (sec/item)<input type="number" step={0.1} value={operatorPickingSpeed} onChange={(event) => setOperatorPickingSpeed(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" /></label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setOperatorPopupOpen(false)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Close</button>
              <button type="button" onClick={saveOperatorSettings} className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white">Save</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
