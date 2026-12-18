import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Footprints, Home, Move, MousePointer2, PackagePlus, Redo2, Ruler, Save, UserPlus, X, SquareDashedMousePointer, Undo2 } from "lucide-react";
import {
  LayoutEditor,
  WORLD_CENTER_MM,
  type WorkspaceMode,
  type WorkspaceSelection,
  type WorkspaceToolMode
} from "@/components/LayoutEditor";
import { HardwareCasePreview } from "@/components/HardwareCasePreview";
import { ShelfPreview } from "@/components/ShelfPreview";
import type { OperatorGender } from "@/models/Operator";
import type { ShelfFacing } from "@/models/Shelf";
import type { Cabinet } from "@/models/Cabinet";
import type { TaskSet, TaskSetMode } from "@/models/Task";
import { DEFAULT_SCAN_SECONDS_PER_HARDWARE } from "@/models/Task";
import type { WorkspacePoint } from "@/models/Wall";
import { DEFAULT_WORKSPACE_SCALE } from "@/models/WorkspaceScale";
import { runSimulation } from "@/simulation/engine";
import { calculateWalkRoute } from "@/simulation/navigation";
import type { SimulationMetrics, SimulationResult } from "@/simulation/types";
import { useAppStore } from "@/store/useAppStore";
import { distancePx } from "@/utils/scale";

interface IconToolButtonProps {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
}

function IconToolButton({ icon, label, onClick, disabled, active }: IconToolButtonProps) {
  const [showTip, setShowTip] = useState(false);
  const timerRef = useRef<number | null>(null);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  return (
    <div
      className="relative inline-flex"
      onMouseEnter={() => {
        clearTimer();
        timerRef.current = window.setTimeout(() => setShowTip(true), 1500);
      }}
      onMouseLeave={() => {
        clearTimer();
        setShowTip(false);
      }}
    >
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        className={`toolbar-tool rounded-xl border p-2 disabled:cursor-not-allowed disabled:opacity-50 ${
          active
            ? "toolbar-tool-active"
            : "border-steel-300 text-steel-700"
        }`}
      >
        {icon}
      </button>
      {showTip && (
        <span className="pointer-events-none absolute left-1/2 top-full z-30 mt-1 -translate-x-1/2 whitespace-nowrap rounded bg-black/80 px-2 py-1 text-[11px] text-white">
          {label}
        </span>
      )}
    </div>
  );
}

interface TaskRunRecord {
  stepLabel: string;
  result: SimulationResult;
  /** Seconds from the start of the run, used to place the record on the clock. */
  startSeconds: number;
  endSeconds: number;
}

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  return [Math.floor(safe / 3600), Math.floor((safe % 3600) / 60), safe % 60]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

function formatDurationWithSeconds(totalSeconds: number): string {
  return `${formatDuration(totalSeconds)} (${totalSeconds.toFixed(2)} s)`;
}

function parseClockToSeconds(clock: string): number {
  const [hours = "0", minutes = "0"] = clock.split(":");
  return (Number(hours) || 0) * 3600 + (Number(minutes) || 0) * 60;
}

function formatClock(startClock: string, offsetSeconds: number): string {
  const total = parseClockToSeconds(startClock) + Math.max(0, offsetSeconds);
  const dayOffset = Math.floor(total / 86400);
  const label = formatDuration(total % 86400);
  return dayOffset > 0 ? `${label} +${dayOffset}d` : label;
}

const zeroMetrics: SimulationMetrics = {
  travelDistanceMeters: 0,
  travelTimeSeconds: 0,
  walkingTimeSeconds: 0,
  cabinetOpeningTimeSeconds: 0,
  ladderClimbTimeSeconds: 0,
  hardwarePickTimeSeconds: 0,
  scanTimeSeconds: 0,
  cabinetMovementCount: 0,
  ladderUsageCount: 0,
  totalRetrievalTimeSeconds: 0,
  averageRetrievalTimeSeconds: 0,
  storageUtilizationPercent: 0,
  cabinetUtilizationPercent: 0,
  shelfUtilizationPercent: 0
};

function routeLengthMm(route: WorkspacePoint[]): number {
  return route.slice(1).reduce((sum, point, index) => sum + distancePx(route[index], point), 0);
}

/** Operators can only reach a unit from the side it faces, so stand off that edge. */
function accessPointFor(cabinet: Cabinet): WorkspacePoint {
  const facing = cabinet.facing ?? "south";
  const turned = facing === "east" || facing === "west";
  const widthMm = turned ? cabinet.height : cabinet.width;
  const depthMm = turned ? cabinet.width : cabinet.height;
  const centerX = cabinet.x + widthMm / 2;
  const centerY = cabinet.y + depthMm / 2;
  const clearanceMm = 700;

  switch (facing) {
    case "north":
      return { x: Math.round(centerX), y: Math.round(cabinet.y - clearanceMm) };
    case "east":
      return { x: Math.round(cabinet.x + widthMm + clearanceMm), y: Math.round(centerY) };
    case "west":
      return { x: Math.round(cabinet.x - clearanceMm), y: Math.round(centerY) };
    default:
      return { x: Math.round(centerX), y: Math.round(cabinet.y + depthMm + clearanceMm) };
  }
}

export function ProjectWorkspacePage() {
  const { projectId = "" } = useParams();
  const navigate = useNavigate();
  const [workspaceView, setWorkspaceView] = useState<"layout" | "task" | "simulation" | "result">("layout");
  const [statusMessage, setStatusMessage] = useState("");
  const [toolMode, setToolMode] = useState<WorkspaceToolMode>("pointer");
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("build");
  const [selectedEntity, setSelectedEntity] = useState<WorkspaceSelection>(null);
  const [selectedEntities, setSelectedEntities] = useState<WorkspaceSelection[]>([]);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [gridSizeMm, setGridSizeMm] = useState(100);
  const [cursorPoint, setCursorPoint] = useState<WorkspacePoint | null>(null);
  const [snapIndicator, setSnapIndicator] = useState<WorkspacePoint | null>(null);
  const [simulationPaused, setSimulationPaused] = useState(false);
  const [simulationBusy, setSimulationBusy] = useState(false);
  const simulationPausedRef = useRef(false);
  const [simulationSpeed, setSimulationSpeed] = useState(8);
  const simulationSpeedRef = useRef(8);
  const [simulationStartClock, setSimulationStartClock] = useState("08:00");
  const [walkPathWidthMm, setWalkPathWidthMm] = useState(900);
  const [wallStartPoint, setWallStartPoint] = useState<WorkspacePoint | null>(null);
  const [walkPathStartPoint, setWalkPathStartPoint] = useState<WorkspacePoint | null>(null);
  const [wallDraft, setWallDraft] = useState<{ start: WorkspacePoint; end: WorkspacePoint } | null>(null);
  const [wallLengthInputM, setWallLengthInputM] = useState(1);
  const [selectedOperatorId, setSelectedOperatorId] = useState<string | null>(null);
  const [operatorPopupOpen, setOperatorPopupOpen] = useState(false);
  const [resultModalOpen, setResultModalOpen] = useState(false);
  const [validationModalOpen, setValidationModalOpen] = useState(false);
  const [validationIssues, setValidationIssues] = useState<string[]>([]);
  const [runRecords, setRunRecords] = useState<TaskRunRecord[]>([]);
  const [newSetModalOpen, setNewSetModalOpen] = useState(false);
  const [openSetId, setOpenSetId] = useState<string | null>(null);
  const [newSetName, setNewSetName] = useState("");
  const [newSetMode, setNewSetMode] = useState<TaskSetMode>("retrieve");
  const [newSetScanSeconds, setNewSetScanSeconds] = useState(DEFAULT_SCAN_SECONDS_PER_HARDWARE);
  const [elementPanelOpen, setElementPanelOpen] = useState(false);
  const [elementTab, setElementTab] = useState<"hardware" | "shelves" | "stations">("hardware");
  const [shelfDialogId, setShelfDialogId] = useState<string | null>(null);
  const [shelfNameInput, setShelfNameInput] = useState("");
  const [shelfFacingInput, setShelfFacingInput] = useState<ShelfFacing>("south");

  const [operatorName, setOperatorName] = useState("Operator");
  const [operatorGender, setOperatorGender] = useState<OperatorGender>("other");
  const [operatorWalkingSpeed, setOperatorWalkingSpeed] = useState(1.2);
  const [operatorPickingSpeed, setOperatorPickingSpeed] = useState(3);

  const [selectedCabinetForHardwareDrop, setSelectedCabinetForHardwareDrop] = useState("");
  const [selectedShelfForHardwareDrop, setSelectedShelfForHardwareDrop] = useState("");

  const [taskOperatorId, setTaskOperatorId] = useState("");
  const [taskCabinetId, setTaskCabinetId] = useState("");
  const [taskShelfId, setTaskShelfId] = useState("");
  const [taskHardwareId, setTaskHardwareId] = useState("");
  const [taskOfficeStationId, setTaskOfficeStationId] = useState("");
  const [taskPassboxStationId, setTaskPassboxStationId] = useState("");

  const {
    projects,
    selectedProjectId,
    workspaces,
    templates,
    openProject,
    moveCabinetInProject,
    deleteCabinetFromProject,
    addOperatorToProject,
    moveOperatorInProject,
    moveOfficeTableInProject,
    deleteOfficeTableFromProject,
    movePassboxInProject,
    deletePassboxFromProject,
    updateOperatorInProject,
    deleteOperatorFromProject,
    addOperatorPathPoint,
    addWallToProject,
    moveWallInProject,
    deleteWallFromProject,
    addWalkPathToProject,
    deleteWalkPathFromProject,
    assignOperatorNavigation,
    setOperatorCurrentPosition,
    setOperatorCarryingState,
    placeCabinetFromTemplate,
    placeShelfFromTemplate,
    placeHardwareCaseFromTemplate,
    addHardwareToShelf,
    updateCabinetInProject,
    addOfficeTableToProject,
    addPassboxToProject,
    addTaskSet,
    updateTaskSet,
    deleteTaskSet,
    clearTaskSets,
    addTaskSetItem,
    deleteTaskSetItem,
    exportSnapshot,
    undoLastAction,
    redoLastAction
  } = useAppStore();

  useEffect(() => {
    if (!projectId) {
      return;
    }

    if (selectedProjectId !== projectId) {
      openProject(projectId);
    }
  }, [openProject, projectId, selectedProjectId]);

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === projectId) ?? null,
    [projectId, projects]
  );
  const selectedWorkspace = useMemo(
    () => (projectId ? workspaces[projectId] ?? null : null),
    [projectId, workspaces]
  );

  const cabinets = selectedWorkspace?.cabinets ?? [];
  const officeTables = selectedWorkspace?.officeTables ?? [];
  const passboxes = selectedWorkspace?.passboxes ?? [];
  const operators = selectedWorkspace?.operators ?? [];
  const walls = selectedWorkspace?.walls ?? [];
  const walkPaths = selectedWorkspace?.walkPaths ?? [];
  const workspaceScale = selectedWorkspace?.scale;
  const activeScale = workspaceScale ?? DEFAULT_WORKSPACE_SCALE;
  const taskSteps = [...(selectedWorkspace?.taskPlan.steps ?? [])].sort((a, b) => a.sequence - b.sequence);
  const taskSets = [...(selectedWorkspace?.taskPlan.sets ?? [])].sort((a, b) => a.sequence - b.sequence);
  const activeSet = taskSets.find((item) => item.id === openSetId) ?? null;

  const shelvesForDrop = useMemo(() => {
    const cabinet = cabinets.find((item) => item.id === selectedCabinetForHardwareDrop);
    return cabinet?.shelves ?? [];
  }, [cabinets, selectedCabinetForHardwareDrop]);

  const taskShelves = useMemo(() => {
    const cabinet = cabinets.find((item) => item.id === taskCabinetId);
    return cabinet?.shelves ?? [];
  }, [cabinets, taskCabinetId]);

  const taskHardwareList = useMemo(() => {
    const shelf = taskShelves.find((item) => item.id === taskShelfId);
    return shelf?.hardware ?? [];
  }, [taskShelfId, taskShelves]);

  const stationOptions = useMemo(
    () => [
      ...officeTables.map((table) => ({
        id: `office:${table.id}`,
        name: table.name,
        point: { x: Math.round(table.x + table.widthMm / 2), y: Math.round(table.y + table.lengthMm / 2) }
      })),
      ...passboxes.map((passbox) => ({
        id: `passbox:${passbox.id}`,
        name: passbox.name,
        point: { x: Math.round(passbox.x + passbox.widthMm / 2), y: Math.round(passbox.y + passbox.lengthMm / 2) }
      }))
    ],
    [officeTables, passboxes]
  );

  const officeStationOptions = useMemo(
    () => stationOptions.filter((station) => station.id.startsWith("office:")),
    [stationOptions]
  );
  const passboxStationOptions = useMemo(
    () => stationOptions.filter((station) => station.id.startsWith("passbox:")),
    [stationOptions]
  );

  const getStationPoint = (stationId?: string) => {
    if (!stationId) {
      return undefined;
    }
    return stationOptions.find((station) => station.id === stationId)?.point;
  };

  const getStationName = (stationId?: string) =>
    stationOptions.find((station) => station.id === stationId)?.name ?? "Missing station";

  useEffect(() => {
    if (operators.length > 0 && !operators.some((item) => item.id === taskOperatorId)) {
      setTaskOperatorId(operators[0].id);
    }
  }, [operators, taskOperatorId]);

  useEffect(() => {
    if (cabinets.length > 0 && !cabinets.some((item) => item.id === taskCabinetId)) {
      setTaskCabinetId(cabinets[0].id);
    }
  }, [cabinets, taskCabinetId]);

  useEffect(() => {
    if (taskShelves.length > 0 && !taskShelves.some((item) => item.id === taskShelfId)) {
      setTaskShelfId(taskShelves[0].id);
    }
  }, [taskShelfId, taskShelves]);

  useEffect(() => {
    if (taskHardwareList.length > 0 && !taskHardwareList.some((item) => item.id === taskHardwareId)) {
      setTaskHardwareId(taskHardwareList[0].id);
    }
  }, [taskHardwareId, taskHardwareList]);

  useEffect(() => {
    if (!officeStationOptions.some((station) => station.id === taskOfficeStationId)) {
      setTaskOfficeStationId(officeStationOptions[0]?.id ?? "");
    }
  }, [officeStationOptions, taskOfficeStationId]);

  useEffect(() => {
    if (!passboxStationOptions.some((station) => station.id === taskPassboxStationId)) {
      setTaskPassboxStationId(passboxStationOptions[0]?.id ?? "");
    }
  }, [passboxStationOptions, taskPassboxStationId]);

  const createTaskSet = () => {
    if (!projectId || !taskOperatorId || !taskOfficeStationId || !taskPassboxStationId) {
      setStatusMessage("A set needs an operator, an office table and a passbox.");
      return;
    }

    const setId = addTaskSet(projectId, {
      name: newSetName.trim() || `${newSetMode === "retrieve" ? "Retrieve" : "Return"} Set ${taskSets.length + 1}`,
      mode: newSetMode,
      operatorId: taskOperatorId,
      officeStationId: taskOfficeStationId,
      passboxStationId: taskPassboxStationId,
      scanSecondsPerHardware: Math.max(0, newSetScanSeconds)
    });

    setNewSetName("");
    setNewSetModalOpen(false);
    setOpenSetId(setId);
  };

  const addHardwareToActiveSet = () => {
    if (!projectId || !activeSet || !taskCabinetId || !taskShelfId || !taskHardwareId) {
      return;
    }

    addTaskSetItem(projectId, activeSet.id, {
      cabinetId: taskCabinetId,
      shelfId: taskShelfId,
      hardwareId: taskHardwareId
    });
  };

  const selectedOperator = useMemo(
    () => operators.find((item) => item.id === selectedOperatorId) ?? null,
    [operators, selectedOperatorId]
  );

  const selectedEntityDetails = useMemo(() => {
    if (!selectedEntity) {
      return null;
    }

    const meters = (mm: number) => `${(mm / 1000).toFixed(2)} m`;

    if (selectedEntity.kind === "cabinet") {
      const cabinet = cabinets.find((item) => item.id === selectedEntity.id);
      if (!cabinet) return null;
      const isShelf = cabinet.storageType === "shelf";
      return {
        kindLabel: isShelf ? "Shelving unit" : "Cabinet",
        title: cabinet.name,
        rows: [
          { label: "Width", value: meters(cabinet.width) },
          { label: "Depth", value: meters(cabinet.height) },
          { label: "Height", value: cabinet.unitHeightMm ? meters(cabinet.unitHeightMm) : "-" },
          { label: "Levels", value: String(cabinet.shelves.length) },
          { label: "Stored cases", value: String(cabinet.shelves.reduce((sum, shelf) => sum + shelf.hardware.length, 0)) },
          { label: "Facing", value: cabinet.facing ?? "south" },
          { label: "Position", value: `${Math.round(cabinet.x)}, ${Math.round(cabinet.y)} mm` }
        ]
      };
    }

    if (selectedEntity.kind === "officeTable") {
      const table = officeTables.find((item) => item.id === selectedEntity.id);
      if (!table) return null;
      return {
        kindLabel: "Office table",
        title: table.name,
        rows: [
          { label: "Width", value: meters(table.widthMm) },
          { label: "Depth", value: meters(table.lengthMm) },
          { label: "Position", value: `${Math.round(table.x)}, ${Math.round(table.y)} mm` }
        ]
      };
    }

    if (selectedEntity.kind === "passbox") {
      const passbox = passboxes.find((item) => item.id === selectedEntity.id);
      if (!passbox) return null;
      return {
        kindLabel: "Passbox",
        title: passbox.name,
        rows: [
          { label: "Width", value: meters(passbox.widthMm) },
          { label: "Depth", value: meters(passbox.lengthMm) },
          { label: "Height", value: meters(passbox.heightMm) },
          { label: "Position", value: `${Math.round(passbox.x)}, ${Math.round(passbox.y)} mm` }
        ]
      };
    }

    return null;
  }, [cabinets, officeTables, passboxes, selectedEntity]);

  const primaryOfficeTable = officeTables[0] ?? null;
  const selectedShelfUnit = useMemo(
    () => cabinets.find((item) => item.id === shelfDialogId && item.storageType === "shelf") ?? null,
    [cabinets, shelfDialogId]
  );

  const wallPreview = wallStartPoint && cursorPoint ? { start: wallStartPoint, end: cursorPoint } : null;
  const walkPathPreview = walkPathStartPoint && cursorPoint
    ? { start: walkPathStartPoint, end: cursorPoint, widthMm: walkPathWidthMm }
    : null;

  useEffect(() => {
    simulationPausedRef.current = simulationPaused;
  }, [simulationPaused]);

  useEffect(() => {
    simulationSpeedRef.current = simulationSpeed;
  }, [simulationSpeed]);

  useEffect(() => {
    if (cabinets.length === 0) {
      setSelectedCabinetForHardwareDrop("");
      setSelectedShelfForHardwareDrop("");
      return;
    }

    if (!selectedCabinetForHardwareDrop || !cabinets.some((item) => item.id === selectedCabinetForHardwareDrop)) {
      setSelectedCabinetForHardwareDrop(cabinets[0].id);
    }
  }, [cabinets, selectedCabinetForHardwareDrop]);

  useEffect(() => {
    if (shelvesForDrop.length === 0) {
      setSelectedShelfForHardwareDrop("");
      return;
    }

    if (!shelvesForDrop.some((item) => item.id === selectedShelfForHardwareDrop)) {
      setSelectedShelfForHardwareDrop(shelvesForDrop[0].id);
    }
  }, [selectedShelfForHardwareDrop, shelvesForDrop]);

  useEffect(() => {
    if (!selectedOperator) {
      return;
    }

    setOperatorName(selectedOperator.name);
    setOperatorGender(selectedOperator.gender);
    setOperatorWalkingSpeed(selectedOperator.walkingSpeed);
    setOperatorPickingSpeed(selectedOperator.pickingSpeedSeconds);
  }, [selectedOperator]);

  const saveProjectFile = async () => {
    if (!window.desktopApp) {
      setStatusMessage("Desktop bridge unavailable. Run in desktop mode to save project files.");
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

  const saveOperatorSettings = () => {
    if (!projectId || !selectedOperatorId) {
      return;
    }

    updateOperatorInProject(projectId, selectedOperatorId, {
      name: operatorName,
      gender: operatorGender,
      walkingSpeed: operatorWalkingSpeed,
      pickingSpeedSeconds: operatorPickingSpeed
    });

    setOperatorPopupOpen(false);
    setStatusMessage("Operator settings updated.");
  };

  const snapValue = (value: number) => {
    if (!snapToGrid) {
      return Math.round(value);
    }

    return Math.round(Math.round(value) / gridSizeMm) * gridSizeMm;
  };

  const getSnapPoint = (point: WorkspacePoint) => {
    const gridPoint = {
      x: snapValue(point.x),
      y: snapValue(point.y)
    };

    const endpoints = walls.flatMap((wall) => [wall.startPoint, wall.endPoint]);
    if (endpoints.length === 0) {
      return { point: gridPoint, snapped: snapToGrid };
    }

    const toleranceMm = 300;
    const nearest = endpoints.reduce(
      (best, endpoint) => {
        const dx = endpoint.x - point.x;
        const dy = endpoint.y - point.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance < best.distance) {
          return { endpoint, distance };
        }
        return best;
      },
      { endpoint: endpoints[0], distance: Number.POSITIVE_INFINITY }
    );

    if (nearest.distance <= toleranceMm) {
      return { point: nearest.endpoint, snapped: true };
    }

    return { point: gridPoint, snapped: snapToGrid };
  };

  const getWallEndPoint = (start: WorkspacePoint, point: WorkspacePoint) => {
    const endpointSnap = getSnapPoint(point);
    if (endpointSnap.snapped && walls.some((wall) =>
      (wall.startPoint.x === endpointSnap.point.x && wall.startPoint.y === endpointSnap.point.y) ||
      (wall.endPoint.x === endpointSnap.point.x && wall.endPoint.y === endpointSnap.point.y)
    )) {
      return endpointSnap;
    }

    const horizontal = Math.abs(point.x - start.x) >= Math.abs(point.y - start.y);
    const orthogonalPoint = horizontal
      ? { x: point.x, y: start.y }
      : { x: start.x, y: point.y };
    return getSnapPoint(orthogonalPoint);
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (workspaceMode !== "build" || selectedEntities.length === 0 || !projectId) {
        return;
      }

      if (event.key !== "Delete" && event.key !== "Backspace") {
        return;
      }

      event.preventDefault();

      selectedEntities.forEach((selection) => {
        if (!selection) return;
        if (selection.kind === "cabinet") deleteCabinetFromProject(projectId, selection.id);
        if (selection.kind === "officeTable") deleteOfficeTableFromProject(projectId, selection.id);
        if (selection.kind === "passbox") deletePassboxFromProject(projectId, selection.id);
        if (selection.kind === "operator") deleteOperatorFromProject(projectId, selection.id);
        if (selection.kind === "wall") deleteWallFromProject(projectId, selection.id);
        if (selection.kind === "walkPath") deleteWalkPathFromProject(projectId, selection.id);
      });

      setSelectedEntity(null);
      setSelectedEntities([]);
      setStatusMessage("Selected object removed.");
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    deleteCabinetFromProject,
    deleteOfficeTableFromProject,
    deletePassboxFromProject,
    deleteOperatorFromProject,
    deleteWallFromProject,
    deleteWalkPathFromProject,
    projectId,
    selectedEntities,
    workspaceMode
  ]);

  useEffect(() => {
    const onHistoryShortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey)) {
        return;
      }

      const key = event.key.toLowerCase();
      const redoRequested = key === "y" || (key === "z" && event.shiftKey);
      const undoRequested = key === "z" && !event.shiftKey;
      if (!undoRequested && !redoRequested) {
        return;
      }

      event.preventDefault();
      setStatusMessage(
        redoRequested
          ? redoLastAction()
            ? "Action redone."
            : "Nothing to redo."
          : undoLastAction()
            ? "Previous action undone."
            : "Nothing to undo."
      );
    };

    window.addEventListener("keydown", onHistoryShortcut);
    return () => window.removeEventListener("keydown", onHistoryShortcut);
  }, [redoLastAction, undoLastAction]);


  /** Advances wall-clock time, honouring pause, and reports 0..1 progress each frame. */
  const runTimeline = (durationMs: number, onProgress: (ratio: number) => void) =>
    new Promise<void>((resolve) => {
      if (durationMs <= 0) {
        onProgress(1);
        resolve();
        return;
      }

      let elapsed = 0;
      let last = performance.now();
      const tick = (now: number) => {
        const delta = now - last;
        last = now;
        if (!simulationPausedRef.current) {
          elapsed += delta;
        }

        const ratio = Math.min(1, elapsed / durationMs);
        onProgress(ratio);
        if (ratio >= 1) {
          resolve();
          return;
        }
        requestAnimationFrame(tick);
      };

      requestAnimationFrame(tick);
    });

  /** Burns `seconds` of simulated time (scanning, picking, opening a cabinet). */
  const waitSimulated = (seconds: number) =>
    runTimeline((Math.max(0, seconds) * 1000) / Math.max(simulationSpeedRef.current, 0.1), () => {});

  const animateOperatorRoute = async (operatorId: string, route: WorkspacePoint[], walkingSpeedMps: number) => {
    const cumulative = [0];
    for (let index = 1; index < route.length; index += 1) {
      cumulative.push(cumulative[index - 1] + distancePx(route[index - 1], route[index]));
    }

    const totalMm = cumulative[cumulative.length - 1] ?? 0;
    if (totalMm <= 0) {
      return;
    }

    const realSeconds = totalMm / 1000 / Math.max(walkingSpeedMps, 0.01);
    const durationMs = (realSeconds * 1000) / Math.max(simulationSpeedRef.current, 0.1);

    await runTimeline(durationMs, (ratio) => {
      const travelled = ratio * totalMm;
      let segment = 1;
      while (segment < cumulative.length - 1 && cumulative[segment] < travelled) {
        segment += 1;
      }

      const from = route[segment - 1];
      const to = route[segment];
      const segmentLength = cumulative[segment] - cumulative[segment - 1];
      const segmentRatio = segmentLength > 0 ? (travelled - cumulative[segment - 1]) / segmentLength : 1;

      setOperatorCurrentPosition(projectId, operatorId, {
        x: Math.round(from.x + (to.x - from.x) * segmentRatio),
        y: Math.round(from.y + (to.y - from.y) * segmentRatio)
      });
    });
  };

  const resetSimulation = () => {
    if (!projectId) {
      return;
    }

    const table = officeTables[0];
    if (!table) {
      return;
    }

    const tableCenter = {
      x: Math.round(table.x + table.widthMm / 2),
      y: Math.round(table.y + table.lengthMm / 2)
    };

    operators.forEach((operator) => {
      setOperatorCurrentPosition(projectId, operator.id, tableCenter);
      setOperatorCarryingState(projectId, operator.id, false);
    });
    setSimulationPaused(false);
    setSimulationBusy(false);
    setStatusMessage("Simulation reset to office table.");
  };

  const validateTaskPlan = () => {
    const issues: string[] = [];
    if (!selectedWorkspace) {
      issues.push("Workspace not loaded.");
      return issues;
    }

    if (operators.length === 0) {
      issues.push("No operators in workspace.");
    }

    if (officeTables.length === 0) {
      issues.push("No office table in workspace.");
    }

    if (taskSets.length > 0) {
      if (passboxes.length === 0) {
        issues.push("No passbox in workspace.");
      }

      taskSets.forEach((taskSet) => {
        const setTitle = `Set ${taskSet.sequence} (${taskSet.name})`;
        if (!operators.some((item) => item.id === taskSet.operatorId)) {
          issues.push(`${setTitle}: operator is missing.`);
        }
        if (taskSet.items.length === 0) {
          issues.push(`${setTitle}: no hardware added.`);
        }

        taskSet.items.forEach((item, itemIndex) => {
          const cabinet = cabinets.find((entry) => entry.id === item.cabinetId);
          const shelf = cabinet?.shelves.find((entry) => entry.id === item.shelfId);
          const hardware = shelf?.hardware.find((entry) => entry.id === item.hardwareId);
          if (!hardware) {
            issues.push(`${setTitle}: hardware #${itemIndex + 1} is missing.`);
          }
        });
      });

      return issues;
    }

    if (taskSteps.length === 0) {
      issues.push("No task sets. Use + New Set to create one.");
    }

    taskSteps.forEach((step, index) => {
      const stepTitle = `Step ${index + 1}`;
      const operator = operators.find((item) => item.id === step.operatorId);
      if (!operator) {
        issues.push(`${stepTitle}: operator is missing.`);
      }

      const cabinet = cabinets.find((item) => item.id === step.cabinetId);
      if (!cabinet) {
        issues.push(`${stepTitle}: cabinet is missing.`);
        return;
      }

      const shelf = cabinet.shelves.find((item) => item.id === step.shelfId);
      if (!shelf) {
        issues.push(`${stepTitle}: shelf is missing.`);
        return;
      }

      const hardware = shelf.hardware.find((item) => item.id === step.hardwareId);
      if (!hardware) {
        issues.push(`${stepTitle}: hardware is missing.`);
      }
    });

    return issues;
  };

  const runTaskSet = async (taskSet: TaskSet): Promise<TaskRunRecord> => {
    const label = `Set ${taskSet.sequence}: ${taskSet.name}`;
    const fail = (message: string): TaskRunRecord => ({
      stepLabel: label,
      result: { success: false, message, metrics: { ...zeroMetrics } },
      startSeconds: 0,
      endSeconds: 0
    });

    const operator = operators.find((item) => item.id === taskSet.operatorId);
    const officePoint = getStationPoint(taskSet.officeStationId);
    const passboxPoint = getStationPoint(taskSet.passboxStationId);

    if (!operator) return fail("Operator assigned to this set no longer exists.");
    if (!officePoint) return fail("Office table for this set no longer exists.");
    if (!passboxPoint) return fail("Passbox for this set no longer exists.");
    if (taskSet.items.length === 0) return fail("This set has no hardware in it.");

    const resolvedItems = taskSet.items.map((item) => {
      const cabinet = cabinets.find((entry) => entry.id === item.cabinetId);
      const shelf = cabinet?.shelves.find((entry) => entry.id === item.shelfId);
      return { cabinet, shelf, hardware: shelf?.hardware.find((entry) => entry.id === item.hardwareId) };
    });

    if (resolvedItems.some((item) => !item.cabinet || !item.shelf || !item.hardware)) {
      return fail("One or more hardware cases in this set no longer exist.");
    }

    const itemCount = taskSet.items.length;
    const scanTimeSeconds = itemCount * Math.max(taskSet.scanSecondsPerHardware, 0);
    const pickSecondsPerItem = Math.max(operator.pickingSpeedSeconds, 0);
    const handoverSeconds = 5;

    const storageLegs = resolvedItems.map((item, index) => ({
      point: accessPointFor(item.cabinet!),
      carrying: true,
      dwellSeconds: (item.cabinet!.openTimeSeconds ?? 0) + pickSecondsPerItem,
      firstPick: index === 0
    }));

    // Retrieve: table -> shelves -> table (scan) -> passbox.
    // Return starts at the passbox: passbox -> table (key in) -> shelves.
    const isReturn = taskSet.mode === "return";
    const startPoint = isReturn ? passboxPoint : officePoint;
    const legs: Array<{ point: WorkspacePoint; carrying: boolean; dwellSeconds: number }> = isReturn
      ? [
          { point: officePoint, carrying: true, dwellSeconds: scanTimeSeconds },
          ...storageLegs
        ]
      : [
          ...storageLegs.map((leg) => ({ ...leg, carrying: !leg.firstPick })),
          { point: officePoint, carrying: true, dwellSeconds: scanTimeSeconds },
          { point: passboxPoint, carrying: true, dwellSeconds: handoverSeconds }
        ];

    setOperatorCurrentPosition(projectId, operator.id, startPoint);
    setOperatorCarryingState(projectId, operator.id, isReturn);

    let travelDistanceMm = 0;
    let currentPoint = startPoint;

    if (isReturn) {
      // Collecting the cases out of the passbox before setting off.
      await waitSimulated(handoverSeconds);
    }

    for (const leg of legs) {
      const route = calculateWalkRoute(walkPaths, currentPoint, leg.point, activeScale, walls);
      if (route.length < 2) {
        setOperatorCarryingState(projectId, operator.id, false);
        return fail("No valid walk path route between two points in this set.");
      }

      assignOperatorNavigation(projectId, operator.id, leg.point);
      setOperatorCarryingState(projectId, operator.id, leg.carrying);
      await animateOperatorRoute(operator.id, route, operator.walkingSpeed);
      await waitSimulated(leg.dwellSeconds);

      travelDistanceMm += routeLengthMm(route);
      currentPoint = leg.point;
    }

    setOperatorCarryingState(projectId, operator.id, false);

    const travelDistanceMeters = travelDistanceMm / 1000;
    const walkingTimeSeconds = travelDistanceMeters / Math.max(operator.walkingSpeed, 0.01);
    const hardwarePickTimeSeconds = itemCount * pickSecondsPerItem;
    const uniqueCabinets = new Map(resolvedItems.map((item) => [item.cabinet!.id, item.cabinet!]));
    const cabinetOpeningTimeSeconds = [...uniqueCabinets.values()].reduce(
      (sum, cabinet) => sum + (cabinet.openTimeSeconds ?? 0),
      0
    );
    const ladderItems = resolvedItems.filter((item) => item.shelf!.requiresLadder);
    const ladderClimbTimeSeconds = ladderItems.reduce(
      (sum, item) => sum + ((item.shelf!.heightFromGround / 1000) * 2) / 0.7,
      0
    );

    const totalSeconds =
      walkingTimeSeconds +
      hardwarePickTimeSeconds +
      scanTimeSeconds +
      cabinetOpeningTimeSeconds +
      ladderClimbTimeSeconds;

    return {
      stepLabel: label,
      startSeconds: 0,
      endSeconds: 0,
      result: {
        success: true,
        message: `${taskSet.mode === "retrieve" ? "Retrieved" : "Returned"} ${itemCount} hardware case${itemCount === 1 ? "" : "s"}.`,
        metrics: {
          ...zeroMetrics,
          travelDistanceMeters: Number(travelDistanceMeters.toFixed(2)),
          travelTimeSeconds: Number(totalSeconds.toFixed(2)),
          walkingTimeSeconds: Number(walkingTimeSeconds.toFixed(2)),
          cabinetOpeningTimeSeconds: Number(cabinetOpeningTimeSeconds.toFixed(2)),
          ladderClimbTimeSeconds: Number(ladderClimbTimeSeconds.toFixed(2)),
          hardwarePickTimeSeconds: Number(hardwarePickTimeSeconds.toFixed(2)),
          scanTimeSeconds: Number(scanTimeSeconds.toFixed(2)),
          ladderUsageCount: ladderItems.length,
          totalRetrievalTimeSeconds: Number(totalSeconds.toFixed(2)),
          averageRetrievalTimeSeconds: Number((totalSeconds / itemCount).toFixed(2))
        }
      }
    };
  };

  const runTaskPlan = async () => {
    if (!selectedWorkspace) {
      return;
    }

    if (workspaceMode !== "simulation") {
      setStatusMessage("Switch to Simulation Mode to run simulation.");
      return;
    }

    if (simulationBusy) {
      return;
    }

    const issues = validateTaskPlan();
    const canRunProof = operators.length > 0 && cabinets.length > 0 && officeTables.length > 0;
    if (issues.length > 0 && (taskSets.length > 0 || !canRunProof)) {
      setValidationIssues(issues);
      setValidationModalOpen(true);
      return;
    }

    setSimulationBusy(true);
    setSimulationPaused(false);

    if (taskSets.length > 0) {
      const setRecords: TaskRunRecord[] = [];
      let elapsedSeconds = 0;
      for (const taskSet of taskSets) {
        setStatusMessage(`Running Set ${taskSet.sequence}: ${taskSet.name}...`);
        const record = await runTaskSet(taskSet);
        record.startSeconds = elapsedSeconds;
        elapsedSeconds += record.result.metrics.totalRetrievalTimeSeconds;
        record.endSeconds = elapsedSeconds;
        setRecords.push(record);
      }

      setRunRecords(setRecords);
      setResultModalOpen(true);
      setStatusMessage(
        setRecords.some((item) => !item.result.success)
          ? "Run finished with some failed sets."
          : "Run completed successfully."
      );
      setSimulationBusy(false);
      return;
    }

    const records: TaskRunRecord[] = [];
    let stepElapsedSeconds = 0;
    const executionSteps = taskSteps.length > 0
      ? taskSteps
      : [
          {
            id: "poc",
            sequence: 1,
            operatorId: operators[0]?.id ?? "",
            cabinetId: cabinets[0]?.id ?? "",
            shelfId: cabinets[0]?.shelves[0]?.id ?? "",
            hardwareId: cabinets[0]?.shelves[0]?.hardware[0]?.id ?? "",
            dropOffDestination: primaryOfficeTable?.name ?? "Office Table",
            startStationId: primaryOfficeTable ? `office:${primaryOfficeTable.id}` : undefined,
            dropOffStationId: primaryOfficeTable ? `office:${primaryOfficeTable.id}` : undefined
          }
        ];

    for (const [index, step] of executionSteps.entries()) {
      const operator = operators.find((item) => item.id === step.operatorId);
      const cabinet = cabinets.find((item) => item.id === step.cabinetId);
      const fallbackStationPoint = primaryOfficeTable
        ? { x: Math.round(primaryOfficeTable.x + primaryOfficeTable.widthMm / 2), y: Math.round(primaryOfficeTable.y + primaryOfficeTable.lengthMm / 2) }
        : undefined;
      const startPoint = getStationPoint(step.startStationId) ?? fallbackStationPoint;
      const dropOffPoint = getStationPoint(step.dropOffStationId) ?? fallbackStationPoint;

      if (operator && cabinet && startPoint && dropOffPoint) {
        setOperatorCurrentPosition(projectId, operator.id, startPoint);
        const pickupPoint = accessPointFor(cabinet);
        const pickupRoute = calculateWalkRoute(walkPaths, startPoint, pickupPoint, activeScale, walls);
        if (pickupRoute.length < 2) {
          setStatusMessage("No valid walk path route from starting station to cabinet.");
          continue;
        }
        assignOperatorNavigation(projectId, operator.id, pickupPoint);
        setOperatorCarryingState(projectId, operator.id, false);
        await animateOperatorRoute(operator.id, pickupRoute, operator.walkingSpeed);

        await waitSimulated(cabinet.openTimeSeconds + operator.pickingSpeedSeconds);
        setOperatorCarryingState(projectId, operator.id, true);
        const dropOffRoute = calculateWalkRoute(walkPaths, pickupPoint, dropOffPoint, activeScale, walls);
        if (dropOffRoute.length < 2) {
          setStatusMessage("No valid walk path route from cabinet to drop-off station.");
          continue;
        }
        assignOperatorNavigation(projectId, operator.id, dropOffPoint);
        await animateOperatorRoute(operator.id, dropOffRoute, operator.walkingSpeed);
        await waitSimulated(5);
        setOperatorCarryingState(projectId, operator.id, false);
      }

      const result = runSimulation({
        request: {
          projectId,
          cabinetId: step.cabinetId,
          shelfId: step.shelfId,
          hardwareId: step.hardwareId,
          quantity: 1,
          startPoint,
          dropOffPoint
        },
        room: selectedWorkspace.room,
        cabinets,
        handler: {
          id: operator?.id ?? "handler",
          name: operator?.name ?? "Default",
          walkingSpeed: operator?.walkingSpeed ?? 1.2,
          ladderClimbSpeed: 0.7,
          hardwarePickSeconds: operator?.pickingSpeedSeconds ?? 3
        }
      });

      const stepStartSeconds = stepElapsedSeconds;
      stepElapsedSeconds += result.metrics.totalRetrievalTimeSeconds;

      records.push({
        stepLabel: taskSteps.length > 0 ? `Step ${index + 1}` : "Proof-of-Concept Run",
        result,
        startSeconds: stepStartSeconds,
        endSeconds: stepElapsedSeconds
      });
    }

    setRunRecords(records);
    setResultModalOpen(true);

    const hasFailure = records.some((item) => !item.result.success);
    setStatusMessage(hasFailure ? "Run finished with some failed steps." : "Run completed successfully.");
    setSimulationBusy(false);
  };

  const aggregate = useMemo(() => {
    if (runRecords.length === 0) {
      return null;
    }

    return runRecords.reduce(
      (accumulator, record) => {
        accumulator.travelDistanceMeters += record.result.metrics.travelDistanceMeters;
        accumulator.totalRetrievalTimeSeconds += record.result.metrics.totalRetrievalTimeSeconds;
        accumulator.walkingTimeSeconds += record.result.metrics.walkingTimeSeconds;
        accumulator.hardwarePickTimeSeconds += record.result.metrics.hardwarePickTimeSeconds;
        accumulator.scanTimeSeconds += record.result.metrics.scanTimeSeconds;
        return accumulator;
      },
      {
        travelDistanceMeters: 0,
        totalRetrievalTimeSeconds: 0,
        walkingTimeSeconds: 0,
        hardwarePickTimeSeconds: 0,
        scanTimeSeconds: 0
      }
    );
  }, [runRecords]);

  const runFinishSeconds = runRecords.length > 0 ? runRecords[runRecords.length - 1].endSeconds : 0;

  if (!projectId || !selectedProject || !selectedWorkspace) {
    return (
      <main className="min-h-screen p-6 md:p-10 bg-white">
        <section className="mx-auto max-w-3xl rounded-3xl border-0 bg-white p-6 shadow-none backdrop-blur-none md:p-8">
          <h1 className="font-heading text-3xl text-steel-900">Workspace Not Found</h1>
          <p className="mt-2 text-sm text-steel-700">The selected project is missing or not loaded yet.</p>
          <Link to="/projects" className="mt-4 inline-flex rounded-xl border border-steel-300 px-4 py-2 text-sm text-steel-700 hover:bg-steel-50">
            Back to My Projects
          </Link>
        </section>
      </main>
    );
  }

  return (
    <main className="h-screen overflow-hidden bg-white p-3 md:p-4 flex flex-col">
      <section className="mx-auto flex w-full max-w-[1700px] flex-1 min-h-0 flex-col gap-2 rounded-3xl border-0 bg-white p-2 shadow-none backdrop-blur-none md:p-3 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-heading text-lg text-steel-900 md:text-xl">{selectedProject.name} Workspace</h1>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/")}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-steel-300 text-steel-700 hover:bg-steel-50"
              title="Back to Home"
              aria-label="Back to Home"
            >
              <Home size={18} />
            </button>
            <button
              type="button"
              onClick={saveProjectFile}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-amber-300 text-amber-800 hover:bg-amber-50"
              title="Save Project"
              aria-label="Save Project"
            >
              <Save size={18} />
            </button>
            <button
              type="button"
              disabled={workspaceMode !== "simulation" || simulationBusy}
              onClick={runTaskPlan}
              className="rounded-xl border-2 border-sdv-darkwood px-4 py-2 text-sm font-pixel text-sdv-darkgrass disabled:cursor-not-allowed disabled:opacity-50"
              style={{backgroundColor: '#e4b83e', boxShadow: '2px 2px 0 rgba(0, 0, 0, 0.3)'}}
            >
              {simulationBusy ? "Running..." : "Run Simulation"}
            </button>
            <button
              type="button"
              disabled={workspaceMode !== "simulation" || !simulationBusy}
              onClick={() => setSimulationPaused((value) => !value)}
              className="rounded-xl border-2 border-sdv-darkwood px-3 py-2 text-sm font-pixel text-sdv-darkgrass disabled:cursor-not-allowed disabled:opacity-50"
              style={{backgroundColor: '#9fe7cb', boxShadow: '2px 2px 0 rgba(0, 0, 0, 0.3)'}}
            >
              {simulationPaused ? "Resume" : "Pause"}
            </button>
          </div>
        </div>

        <div className="flex gap-2 border-b border-sdv-darkwood pb-2 text-sm">
          {(
            [
              { key: "layout", label: "Layout Designing" },
              { key: "task", label: "Task" },
              { key: "simulation", label: "Simulation" },
              { key: "result", label: "Result" }
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setWorkspaceView(tab.key)}
              className={`rounded-t-lg px-4 py-2 font-pixel transition ${
                workspaceView === tab.key
                  ? "bg-sdv-darkwood text-white"
                  : "bg-gray-200 text-gray-500 opacity-60 hover:opacity-80"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {workspaceView === "layout" && (
        <>
        <div className="flex flex-1 min-h-0 flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-steel-100 bg-white p-3 shadow-panel">
            <div className="flex rounded-xl border border-sdv-darkwood bg-sdv-lightwood p-1 text-xs" style={{boxShadow: '2px 2px 0 rgba(0, 0, 0, 0.2)'}}>
              <button
                type="button"
                onClick={() => {
                  setWorkspaceMode("build");
                  setToolMode("pointer");
                }}
                className={`rounded-lg px-3 py-1 font-pixel transition ${workspaceMode === "build" ? "bg-sdv-darkgrass text-white" : "bg-gray-300 text-gray-500 opacity-50"}`}
                style={{boxShadow: workspaceMode === "build" ? '2px 2px 0 rgba(0, 0, 0, 0.3)' : '1px 1px 0 rgba(0, 0, 0, 0.2)'}}
              >
                Build Mode
              </button>
              <button
                type="button"
                onClick={() => {
                  setWorkspaceMode("simulation");
                  setToolMode("pointer");
                }}
                className={`ml-1 rounded-lg px-3 py-1 font-pixel transition ${workspaceMode === "simulation" ? "bg-sdv-gold text-sdv-darkgrass" : "bg-gray-300 text-gray-500 opacity-50"}`}
                style={{boxShadow: workspaceMode === "simulation" ? '2px 2px 0 rgba(0, 0, 0, 0.3)' : '1px 1px 0 rgba(0, 0, 0, 0.2)'}}
              >
                Simulation Mode
              </button>
            </div>

            <div className="h-8 w-px bg-steel-200" />

            <IconToolButton
              icon={<MousePointer2 size={16} />}
              label="Pointer"
              onClick={() => setToolMode("pointer")}
              disabled={workspaceMode !== "build"}
              active={toolMode === "pointer"}
            />
            <IconToolButton
              icon={<SquareDashedMousePointer size={16} />}
              label="Select Area"
              onClick={() => setToolMode("select")}
              disabled={workspaceMode !== "build"}
              active={toolMode === "select"}
            />
            <IconToolButton
              icon={<Move size={16} />}
              label="Pan Canvas"
              onClick={() => setToolMode("pan")}
              active={toolMode === "pan"}
            />
            <IconToolButton
              icon={<Ruler size={16} />}
              label="Add Wall"
              onClick={() => {
                setToolMode("addWall");
                setWallStartPoint(null);
              }}
              disabled={workspaceMode !== "build"}
              active={toolMode === "addWall"}
            />
            <IconToolButton
              icon={<Footprints size={16} />}
              label="Walk Path"
              onClick={() => {
                setToolMode("walkPath");
                setWalkPathStartPoint(null);
              }}
              disabled={workspaceMode !== "build"}
              active={toolMode === "walkPath"}
            />

            <IconToolButton
              icon={<UserPlus size={16} />}
              label="+ Operator"
              onClick={() => {
                addOperatorToProject(projectId, {
                  name: `Operator ${operators.length + 1}`,
                  x: WORLD_CENTER_MM,
                  y: WORLD_CENTER_MM,
                  gender: "other",
                  walkingSpeed: 1.2,
                  pickingSpeedSeconds: 3
                });
                setStatusMessage("Operator added.");
              }}
              disabled={workspaceMode !== "build"}
            />

            <IconToolButton
              icon={<Undo2 size={16} />}
              label="Undo"
              onClick={() => setStatusMessage(undoLastAction() ? "Previous action undone." : "Nothing to undo.")}
              disabled={simulationBusy}
            />
            <IconToolButton
              icon={<Redo2 size={16} />}
              label="Redo"
              onClick={() => setStatusMessage(redoLastAction() ? "Action redone." : "Nothing to redo.")}
              disabled={simulationBusy}
            />
            {toolMode === "walkPath" && (
              <label className="flex items-center gap-1 text-[11px] text-steel-700">
                Walk path width (mm)
                <input
                  type="number"
                  min={900}
                  value={walkPathWidthMm}
                  onChange={(event) => setWalkPathWidthMm(Math.max(900, Number(event.target.value) || 900))}
                  className="w-20 rounded-lg border border-steel-200 px-2 py-1 text-xs"
                />
              </label>
            )}

            <button
              type="button"
              onClick={() => setElementPanelOpen((value) => !value)}
              className={`ml-auto inline-flex items-center gap-2 rounded-xl border-2 border-sdv-darkwood px-3 py-2 text-sm font-pixel ${
                elementPanelOpen ? "text-white" : "text-sdv-darkgrass"
              }`}
              style={{
                backgroundColor: elementPanelOpen ? "#4a8f1f" : "#e4b83e",
                boxShadow: "2px 2px 0 rgba(0, 0, 0, 0.3)"
              }}
            >
              <PackagePlus size={16} />
              Add Element
            </button>
          </div>

          <div className="flex flex-1 min-h-0 gap-3">
          <section className="flex flex-1 min-h-0 min-w-0 flex-col rounded-2xl border border-steel-100 bg-white p-3 shadow-panel">
            <div className="flex-1 min-h-0">
            <LayoutEditor
              roomWidthMm={selectedWorkspace.room.width}
              roomHeightMm={selectedWorkspace.room.height}
              cabinets={cabinets}
              officeTables={officeTables}
              passboxes={passboxes}
              operators={operators}
              walls={walls}
              walkPaths={walkPaths}
              workspaceScale={activeScale}
              workspaceMode={workspaceMode}
              simulationRunning={simulationBusy}
              toolMode={toolMode}
              selectedOperatorId={selectedOperatorId}
              selectedEntity={selectedEntity}
              selectedEntities={selectedEntities}
              snapToGrid={snapToGrid}
              gridSizeMm={gridSizeMm}
              wallPreview={wallPreview}
              walkPathPreview={walkPathPreview}
              snapIndicator={snapIndicator}
              onSelectEntity={(selection) => {
                setSelectedEntity(selection);
                setSelectedEntities(selection ? [selection] : []);
                if (selection?.kind === "cabinet") {
                  const cabinet = cabinets.find((item) => item.id === selection.id);
                  if (cabinet?.storageType === "shelf") {
                    setShelfDialogId(cabinet.id);
                    setShelfNameInput(cabinet.name);
                    setShelfFacingInput(cabinet.facing ?? "south");
                  }
                }
              }}
              onSelectEntities={(selections) => {
                setSelectedEntities(selections);
                setSelectedEntity(selections[0] ?? null);
              }}
              onCabinetMove={(cabinetId, x, y) => moveCabinetInProject(projectId, cabinetId, { x, y })}
              onOfficeTableMove={(tableId, x, y) => moveOfficeTableInProject(projectId, tableId, { x, y })}
              onPassboxMove={(passboxId, x, y) => movePassboxInProject(projectId, passboxId, { x, y })}
              onWallMove={(wallId, deltaX, deltaY) => moveWallInProject(projectId, wallId, deltaX, deltaY)}
              onOperatorMove={(operatorId, x, y) => moveOperatorInProject(projectId, operatorId, { x, y })}
              onOperatorSelect={(operatorId) => {
                setSelectedOperatorId(operatorId);
                setSelectedEntity({ kind: "operator", id: operatorId });
                setOperatorPopupOpen(true);
              }}
              onAddPathPoint={(operatorId, x, y) => addOperatorPathPoint(projectId, operatorId, { x, y })}
              onPointerMoveMm={(x, y) => {
                const snapped = getSnapPoint({ x, y });
                setCursorPoint(snapped.point);
                setSnapIndicator(snapped.snapped ? snapped.point : null);
              }}
              onPanePoint={(x, y) => {
                if (workspaceMode !== "build") {
                  return;
                }

                const point = { x: Math.round(x), y: Math.round(y) };
                if (toolMode === "addWall") {
                  const snapped = getSnapPoint(point);
                  if (!wallStartPoint) {
                    setWallStartPoint(snapped.point);
                    setStatusMessage(snapped.snapped ? "Wall start snapped to existing endpoint." : "Wall start point set.");
                    return;
                  }

                  const wallEnd = getWallEndPoint(wallStartPoint, snapped.point);
                  const rawLengthMm = Math.max(10, Math.round(distancePx(wallStartPoint, wallEnd.point)));
                  setWallDraft({ start: wallStartPoint, end: wallEnd.point });
                  setWallLengthInputM(Number((rawLengthMm / 1000).toFixed(2)));
                  setWallStartPoint(null);
                  return;
                }

                if (toolMode === "walkPath") {
                  if (walkPathWidthMm < 900) {
                    setStatusMessage("Walk path width must be at least 900 mm.");
                    return;
                  }

                  const snapped = getSnapPoint(point);
                  if (!walkPathStartPoint) {
                    setWalkPathStartPoint(snapped.point);
                    setStatusMessage(snapped.snapped ? "Walk path start snapped to wall endpoint." : "Walk path start point set.");
                    return;
                  }

                  addWalkPathToProject(projectId, {
                    points: [walkPathStartPoint, snapped.point],
                    widthMm: Math.max(900, walkPathWidthMm),
                    connectedPathIds: []
                  });
                  setWalkPathStartPoint(null);
                  setCursorPoint(null);
                  setStatusMessage("Walk path created.");
                }
              }}
              onElementDrop={(item) => {
                if (item.kind === "cabinet") {
                  placeCabinetFromTemplate(projectId, item.templateId, { x: item.x, y: item.y });
                  setStatusMessage("Cabinet dropped into workspace.");
                  return;
                }

                if (item.kind === "shelf") {
                  placeShelfFromTemplate(projectId, item.templateId, { x: item.x, y: item.y });
                  setStatusMessage("Shelf dropped into workspace. Click it to name, face, and stock it.");
                  return;
                }

                if (item.kind === "officeTable") {
                  addOfficeTableToProject(projectId, { x: item.x, y: item.y, name: "Office Table" });
                  setStatusMessage("Office Table dropped into workspace.");
                  return;
                }

                if (item.kind === "passbox") {
                  addPassboxToProject(projectId, { x: item.x, y: item.y, name: "Passbox" });
                  setStatusMessage("Passbox dropped into workspace.");
                  return;
                }

                if (!selectedCabinetForHardwareDrop || !selectedShelfForHardwareDrop) {
                  setStatusMessage("Choose target cabinet and shelf before dropping hardware case.");
                  return;
                }

                placeHardwareCaseFromTemplate(
                  projectId,
                  selectedCabinetForHardwareDrop,
                  selectedShelfForHardwareDrop,
                  item.templateId
                );
                setStatusMessage("Hardware case dropped into selected shelf.");
              }}
            />
            </div>

            {selectedEntityDetails && (
              <div className="mt-1 rounded-xl border border-steel-200 bg-steel-50 px-3 py-2">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-steel-500">{selectedEntityDetails.kindLabel}</p>
                    <p className="font-heading text-sm text-steel-900">{selectedEntityDetails.title}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEntity(null);
                      setSelectedEntities([]);
                    }}
                    className="rounded-lg border border-steel-300 px-2 py-1 text-xs text-steel-700"
                  >
                    Clear
                  </button>
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-steel-700">
                  {selectedEntityDetails.rows.map((row) => (
                    <p key={row.label}>
                      <span className="text-steel-500">{row.label}:</span> {row.value}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </section>

          {elementPanelOpen && (
            <aside className="flex w-72 max-w-full min-w-0 shrink-0 flex-col overflow-hidden rounded-2xl border border-steel-100 bg-white p-3 shadow-panel">
              <div className="flex min-w-0 gap-1 border-b border-sdv-darkwood pb-2">
                {(
                  [
                    { key: "hardware", label: "Hardware Case" },
                    { key: "shelves", label: "Shelves" },
                    { key: "stations", label: "Stations" }
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setElementTab(tab.key)}
                    className={`min-w-0 flex-1 overflow-hidden rounded-t-lg px-1 py-2 font-pixel text-[10px] transition ${
                      elementTab === tab.key
                        ? "bg-sdv-darkwood text-white"
                        : "bg-gray-200 text-gray-500 opacity-60 hover:opacity-80"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="mt-3 min-w-0 flex-1 space-y-2 overflow-x-hidden overflow-y-auto pr-1">
                {elementTab === "hardware" && templates.hardware.length === 0 && (
                  <p className="rounded-xl border border-dashed border-steel-300 p-3 text-xs text-steel-600">
                    No hardware cases yet. Create them in the Library.
                  </p>
                )}
                {elementTab === "hardware" &&
                  templates.hardware.map((template) => (
                    <article
                      key={template.id}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData(
                          "application/hiss-item",
                          JSON.stringify({ kind: "hardwareCase", templateId: template.id })
                        );
                        event.dataTransfer.effectAllowed = "move";
                      }}
                      className="flex min-w-0 cursor-grab items-center gap-2 overflow-hidden rounded-xl border border-steel-200 bg-steel-50 p-2"
                    >
                      <HardwareCasePreview
                        dimension={template.dimension}
                        boxColor={template.boxColor}
                        trimColor={template.trimColor}
                        boxPx={48}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-steel-800">{template.name}</p>
                        <p className="text-[11px] text-steel-600">
                          {template.dimension.widthCm} x {template.dimension.heightCm} x {template.dimension.depthCm} cm
                        </p>
                      </div>
                    </article>
                  ))}

                {elementTab === "shelves" && templates.shelves.length === 0 && (
                  <p className="rounded-xl border border-dashed border-steel-300 p-3 text-xs text-steel-600">
                    No shelves yet. Create them in the Library.
                  </p>
                )}
                {elementTab === "shelves" &&
                  templates.shelves.map((template) => (
                    <article
                      key={template.id}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData(
                          "application/hiss-item",
                          JSON.stringify({ kind: "shelf", templateId: template.id })
                        );
                        event.dataTransfer.effectAllowed = "move";
                      }}
                      className="flex min-w-0 cursor-grab items-center gap-2 overflow-hidden rounded-xl border border-steel-200 bg-steel-50 p-2"
                    >
                      <ShelfPreview shelf={template} boxPx={48} />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-steel-800">{template.name}</p>
                        <p className="text-[11px] text-steel-600">
                          {template.shelfCount} shelves · {template.widthCm ?? 90} x {template.heightCm ?? 180} x{" "}
                          {template.depthCm ?? 45} cm
                        </p>
                      </div>
                    </article>
                  ))}
                {elementTab === "stations" && (
                  <>
                    <article
                      draggable
                      onClick={() => {
                        addOfficeTableToProject(projectId, { x: WORLD_CENTER_MM - 800, y: WORLD_CENTER_MM - 400, name: "Office Table" });
                        setStatusMessage("Office Table added to the center of the workspace.");
                      }}
                      onDragStart={(event) => {
                        event.dataTransfer.setData("application/hiss-item", JSON.stringify({ kind: "officeTable", templateId: "office-table" }));
                        event.dataTransfer.effectAllowed = "copy";
                      }}
                      className="min-w-0 cursor-grab overflow-hidden rounded-xl border border-steel-200 bg-steel-50 p-3"
                    >
                      <p className="truncate text-xs font-semibold text-steel-800">Office Table</p>
                      <p className="mt-1 text-[11px] text-steel-600">Drag to place a 1600 x 800 mm work station.</p>
                    </article>
                    <article
                      draggable
                      onClick={() => {
                        addPassboxToProject(projectId, { x: WORLD_CENTER_MM - 600, y: WORLD_CENTER_MM - 400, name: "Passbox" });
                        setStatusMessage("Passbox added to the center of the workspace.");
                      }}
                      onDragStart={(event) => {
                        event.dataTransfer.setData("application/hiss-item", JSON.stringify({ kind: "passbox", templateId: "passbox" }));
                        event.dataTransfer.effectAllowed = "copy";
                      }}
                      className="min-w-0 cursor-grab overflow-hidden rounded-xl border border-steel-200 bg-steel-50 p-3"
                    >
                      <p className="truncate text-xs font-semibold text-steel-800">Passbox</p>
                      <p className="mt-1 text-[11px] text-steel-600">Drag to place a 1200 x 800 mm transfer station.</p>
                    </article>
                  </>
                )}
              </div>
            </aside>
          )}
          </div>
        </div>
        </>
        )}

        {workspaceView === "task" && (
          <section className="rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-heading text-xl text-steel-900">Task Sets</h2>
                <p className="mt-1 text-sm text-steel-700">
                  One set = one trip. Retrieve collects hardware from the shelves, scans it at the office table, then drops it in the passbox. Return starts at the passbox, keys the hardware in at the office table, then puts every case back in its place.
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setNewSetModalOpen(true)}
                  className="rounded-xl border-2 border-sdv-darkwood px-4 py-2 text-sm font-pixel text-sdv-darkgrass"
                  style={{backgroundColor: '#e4b83e', boxShadow: '3px 3px 0 rgba(0, 0, 0, 0.2)'}}
                >
                  + New Set
                </button>
                <button
                  type="button"
                  onClick={() => clearTaskSets(projectId)}
                  className="rounded-xl border border-red-300 px-4 py-2 text-sm text-red-700 hover:bg-red-50"
                >
                  Clear All
                </button>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {taskSets.length === 0 && (
                <p className="rounded-xl border border-dashed border-steel-300 p-4 text-sm text-steel-600">No task sets yet. Use + New Set to create one, then open it to add the hardware list.</p>
              )}

              {taskSets.map((taskSet) => {
                const operator = operators.find((item) => item.id === taskSet.operatorId);
                const isRetrieve = taskSet.mode === "retrieve";

                return (
                  <article key={taskSet.id} className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className={`rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-[0.08em] ${isRetrieve ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                          {isRetrieve ? "Retrieve" : "Return"}
                        </span>
                        <div>
                          <p className="font-semibold text-steel-900">Set {taskSet.sequence}: {taskSet.name}</p>
                          <p className="text-xs text-steel-600">
                            {operator?.name ?? "Missing operator"} · {taskSet.items.length} hardware · {taskSet.scanSecondsPerHardware}s scan each · {getStationName(taskSet.officeStationId)} ↔ {getStationName(taskSet.passboxStationId)}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setOpenSetId(taskSet.id)} className="rounded-lg border border-steel-300 px-3 py-1 text-xs text-steel-700 hover:bg-white">Open</button>
                        <button type="button" onClick={() => deleteTaskSet(projectId, taskSet.id)} className="rounded-lg border border-red-300 px-3 py-1 text-xs text-red-700 hover:bg-red-50">Delete</button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {workspaceView === "simulation" && (
          <section className="rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h2 className="font-heading text-xl text-steel-900">Simulation Settings</h2>
            <p className="mt-1 text-sm text-steel-700">
              Parameters used when a run is played back. Timings are always recorded in real seconds; speed only changes how fast you watch it.
            </p>

            <div className="mt-4 rounded-xl border border-steel-100 bg-steel-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.08em] text-steel-600">Playback speed</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[
                  { value: 1, label: "Realtime" },
                  { value: 2, label: "x2" },
                  { value: 4, label: "x4" },
                  { value: 8, label: "x8" },
                  { value: 16, label: "x16" },
                  { value: 32, label: "x32" }
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setSimulationSpeed(option.value)}
                    className={`rounded-lg border px-4 py-2 text-sm ${
                      simulationSpeed === option.value
                        ? "border-steel-700 bg-steel-700 text-white"
                        : "border-steel-300 text-steel-700 opacity-50 grayscale hover:opacity-80"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <label className="mt-3 block text-xs text-steel-700">
                Custom ratio (1 = realtime)
                <input
                  type="number"
                  min={0.25}
                  step={0.25}
                  value={simulationSpeed}
                  onChange={(event) => setSimulationSpeed(Math.max(0.25, Number(event.target.value) || 1))}
                  className="mt-1 w-40 rounded-lg border border-steel-200 px-3 py-2 text-sm"
                />
              </label>
              <p className="mt-2 text-xs text-steel-600">
                1 simulated minute plays back in {(60 / Math.max(simulationSpeed, 0.25)).toFixed(1)} seconds.
              </p>
            </div>

            <div className="mt-3 rounded-xl border border-steel-100 bg-steel-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.08em] text-steel-600">Shift start time</p>
              <p className="mt-1 text-xs text-steel-600">The clock the first set starts on. Results report each set against this clock.</p>
              <input
                type="time"
                value={simulationStartClock}
                onChange={(event) => setSimulationStartClock(event.target.value || "08:00")}
                className="mt-2 w-40 rounded-lg border border-steel-200 px-3 py-2 text-sm"
              />
            </div>
          </section>
        )}

        {workspaceView === "result" && (
          <section className="rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h2 className="font-heading text-xl text-steel-900">Result</h2>
            <p className="mt-1 text-sm text-steel-700">Simulation performance summary.</p>

            {runRecords.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-steel-300 p-4 text-sm text-steel-600">No simulation data yet. Run a simulation from Layout Designing to see results here.</p>
            ) : (
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Started / Finished</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">
                    {formatClock(simulationStartClock, 0)} → {formatClock(simulationStartClock, runFinishSeconds)}
                  </p>
                </div>
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Total Run Time</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">{formatDuration(runFinishSeconds)}</p>
                  <p className="text-xs text-steel-600">({runFinishSeconds.toFixed(2)} s)</p>
                </div>
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Average Retrieval Time</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">
                    {formatDuration(aggregate ? aggregate.totalRetrievalTimeSeconds / runRecords.length : 0)}
                  </p>
                  <p className="text-xs text-steel-600">
                    ({(aggregate ? aggregate.totalRetrievalTimeSeconds / runRecords.length : 0).toFixed(2)} s)
                  </p>
                </div>
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Total Distance Traveled</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">{aggregate?.travelDistanceMeters.toFixed(2) ?? "0.00"} m</p>
                </div>
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Total Walking Time</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">{formatDuration(aggregate?.walkingTimeSeconds ?? 0)}</p>
                  <p className="text-xs text-steel-600">({(aggregate?.walkingTimeSeconds ?? 0).toFixed(2)} s)</p>
                </div>
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Total Pick Time</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">{formatDuration(aggregate?.hardwarePickTimeSeconds ?? 0)}</p>
                  <p className="text-xs text-steel-600">({(aggregate?.hardwarePickTimeSeconds ?? 0).toFixed(2)} s)</p>
                </div>
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Total Scan &amp; Key-in Time</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">{formatDuration(aggregate?.scanTimeSeconds ?? 0)}</p>
                  <p className="text-xs text-steel-600">({(aggregate?.scanTimeSeconds ?? 0).toFixed(2)} s)</p>
                </div>
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Completed Steps</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">{runRecords.length}</p>
                </div>
                <div className="rounded-xl border border-steel-100 bg-steel-50 p-4">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Failed Steps</p>
                  <p className="mt-1 text-2xl font-heading text-steel-900">{runRecords.filter((item) => !item.result.success).length}</p>
                </div>
              </div>
            )}

            {runRecords.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-steel-600">Timeline</p>
                <div className="mt-2 space-y-2">
                  {runRecords.map((record) => (
                    <article key={record.stepLabel} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-steel-100 bg-steel-50 p-3 text-sm">
                      <div>
                        <p className="font-semibold text-steel-900">{record.stepLabel}</p>
                        <p className={record.result.success ? "text-xs text-steel-600" : "text-xs text-red-700"}>{record.result.message}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-heading text-steel-900">
                          {formatClock(simulationStartClock, record.startSeconds)} → {formatClock(simulationStartClock, record.endSeconds)}
                        </p>
                        <p className="text-xs text-steel-600">{formatDurationWithSeconds(record.result.metrics.totalRetrievalTimeSeconds)}</p>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </section>

      {newSetModalOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-steel-200 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">New Task Set</h3>
            <p className="mt-1 text-sm text-steel-700">A set is one full trip. Add the hardware list after creating it.</p>
            <div className="mt-4 grid gap-3">
              <label className="text-xs text-steel-700">Set name
                <input value={newSetName} onChange={(event) => setNewSetName(event.target.value)} placeholder="e.g. Morning pull" className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" />
              </label>
              <div className="text-xs text-steel-700">
                Mode
                <div className="mt-1 flex gap-2">
                  {(["retrieve", "return"] as TaskSetMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setNewSetMode(mode)}
                      className={`flex-1 rounded-lg border px-3 py-2 text-sm ${newSetMode === mode ? "border-steel-700 bg-steel-700 text-white" : "border-steel-200 text-steel-700 opacity-50 grayscale"}`}
                    >
                      {mode === "retrieve" ? "Retrieve" : "Return"}
                    </button>
                  ))}
                </div>
              </div>
              <label className="text-xs text-steel-700">Operator
                <select value={taskOperatorId} onChange={(event) => setTaskOperatorId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">
                  {operators.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                </select>
              </label>
              <label className="text-xs text-steel-700">Office Table (start &amp; scan point)
                <select value={taskOfficeStationId} onChange={(event) => setTaskOfficeStationId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">
                  {officeStationOptions.map((station) => <option key={station.id} value={station.id}>{station.name}</option>)}
                </select>
              </label>
              <label className="text-xs text-steel-700">Passbox
                <select value={taskPassboxStationId} onChange={(event) => setTaskPassboxStationId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">
                  {passboxStationOptions.map((station) => <option key={station.id} value={station.id}>{station.name}</option>)}
                </select>
              </label>
              <label className="text-xs text-steel-700">Scan &amp; key-in time per hardware (s)
                <input type="number" min={0} value={newSetScanSeconds} onChange={(event) => setNewSetScanSeconds(Number(event.target.value) || 0)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm" />
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setNewSetModalOpen(false)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Cancel</button>
              <button type="button" onClick={createTaskSet} className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white">Create Set</button>
            </div>
          </div>
        </div>
      )}

      {activeSet && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-steel-200 bg-white shadow-panel">
            <div className="flex items-start justify-between gap-3 border-b border-steel-200 px-5 py-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-steel-500">
                  {activeSet.mode === "retrieve" ? "Retrieve set" : "Return set"}
                </p>
                <h3 className="font-heading text-2xl text-steel-900">Set {activeSet.sequence}: {activeSet.name}</h3>
                <p className="mt-1 text-sm text-steel-600">
                  {activeSet.mode === "retrieve"
                    ? `${getStationName(activeSet.officeStationId)} → shelves → ${getStationName(activeSet.officeStationId)} (scan) → ${getStationName(activeSet.passboxStationId)}`
                    : `${getStationName(activeSet.passboxStationId)} → ${getStationName(activeSet.officeStationId)} (key in) → shelves`}
                </p>
              </div>
              <button type="button" aria-label="Close set" onClick={() => setOpenSetId(null)} className="rounded-lg border border-steel-300 p-2 text-steel-700">
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <div className="grid gap-3 md:grid-cols-2">
                <div className="text-xs text-steel-700">
                  Mode
                  <div className="mt-1 flex gap-2">
                    {(["retrieve", "return"] as TaskSetMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => updateTaskSet(projectId, activeSet.id, { mode })}
                        className={`flex-1 rounded-lg border px-3 py-2 text-sm ${activeSet.mode === mode ? "border-steel-700 bg-steel-700 text-white" : "border-steel-200 text-steel-700 opacity-50 grayscale"}`}
                      >
                        {mode === "retrieve" ? "Retrieve" : "Return"}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="text-xs text-steel-700">Scan &amp; key-in time per hardware (s)
                  <input
                    type="number"
                    min={0}
                    value={activeSet.scanSecondsPerHardware}
                    onChange={(event) => updateTaskSet(projectId, activeSet.id, { scanSecondsPerHardware: Math.max(0, Number(event.target.value) || 0) })}
                    className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm"
                  />
                </label>
              </div>

              <div className="mt-4 rounded-xl border border-steel-100 bg-steel-50 p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-steel-600">Add hardware to this set</p>
                <div className="mt-2 grid gap-2 md:grid-cols-3">
                  <label className="text-xs text-steel-700">Cabinet
                    <select value={taskCabinetId} onChange={(event) => setTaskCabinetId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">
                      {cabinets.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-steel-700">Shelf
                    <select value={taskShelfId} onChange={(event) => setTaskShelfId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">
                      {taskShelves.map((item) => <option key={item.id} value={item.id}>Level {item.level}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-steel-700">Hardware
                    <select value={taskHardwareId} onChange={(event) => setTaskHardwareId(event.target.value)} className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm">
                      {taskHardwareList.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                </div>
                <button
                  type="button"
                  onClick={addHardwareToActiveSet}
                  disabled={taskHardwareList.length === 0}
                  className="mt-3 rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Add to Set
                </button>
              </div>

              <div className="mt-4 space-y-2">
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-steel-600">Hardware in this set ({activeSet.items.length})</p>
                {activeSet.items.length === 0 && (
                  <p className="rounded-xl border border-dashed border-steel-300 p-4 text-sm text-steel-600">Nothing added yet.</p>
                )}
                {activeSet.items.map((item, index) => {
                  const cabinet = cabinets.find((entry) => entry.id === item.cabinetId);
                  const shelf = cabinet?.shelves.find((entry) => entry.id === item.shelfId);
                  const hardware = shelf?.hardware.find((entry) => entry.id === item.hardwareId);

                  return (
                    <div key={item.id} className="flex items-center justify-between gap-3 rounded-xl border border-steel-100 bg-white p-3">
                      <div>
                        <p className="text-sm font-medium text-steel-900">{index + 1}. {hardware?.name ?? "Missing hardware"}</p>
                        <p className="text-xs text-steel-600">{cabinet?.name ?? "Missing cabinet"} · {shelf ? `Level ${shelf.level}` : "Missing shelf"}</p>
                      </div>
                      <button type="button" onClick={() => deleteTaskSetItem(projectId, activeSet.id, item.id)} className="rounded-lg border border-red-300 px-3 py-1 text-xs text-red-700 hover:bg-red-50">Remove</button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end border-t border-steel-200 px-5 py-3">
              <button type="button" onClick={() => setOpenSetId(null)} className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white">Done</button>
            </div>
          </div>
        </div>
      )}

      {selectedShelfUnit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-steel-200 bg-white shadow-panel">
            <div className="flex items-start justify-between border-b border-steel-200 px-5 py-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-steel-500">Shelf storage</p>
                <h3 className="font-heading text-2xl text-steel-900">{selectedShelfUnit.name}</h3>
                <p className="mt-1 text-sm text-steel-600">Drag hardware cases onto a level in the front view.</p>
              </div>
              <button
                type="button"
                aria-label="Close shelf dialog"
                title="Close shelf dialog"
                onClick={() => setShelfDialogId(null)}
                className="rounded-lg border border-steel-300 p-2 text-steel-700 hover:bg-steel-50"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-5 lg:grid-cols-[minmax(0,1fr)_280px]">
              <section className="min-w-0">
                <div className="mb-4 grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
                  <label className="text-xs font-semibold text-steel-700">
                    Shelf name
                    <input
                      value={shelfNameInput}
                      onChange={(event) => setShelfNameInput(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm"
                    />
                  </label>
                  <div>
                    <p className="text-xs font-semibold text-steel-700">Facing</p>
                    <div className="mt-1 grid w-36 grid-cols-3 gap-1 rounded-xl border border-steel-200 bg-steel-50 p-2">
                      <span />
                      <button
                        type="button"
                        onClick={() => setShelfFacingInput("north")}
                        aria-label="Face north"
                        title="Face north"
                        className={`rounded-lg border px-2 py-2 text-xs font-semibold ${shelfFacingInput === "north" ? "border-steel-700 bg-steel-700 text-white" : "border-steel-300 bg-white text-steel-700 opacity-60 grayscale hover:opacity-90"}`}
                      >
                        N
                      </button>
                      <span />
                      <button
                        type="button"
                        onClick={() => setShelfFacingInput("west")}
                        aria-label="Face west"
                        title="Face west"
                        className={`rounded-lg border px-2 py-2 text-xs font-semibold ${shelfFacingInput === "west" ? "border-steel-700 bg-steel-700 text-white" : "border-steel-300 bg-white text-steel-700 opacity-60 grayscale hover:opacity-90"}`}
                      >
                        W
                      </button>
                      <div className="flex items-center justify-center rounded-lg border border-dashed border-steel-300 bg-white text-[10px] font-semibold text-steel-500">
                        {shelfFacingInput.toUpperCase()}
                      </div>
                      <button
                        type="button"
                        onClick={() => setShelfFacingInput("east")}
                        aria-label="Face east"
                        title="Face east"
                        className={`rounded-lg border px-2 py-2 text-xs font-semibold ${shelfFacingInput === "east" ? "border-steel-700 bg-steel-700 text-white" : "border-steel-300 bg-white text-steel-700 opacity-60 grayscale hover:opacity-90"}`}
                      >
                        E
                      </button>
                      <span />
                      <button
                        type="button"
                        onClick={() => setShelfFacingInput("south")}
                        aria-label="Face south"
                        title="Face south"
                        className={`rounded-lg border px-2 py-2 text-xs font-semibold ${shelfFacingInput === "south" ? "border-steel-700 bg-steel-700 text-white" : "border-steel-300 bg-white text-steel-700 opacity-60 grayscale hover:opacity-90"}`}
                      >
                        S
                      </button>
                      <span />
                    </div>
                  </div>
                </div>

                <div className="mx-auto max-w-xl rounded-xl border-4 border-[#6d5636] bg-[#3b3128] p-5 shadow-inner">
                  <div className="grid gap-3">
                    {[...selectedShelfUnit.shelves].reverse().map((shelf) => (
                      <div
                        key={shelf.id}
                        onDragOver={(event) => event.preventDefault()}
                        onDrop={(event) => {
                          event.preventDefault();
                          const raw = event.dataTransfer.getData("application/hiss-item");
                          if (!raw) return;
                          try {
                            const item = JSON.parse(raw) as { kind: string; templateId: string };
                            if (item.kind !== "hardwareCase") return;
                            addHardwareToShelf(projectId, selectedShelfUnit.id, shelf.id, {
                              name: templates.hardware.find((template) => template.id === item.templateId)?.name ?? "Hardware case",
                              size: templates.hardware.find((template) => template.id === item.templateId)?.size ?? 1,
                              weight: templates.hardware.find((template) => template.id === item.templateId)?.weight ?? 1,
                              quantity: templates.hardware.find((template) => template.id === item.templateId)?.quantity ?? 1,
                              dimension: templates.hardware.find((template) => template.id === item.templateId)?.dimension ?? { widthCm: 20, heightCm: 10, depthCm: 30 },
                              boxColor: templates.hardware.find((template) => template.id === item.templateId)?.boxColor ?? "blue",
                              trimColor: templates.hardware.find((template) => template.id === item.templateId)?.trimColor ?? "silver"
                            });
                            setStatusMessage(`Hardware added to ${selectedShelfUnit.name}, level ${shelf.level}.`);
                          } catch {
                            return;
                          }

                        }}
                        className="min-h-16 border-b-4 border-[#b8956a] bg-[#57483a] p-2"
                      >
                        <div className="mb-1 text-[10px] font-semibold uppercase text-[#ead7b6]">Level {shelf.level}</div>
                        <div className="flex flex-wrap gap-1">
                          {shelf.hardware.map((hardware) => (
                            <span key={hardware.id} className="rounded border border-black/30 bg-[#4778b8] px-2 py-1 text-[10px] text-white">
                              {hardware.name}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>

              <aside className="min-h-0 rounded-xl border border-steel-200 bg-steel-50 p-3">
                <h4 className="font-heading text-lg text-steel-900">Hardware catalog</h4>
                <p className="mt-1 text-xs text-steel-600">Drag a case to a shelf level.</p>
                <div className="mt-3 space-y-2 overflow-y-auto">
                  {templates.hardware.map((template) => (
                    <article
                      key={template.id}
                      draggable
                      onDragStart={(event) => {
                        event.dataTransfer.setData("application/hiss-item", JSON.stringify({ kind: "hardwareCase", templateId: template.id }));
                        event.dataTransfer.effectAllowed = "copy";
                      }}
                      className="cursor-grab rounded-lg border border-steel-200 bg-white p-2 text-sm shadow-sm"
                    >
                      <p className="font-semibold text-steel-800">{template.name}</p>
                      <p className="text-xs text-steel-600">{template.dimension.widthCm} x {template.dimension.heightCm} x {template.dimension.depthCm} cm</p>
                    </article>
                  ))}
                </div>
              </aside>
            </div>

            <div className="flex justify-end gap-2 border-t border-steel-200 px-5 py-3">
              <button type="button" onClick={() => setShelfDialogId(null)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Close</button>
              <button
                type="button"
                onClick={() => {
                  updateCabinetInProject(projectId, selectedShelfUnit.id, {
                    name: shelfNameInput.trim() || "Shelf",
                    facing: shelfFacingInput
                  });
                  setShelfDialogId(null);
                  setStatusMessage("Shelf details updated.");
                }}
                className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white"
              >
                Save shelf
              </button>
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

      {validationModalOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-lg rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Cannot Run Simulation Yet</h3>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-steel-700">
              {validationIssues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => setValidationModalOpen(false)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Close</button>
            </div>
          </div>
        </div>
      )}

      {resultModalOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Run Result</h3>
            {runRecords.length === 0 ? (
              <p className="mt-3 text-sm text-steel-700">No run result yet. Use Run Simulation first.</p>
            ) : (
              <>
                {aggregate && (
                  <div className="mt-3 grid gap-2 rounded-xl border border-steel-100 bg-steel-50 p-3 text-sm text-steel-800 md:grid-cols-2">
                    <p>Started at: {formatClock(simulationStartClock, 0)}</p>
                    <p>Finished at: {formatClock(simulationStartClock, runFinishSeconds)}</p>
                    <p>Total distance: {aggregate.travelDistanceMeters.toFixed(2)} m</p>
                    <p>Total time: {formatDurationWithSeconds(aggregate.totalRetrievalTimeSeconds)}</p>
                    <p>Walking time: {formatDurationWithSeconds(aggregate.walkingTimeSeconds)}</p>
                    <p>Pick time: {formatDurationWithSeconds(aggregate.hardwarePickTimeSeconds)}</p>
                    <p>Scan time: {formatDurationWithSeconds(aggregate.scanTimeSeconds)}</p>
                  </div>
                )}

                <div className="mt-3 max-h-72 space-y-2 overflow-y-auto">
                  {runRecords.map((record) => (
                    <article key={record.stepLabel} className="rounded-xl border border-steel-100 p-3 text-sm">
                      <p className="font-semibold text-steel-900">{record.stepLabel}</p>
                      <p className={record.result.success ? "text-steel-700" : "text-red-700"}>{record.result.message}</p>
                      <p className="text-steel-600">Time: {formatDurationWithSeconds(record.result.metrics.totalRetrievalTimeSeconds)}</p>
                      <p className="text-steel-600">
                        {formatClock(simulationStartClock, record.startSeconds)} → {formatClock(simulationStartClock, record.endSeconds)}
                      </p>
                    </article>
                  ))}
                </div>
              </>
            )}
            <div className="mt-4 flex justify-end">
              <button type="button" onClick={() => setResultModalOpen(false)} className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700">Close</button>
            </div>
          </div>
        </div>
      )}

      {wallDraft && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/35 p-4">
          <div className="w-full max-w-md rounded-2xl border border-steel-100 bg-white p-5 shadow-panel">
            <h3 className="font-heading text-xl text-steel-900">Set Wall Length</h3>
            <p className="mt-1 text-sm text-steel-700">Enter the exact wall length in meters.</p>
            <label className="mt-3 block text-xs text-steel-700">
              Wall length (m)
              <input
                type="number"
                min={0.05}
                step={0.1}
                value={wallLengthInputM}
                onChange={(event) => setWallLengthInputM(Number(event.target.value) || 0)}
                className="mt-1 w-full rounded-lg border border-steel-200 px-3 py-2 text-sm"
              />
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setWallDraft(null);
                  setStatusMessage("Wall creation canceled.");
                }}
                className="rounded-lg border border-steel-300 px-4 py-2 text-sm text-steel-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const dx = wallDraft.end.x - wallDraft.start.x;
                  const dy = wallDraft.end.y - wallDraft.start.y;
                  const currentLengthMm = Math.sqrt(dx * dx + dy * dy) || 1;
                  const targetLengthMm = Math.max(50, Math.round(wallLengthInputM * 1000));
                  const scaleFactor = targetLengthMm / currentLengthMm;
                  const preciseEnd = {
                    x: Math.round(wallDraft.start.x + dx * scaleFactor),
                    y: Math.round(wallDraft.start.y + dy * scaleFactor)
                  };

                  const snappedEnd = getSnapPoint(preciseEnd);
                  const lengthMm = Math.max(1, Math.round(distancePx(wallDraft.start, snappedEnd.point)));
                  addWallToProject(projectId, {
                    startPoint: wallDraft.start,
                    endPoint: snappedEnd.point,
                    lengthMm,
                    thicknessMm: 120
                  });

                  setWallDraft(null);
                  setStatusMessage("Wall created.");
                }}
                className="rounded-lg bg-steel-700 px-4 py-2 text-sm font-medium text-white"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
