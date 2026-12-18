import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type WheelEvent } from "react";
import type { Cabinet } from "@/models/Cabinet";
import type { OfficeTable } from "@/models/OfficeTable";
import type { Passbox } from "@/models/Passbox";
import type { Operator } from "@/models/Operator";
import { DEFAULT_WORKSPACE_SCALE, type WorkspaceScale } from "@/models/WorkspaceScale";
import type { WorkspacePoint, WorkspaceWall } from "@/models/Wall";
import type { WorkspaceWalkPath } from "@/models/WalkPath";
import { mmToPx, pxToMm } from "@/utils/scale";
import { OPERATOR_HEIGHT_CM, OperatorSprite, type OperatorDirection } from "@/components/OperatorSprite";

export type WorkspaceToolMode = "pointer" | "select" | "pan" | "operatorPath" | "addWall" | "walkPath";
export type WorkspaceMode = "build" | "simulation";

/** How much of an object's real height is drawn as its front face (3/4 view foreshortening). */
const VERTICAL_FORESHORTEN = 0.55;
const WALL_HEIGHT_MM = 2000;

function readableTextColor(hexColor: string): string {
  const hex = hexColor.replace("#", "");
  if (hex.length !== 6) {
    return "#0f172a";
  }
  const luminance =
    (0.299 * parseInt(hex.slice(0, 2), 16) +
      0.587 * parseInt(hex.slice(2, 4), 16) +
      0.114 * parseInt(hex.slice(4, 6), 16)) /
    255;
  return luminance > 0.6 ? "#0f172a" : "#ffffff";
}

function shadeColor(hexColor: string, amount: number): string {
  const hex = hexColor.replace("#", "");
  if (hex.length !== 6) {
    return hexColor;
  }
  const channels = [0, 2, 4].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16);
    const next = amount >= 0 ? value + (255 - value) * amount : value * (1 + amount);
    return Math.round(Math.min(255, Math.max(0, next)));
  });
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

/** Objects lower on the floor must overlap the ones behind them. */
function depthZIndex(yMm: number): number {
  return 10 + Math.round(yMm / 50);
}

export type WorkspaceSelection =
  | { kind: "cabinet"; id: string }
  | { kind: "officeTable"; id: string }
  | { kind: "passbox"; id: string }
  | { kind: "operator"; id: string }
  | { kind: "wall"; id: string }
  | { kind: "walkPath"; id: string }
  | null;

interface LayoutEditorProps {
  roomWidthMm?: number;
  roomHeightMm?: number;
  cabinets?: Cabinet[];
  officeTables?: OfficeTable[];
  passboxes?: Passbox[];
  operators?: Operator[];
  walls?: WorkspaceWall[];
  walkPaths?: WorkspaceWalkPath[];
  workspaceScale?: WorkspaceScale;
  workspaceMode?: WorkspaceMode;
  simulationRunning?: boolean;
  toolMode?: WorkspaceToolMode;
  selectedOperatorId?: string | null;
  selectedEntity?: WorkspaceSelection;
  selectedEntities?: WorkspaceSelection[];
  snapToGrid?: boolean;
  gridSizeMm?: number;
  wallPreview?: { start: WorkspacePoint; end: WorkspacePoint } | null;
  walkPathPreview?: { start: WorkspacePoint; end: WorkspacePoint; widthMm: number } | null;
  snapIndicator?: WorkspacePoint | null;
  onSelectEntity?: (selection: WorkspaceSelection) => void;
  onSelectEntities?: (selection: WorkspaceSelection[]) => void;
  onCabinetMove?: (cabinetId: string, x: number, y: number) => void;
  onOfficeTableMove?: (tableId: string, x: number, y: number) => void;
  onPassboxMove?: (passboxId: string, x: number, y: number) => void;
  onWallMove?: (wallId: string, deltaX: number, deltaY: number) => void;
  onOperatorMove?: (operatorId: string, x: number, y: number) => void;
  onOperatorSelect?: (operatorId: string) => void;
  onAddPathPoint?: (operatorId: string, x: number, y: number) => void;
  onPanePoint?: (x: number, y: number) => void;
  onPointerMoveMm?: (x: number, y: number) => void;
  onElementDrop?: (item: { kind: "cabinet" | "shelf" | "hardwareCase" | "officeTable" | "passbox"; templateId: string; x: number; y: number }) => void;
}

type DragTarget =
  | { kind: "cabinet"; id: string; offsetMmX: number; offsetMmY: number }
  | { kind: "operator"; id: string; offsetMmX: number; offsetMmY: number }
  | { kind: "table" | "passbox"; id: string; offsetMmX: number; offsetMmY: number }
  | { kind: "wall"; id: string; lastMmX: number; lastMmY: number };

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2.8;

/** 100 m x 100 m starting world = 10,000 m², well past the 1,000 m² minimum. */
const MIN_WORLD_MM = 100_000;
/** Middle of the starting world; new objects spawn here so they land in view. */
export const WORLD_CENTER_MM = MIN_WORLD_MM / 2;
/** Free space kept beyond the outermost object so the world can keep growing. */
const WORLD_MARGIN_MM = 30_000;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function LayoutEditor({
  roomWidthMm,
  roomHeightMm,
  cabinets,
  officeTables,
  passboxes,
  operators,
  walls,
  walkPaths,
  workspaceScale,
  workspaceMode,
  simulationRunning,
  toolMode,
  selectedOperatorId,
  selectedEntity,
  selectedEntities,
  snapToGrid,
  gridSizeMm,
  wallPreview,
  walkPathPreview,
  snapIndicator,
  onSelectEntity,
  onSelectEntities,
  onCabinetMove,
  onOfficeTableMove,
  onPassboxMove,
  onWallMove,
  onOperatorMove,
  onOperatorSelect,
  onAddPathPoint,
  onPanePoint,
  onPointerMoveMm,
  onElementDrop
}: LayoutEditorProps) {
  const [dragTarget, setDragTarget] = useState<DragTarget | null>(null);
  const [dragMoved, setDragMoved] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [viewportTick, setViewportTick] = useState(0);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [panning, setPanning] = useState(false);
  const [selectionBox, setSelectionBox] = useState<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);
  const panOriginRef = useRef({ clientX: 0, clientY: 0, scrollLeft: 0, scrollTop: 0 });

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<HTMLDivElement | null>(null);
  const centeredRef = useRef(false);

  const safeCabinets = cabinets ?? [];
  const safeTables = officeTables ?? [];
  const safePassboxes = passboxes ?? [];
  const safeOperators = operators ?? [];
  const safeWalls = walls ?? [];
  const safeWalkPaths = walkPaths ?? [];
  const activeScale = workspaceScale ?? DEFAULT_WORKSPACE_SCALE;
  const mode = workspaceMode ?? "build";
  const isPointerMode = (toolMode ?? "pointer") === "pointer";
  const isSelectionMode = (toolMode ?? "pointer") === "select";
  const isPanMode = (toolMode ?? "pointer") === "pan";
  const canEdit = mode === "build";
  // Build mode stays flat 2D so walls and footprints are easy to place; simulation gets the 3/4 view.
  const showElevation = mode !== "build";
  const selectedKeys = useMemo(
    () => new Set((selectedEntities ?? (selectedEntity ? [selectedEntity] : [])).filter(Boolean).map((item) => `${item?.kind}:${item?.id}`)),
    [selectedEntities, selectedEntity]
  );
  const isSelected = (kind: Exclude<WorkspaceSelection, null>["kind"], id: string) => selectedKeys.has(`${kind}:${id}`);

  const roomWmm = roomWidthMm ?? 12000;
  const roomHmm = roomHeightMm ?? 9000;

  // Buildable world is far larger than the room so the layout can keep growing.
  // It auto-expands past MIN_WORLD_MM once objects approach the current edge.
  const worldExtent = useMemo(() => {
    const points: Array<{ x: number; y: number }> = [
      { x: roomWmm, y: roomHmm },
      ...safeCabinets.map((item) => ({ x: item.x + item.width, y: item.y + item.height })),
      ...safeTables.map((item) => ({ x: item.x + item.widthMm, y: item.y + item.lengthMm })),
      ...safePassboxes.map((item) => ({ x: item.x + item.widthMm, y: item.y + item.lengthMm })),
      ...safeOperators.map((item) => ({ x: item.x, y: item.y })),
      ...safeWalls.flatMap((wall) => [wall.startPoint, wall.endPoint]),
      ...safeWalkPaths.flatMap((path) => path.points)
    ];

    const maxX = points.reduce((best, point) => Math.max(best, point.x), 0);
    const maxY = points.reduce((best, point) => Math.max(best, point.y), 0);

    return {
      width: Math.max(MIN_WORLD_MM, maxX + WORLD_MARGIN_MM),
      height: Math.max(MIN_WORLD_MM, maxY + WORLD_MARGIN_MM)
    };
  }, [roomHmm, roomWmm, safeCabinets, safeOperators, safePassboxes, safeTables, safeWalkPaths, safeWalls]);

  const worldWmm = worldExtent.width;
  const worldHmm = worldExtent.height;
  const mapWidthPxBase = Math.max(900, Math.round(mmToPx(worldWmm, activeScale)));
  const mapHeightPxBase = Math.max(520, Math.round(mmToPx(worldHmm, activeScale)));
  const mapWidthPx = Math.round(mapWidthPxBase * zoom);
  const mapHeightPx = Math.round(mapHeightPxBase * zoom);

  const gridMm = Math.max(10, gridSizeMm ?? 100);

  const viewport = useMemo(() => {
    const container = viewportRef.current;
    if (!container) {
      return { left: 0, top: 0, width: 0, height: 0 };
    }

    const leftPx = container.scrollLeft / zoom;
    const topPx = container.scrollTop / zoom;
    const widthPx = container.clientWidth / zoom;
    const heightPx = container.clientHeight / zoom;
    return {
      left: pxToMm(leftPx, activeScale),
      top: pxToMm(topPx, activeScale),
      width: pxToMm(widthPx, activeScale),
      height: pxToMm(heightPx, activeScale)
    };
  }, [activeScale, viewportTick, zoom]);

  const snapMm = (value: number) => {
    if (!snapToGrid) {
      return value;
    }
    return Math.round(value / gridMm) * gridMm;
  };

  const toMmPoint = (clientX: number, clientY: number) => {
    const containerRect = viewportRef.current?.getBoundingClientRect();
    const container = viewportRef.current;
    if (!containerRect || !container) {
      return { x: 0, y: 0 };
    }

    const xOnViewport = clientX - containerRect.left;
    const yOnViewport = clientY - containerRect.top;
    const xPx = clamp((container.scrollLeft + xOnViewport) / zoom, 0, mapWidthPxBase);
    const yPx = clamp((container.scrollTop + yOnViewport) / zoom, 0, mapHeightPxBase);
    const xMm = snapMm(Math.round(pxToMm(xPx, activeScale)));
    const yMm = snapMm(Math.round(pxToMm(yPx, activeScale)));

    return {
      x: clamp(xMm, 0, worldWmm),
      y: clamp(yMm, 0, worldHmm)
    };
  };

  const handleElementDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    // The scroll frame and the map both listen, so stop the drop being handled twice.
    event.stopPropagation();
    if (!canEdit) {
      return;
    }

    const raw = event.dataTransfer.getData("application/hiss-item");
    if (!raw) {
      return;
    }

    try {
      const parsed = JSON.parse(raw) as { kind: "cabinet" | "shelf" | "hardwareCase" | "officeTable" | "passbox"; templateId: string };
      const point = toMmPoint(event.clientX, event.clientY);
      onElementDrop?.({ ...parsed, x: point.x, y: point.y });
    } catch {
      return;
    }
  };

  useEffect(() => {
    if (!dragTarget || !canEdit || !isPointerMode) {
      return;
    }

    const handleMove = (event: MouseEvent) => {
      const point = toMmPoint(event.clientX, event.clientY);
      setDragMoved(true);

      if (dragTarget.kind === "wall") {
        const nextX = Math.round(snapMm(point.x));
        const nextY = Math.round(snapMm(point.y));
        onWallMove?.(dragTarget.id, nextX - dragTarget.lastMmX, nextY - dragTarget.lastMmY);
        setDragTarget({ ...dragTarget, lastMmX: nextX, lastMmY: nextY });
        return;
      }

      const nextX = Math.max(0, Math.round(snapMm(point.x - dragTarget.offsetMmX)));
      const nextY = Math.max(0, Math.round(snapMm(point.y - dragTarget.offsetMmY)));

      if (dragTarget.kind === "cabinet") {
        onCabinetMove?.(dragTarget.id, nextX, nextY);
        return;
      }

      if (dragTarget.kind === "table") {
        onOfficeTableMove?.(dragTarget.id, nextX, nextY);
        return;
      }

      if (dragTarget.kind === "passbox") {
        onPassboxMove?.(dragTarget.id, nextX, nextY);
        return;
      }

      onOperatorMove?.(dragTarget.id, nextX, nextY);
    };

    const handleUp = () => {
      setDragTarget(null);
      setTimeout(() => setDragMoved(false), 0);
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [canEdit, dragTarget, isPointerMode, onCabinetMove, onOfficeTableMove, onOperatorMove, onPassboxMove, onWallMove]);

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) {
      return;
    }

    const update = () => setViewportTick((value) => value + 1);
    container.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      container.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  // Open looking at the middle of the world rather than its top-left corner.
  // Re-applies while the map is still settling, until the user moves the view.
  useEffect(() => {
    const container = viewportRef.current;
    if (!container || centeredRef.current || mapWidthPx === 0) {
      return;
    }

    container.scrollLeft = Math.max(0, (mapWidthPx - container.clientWidth) / 2);
    container.scrollTop = Math.max(0, (mapHeightPx - container.clientHeight) / 2);
    setViewportTick((value) => value + 1);
  }, [mapHeightPx, mapWidthPx]);

  const baseGridPx = Math.max(8, Math.round(mmToPx(gridMm, activeScale) * zoom));
  const simTilePx = Math.max(6, Math.round(mmToPx(500, activeScale) * zoom));
  const mapBackgroundStyle = useMemo(() => {
    if (mode === "simulation") {
      return {
        backgroundColor: "#e3e5e4",
        backgroundImage: `
          repeating-linear-gradient(0deg, rgba(94, 104, 104, 0.22) 0, rgba(94, 104, 104, 0.22) 1px, transparent 1px, transparent ${simTilePx}px),
          repeating-linear-gradient(90deg, rgba(94, 104, 104, 0.22) 0, rgba(94, 104, 104, 0.22) 1px, transparent 1px, transparent ${simTilePx}px)
        `
      };
    }

    return {
      backgroundColor: "#f6f4e8",
      backgroundImage: `
        radial-gradient(circle at 20% 20%, rgba(240, 230, 192, 0.45) 0, rgba(240, 230, 192, 0) 28%),
        ${mode === "build" ? `repeating-linear-gradient(0deg, rgba(146, 126, 72, 0.1) 0, rgba(146, 126, 72, 0.1) 1px, transparent 1px, transparent ${baseGridPx}px),` : ""}
        ${mode === "build" ? `repeating-linear-gradient(90deg, rgba(146, 126, 72, 0.1) 0, rgba(146, 126, 72, 0.1) 1px, transparent 1px, transparent ${baseGridPx}px)` : ""}
      `
    };
  }, [baseGridPx, mode, simTilePx]);

  const fitToScreen = () => {
    const container = viewportRef.current;
    if (!container) {
      return;
    }

    centeredRef.current = true;

    const fitZoom = clamp(
      Math.min(container.clientWidth / mapWidthPxBase, container.clientHeight / mapHeightPxBase),
      MIN_ZOOM,
      MAX_ZOOM
    );

    setZoom(fitZoom);
    requestAnimationFrame(() => {
      if (!viewportRef.current) {
        return;
      }
      const contentWidth = mapWidthPxBase * fitZoom;
      const contentHeight = mapHeightPxBase * fitZoom;
      viewportRef.current.scrollLeft = Math.max(0, (contentWidth - viewportRef.current.clientWidth) / 2);
      viewportRef.current.scrollTop = Math.max(0, (contentHeight - viewportRef.current.clientHeight) / 2);
      setViewportTick((value) => value + 1);
    });
  };

  const setZoomAroundViewportCenter = (nextZoom: number) => {
    const container = viewportRef.current;
    centeredRef.current = true;
    if (!container) {
      setZoom(nextZoom);
      return;
    }

    const centerX = container.clientWidth / 2;
    const centerY = container.clientHeight / 2;
    const worldX = (container.scrollLeft + centerX) / zoom;
    const worldY = (container.scrollTop + centerY) / zoom;

    setZoom(nextZoom);
    requestAnimationFrame(() => {
      if (!viewportRef.current) {
        return;
      }
      viewportRef.current.scrollLeft = worldX * nextZoom - centerX;
      viewportRef.current.scrollTop = worldY * nextZoom - centerY;
      setViewportTick((value) => value + 1);
    });
  };

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey && !event.metaKey) {
      return;
    }

    event.preventDefault();
    centeredRef.current = true;

    const container = viewportRef.current;
    if (!container) {
      return;
    }

    const rect = container.getBoundingClientRect();
    const cursorX = event.clientX - rect.left;
    const cursorY = event.clientY - rect.top;
    const worldX = (container.scrollLeft + cursorX) / zoom;
    const worldY = (container.scrollTop + cursorY) / zoom;

    const nextZoom = clamp(Number((zoom * Math.exp(-event.deltaY * 0.0015)).toFixed(3)), MIN_ZOOM, MAX_ZOOM);
    if (nextZoom === zoom) {
      return;
    }

    setZoom(nextZoom);
    requestAnimationFrame(() => {
      if (!viewportRef.current) {
        return;
      }
      viewportRef.current.scrollLeft = worldX * nextZoom - cursorX;
      viewportRef.current.scrollTop = worldY * nextZoom - cursorY;
      setViewportTick((value) => value + 1);
    });
  };

  const startPan = (event: ReactMouseEvent<HTMLDivElement>) => {
    const container = viewportRef.current;
    if (!isPanMode || !container) {
      return;
    }

    event.preventDefault();
    centeredRef.current = true;
    panOriginRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      scrollLeft: container.scrollLeft,
      scrollTop: container.scrollTop
    };
    setPanning(true);
  };

  useEffect(() => {
    if (!panning) {
      return;
    }

    const handleMove = (event: MouseEvent) => {
      const container = viewportRef.current;
      if (!container) {
        return;
      }

      const origin = panOriginRef.current;
      container.scrollLeft = origin.scrollLeft - (event.clientX - origin.clientX);
      container.scrollTop = origin.scrollTop - (event.clientY - origin.clientY);
      setViewportTick((value) => value + 1);
    };

    const handleUp = () => setPanning(false);

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [panning]);

  const handlePaneClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (dragMoved || isPanMode) {
      return;
    }

    const point = toMmPoint(event.clientX, event.clientY);
    onPanePoint?.(point.x, point.y);

    if ((toolMode ?? "pointer") === "operatorPath" && selectedOperatorId) {
      onAddPathPoint?.(selectedOperatorId, point.x, point.y);
    }

    if ((toolMode ?? "pointer") === "pointer") {
      onSelectEntity?.(null);
    }
  };

  const selectMarqueeContents = (box: { startX: number; startY: number; currentX: number; currentY: number }) => {
    const left = Math.min(box.startX, box.currentX);
    const right = Math.max(box.startX, box.currentX);
    const top = Math.min(box.startY, box.currentY);
    const bottom = Math.max(box.startY, box.currentY);
    const intersects = (x: number, y: number, width: number, height: number) =>
      x <= right && x + width >= left && y <= bottom && y + height >= top;
    const selections: Exclude<WorkspaceSelection, null>[] = [];

    safeCabinets.forEach((item) => {
      if (intersects(mmToPx(item.x, activeScale) * zoom, mmToPx(item.y, activeScale) * zoom, mmToPx(item.width, activeScale) * zoom, mmToPx(item.height, activeScale) * zoom)) {
        selections.push({ kind: "cabinet", id: item.id });
      }
    });
    safeTables.forEach((item) => {
      if (intersects(mmToPx(item.x, activeScale) * zoom, mmToPx(item.y, activeScale) * zoom, mmToPx(item.widthMm, activeScale) * zoom, mmToPx(item.lengthMm, activeScale) * zoom)) {
        selections.push({ kind: "officeTable", id: item.id });
      }
    });
    safePassboxes.forEach((item) => {
      if (intersects(mmToPx(item.x, activeScale) * zoom, mmToPx(item.y, activeScale) * zoom, mmToPx(item.widthMm, activeScale) * zoom, mmToPx(item.lengthMm, activeScale) * zoom)) {
        selections.push({ kind: "passbox", id: item.id });
      }
    });
    safeOperators.forEach((item) => {
      const point = item.currentPosition ?? { x: item.x, y: item.y };
      if (intersects(mmToPx(point.x, activeScale) * zoom - 18, mmToPx(point.y, activeScale) * zoom - 36, 36, 36)) {
        selections.push({ kind: "operator", id: item.id });
      }
    });
    safeWalls.forEach((item) => {
      const x = mmToPx(Math.min(item.startPoint.x, item.endPoint.x), activeScale) * zoom - 12;
      const y = mmToPx(Math.min(item.startPoint.y, item.endPoint.y), activeScale) * zoom - 12;
      const width = Math.abs(mmToPx(item.endPoint.x - item.startPoint.x, activeScale) * zoom) + 24;
      const height = Math.abs(mmToPx(item.endPoint.y - item.startPoint.y, activeScale) * zoom) + 24;
      if (intersects(x, y, width, height)) selections.push({ kind: "wall", id: item.id });
    });
    safeWalkPaths.forEach((item) => {
      const points = item.points;
      const xValues = points.map((point) => mmToPx(point.x, activeScale) * zoom);
      const yValues = points.map((point) => mmToPx(point.y, activeScale) * zoom);
      if (xValues.length > 0 && intersects(Math.min(...xValues), Math.min(...yValues), Math.max(...xValues) - Math.min(...xValues), Math.max(...yValues) - Math.min(...yValues))) {
        selections.push({ kind: "walkPath", id: item.id });
      }
    });

    onSelectEntities?.(selections);
  };

  useEffect(() => {
    if (!selectionBox) return;

    const handleMove = (event: MouseEvent) => {
      const map = mapRef.current;
      if (!map) return;
      const rect = map.getBoundingClientRect();
      if (Math.abs(event.clientX - rect.left - selectionBox.startX) > 3 || Math.abs(event.clientY - rect.top - selectionBox.startY) > 3) {
        setDragMoved(true);
      }
      setSelectionBox((current) => current ? { ...current, currentX: event.clientX - rect.left, currentY: event.clientY - rect.top } : null);
    };
    const handleUp = () => {
      const current = selectionBox;
      setSelectionBox(null);
      if (current) selectMarqueeContents(current);
      setTimeout(() => setDragMoved(false), 0);
    };
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [selectionBox]);

  const onDragStartEntity = (
    event: ReactMouseEvent,
    kind: DragTarget["kind"],
    id: string,
    objectMm: { x: number; y: number }
  ) => {
    event.stopPropagation();
    if (!canEdit || (!isPointerMode && !isSelectionMode)) {
      return;
    }

    const point = toMmPoint(event.clientX, event.clientY);
    if (kind === "wall") {
      setDragTarget({ kind, id, lastMmX: point.x, lastMmY: point.y });
      return;
    }

    setDragTarget({ kind, id, offsetMmX: point.x - objectMm.x, offsetMmY: point.y - objectMm.y });
  };

  const miniScale = Math.min(180 / mapWidthPxBase, 120 / mapHeightPxBase);
  const miniWidth = Math.round(mapWidthPxBase * miniScale);
  const miniHeight = Math.round(mapHeightPxBase * miniScale);
  const rulerStepMm = 5000;
  const horizontalRulerStart = Math.max(0, Math.floor(viewport.left / rulerStepMm) - 1);
  const horizontalRulerEnd = Math.ceil((viewport.left + viewport.width) / rulerStepMm) + 1;
  const verticalRulerStart = Math.max(0, Math.floor(viewport.top / rulerStepMm) - 1);
  const verticalRulerEnd = Math.ceil((viewport.top + viewport.height) / rulerStepMm) + 1;

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
    <div className="relative min-h-0 flex-1 w-full rounded-2xl border border-[#d7c99a] shadow-panel">
      <div className="numeric-readout pointer-events-none absolute left-7 right-0 top-0 z-10 h-6 overflow-hidden border-b border-[#aeb6b5] bg-[#f4f5f4] text-[9px] text-[#52605f]">
        {Array.from({ length: Math.max(0, horizontalRulerEnd - horizontalRulerStart + 1) }, (_value, index) => {
          const valueMm = (horizontalRulerStart + index) * rulerStepMm;
          const left = (mmToPx(valueMm, activeScale) - mmToPx(viewport.left, activeScale)) * zoom;
          return (
            <div key={valueMm} className="absolute bottom-0 h-full" style={{ left }}>
              <span className="absolute bottom-1 left-1 whitespace-nowrap">{valueMm / 1000} m</span>
              <span className="absolute bottom-0 left-0 h-2 border-l border-[#7c8988]" />
            </div>
          );
        })}
      </div>
      <div className="numeric-readout pointer-events-none absolute bottom-0 left-0 top-6 z-10 w-7 overflow-hidden border-r border-[#aeb6b5] bg-[#f4f5f4] text-[9px] text-[#52605f]">
        {Array.from({ length: Math.max(0, verticalRulerEnd - verticalRulerStart + 1) }, (_value, index) => {
          const valueMm = (verticalRulerStart + index) * rulerStepMm;
          const top = (mmToPx(valueMm, activeScale) - mmToPx(viewport.top, activeScale)) * zoom;
          return (
            <div key={valueMm} className="absolute right-0 w-full" style={{ top }}>
              <span className="absolute right-1 top-1 whitespace-nowrap">{valueMm / 1000} m</span>
              <span className="absolute right-0 top-0 w-2 border-t border-[#7c8988]" />
            </div>
          );
        })}
      </div>
      <div
        ref={viewportRef}
        className="layout-canvas-frame canvas-hide-scrollbar absolute bottom-0 left-7 right-0 top-6 overflow-auto rounded-br-2xl"
        style={{
          backgroundColor: mapBackgroundStyle.backgroundColor,
          backgroundImage: mapBackgroundStyle.backgroundImage,
          backgroundAttachment: "local",
          cursor: isPanMode ? (panning ? "grabbing" : "grab") : undefined
        }}
        onWheel={handleWheel}
        onMouseDown={startPan}
        onDrop={handleElementDrop}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = canEdit ? "move" : "none";
        }}
      >
        <div
          ref={mapRef}
          className="relative"
          style={{ width: mapWidthPx, height: mapHeightPx, isolation: "isolate" }}
          onClick={handlePaneClick}
          onMouseDown={(event) => {
            const targetIsBlankCanvas = event.target === event.currentTarget || (event.target as Element).tagName?.toLowerCase() === "svg";
            if (!canEdit || (!isPointerMode && !isSelectionMode) || (!isSelectionMode && !targetIsBlankCanvas)) return;
            const rect = event.currentTarget.getBoundingClientRect();
            setSelectionBox({
              startX: event.clientX - rect.left,
              startY: event.clientY - rect.top,
              currentX: event.clientX - rect.left,
              currentY: event.clientY - rect.top
            });
          }}
          onMouseMove={(event) => {
            const point = toMmPoint(event.clientX, event.clientY);
            onPointerMoveMm?.(point.x, point.y);
          }}
          onDrop={handleElementDrop}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = canEdit ? "move" : "none";
          }}
        >
          {selectionBox && (
            <div
              className="pointer-events-none absolute z-20 border-2 border-[#1d6fa5] bg-[#4ea3d51f]"
              style={{
                left: Math.min(selectionBox.startX, selectionBox.currentX),
                top: Math.min(selectionBox.startY, selectionBox.currentY),
                width: Math.abs(selectionBox.currentX - selectionBox.startX),
                height: Math.abs(selectionBox.currentY - selectionBox.startY)
              }}
            />
          )}
          <svg
            className="absolute inset-0 h-full w-full"
            onMouseDown={(event) => {
              if (!canEdit || !isSelectionMode || (event.target as Element).tagName?.toLowerCase() !== "svg") return;
              const rect = event.currentTarget.parentElement?.getBoundingClientRect();
              if (!rect) return;
              setSelectionBox({
                startX: event.clientX - rect.left,
                startY: event.clientY - rect.top,
                currentX: event.clientX - rect.left,
                currentY: event.clientY - rect.top
              });
            }}
          >
            {safeWalkPaths
              .filter((path) => path.points.length >= 2)
              .map((path) => {
                const start = path.points[0];
                const end = path.points[path.points.length - 1];
                if (!start || !end) {
                  return null;
                }

                const selected = isSelected("walkPath", path.id);

                return (
                  <line
                    key={path.id}
                    x1={mmToPx(start.x, activeScale) * zoom}
                    y1={mmToPx(start.y, activeScale) * zoom}
                    x2={mmToPx(end.x, activeScale) * zoom}
                    y2={mmToPx(end.y, activeScale) * zoom}
                    stroke={selected ? "rgba(30, 136, 229, 0.9)" : "rgba(47, 112, 196, 0.55)"}
                    strokeWidth={Math.max(10, mmToPx(path.widthMm, activeScale) * zoom)}
                    strokeLinecap="round"
                    strokeDasharray="18 12"
                    style={{ cursor: canEdit ? "pointer" : "default" }}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelectEntity?.({ kind: "walkPath", id: path.id });
                    }}
                  />
                );
              })}

            {safeWalls.map((wall) => {
              const selected = isSelected("wall", wall.id);
              const x1 = mmToPx(wall.startPoint.x, activeScale) * zoom;
              const y1 = mmToPx(wall.startPoint.y, activeScale) * zoom;
              const x2 = mmToPx(wall.endPoint.x, activeScale) * zoom;
              const y2 = mmToPx(wall.endPoint.y, activeScale) * zoom;
              const facePx = mmToPx(WALL_HEIGHT_MM * VERTICAL_FORESHORTEN, activeScale) * zoom;
              const halfThicknessPx = Math.max(1.5, (mmToPx(wall.thicknessMm, activeScale) * zoom) / 2);
              const length = Math.hypot(x2 - x1, y2 - y1) || 1;
              const normalX = (-(y2 - y1) / length) * halfThicknessPx;
              const normalY = ((x2 - x1) / length) * halfThicknessPx;
              const footprint = [
                { x: x1 + normalX, y: y1 + normalY },
                { x: x2 + normalX, y: y2 + normalY },
                { x: x2 - normalX, y: y2 - normalY },
                { x: x1 - normalX, y: y1 - normalY }
              ];
              const toPoints = (points: Array<{ x: number; y: number }>) =>
                points.map((point) => `${point.x},${point.y}`).join(" ");

              return (
                <g key={wall.id}>
                  {/* Each footprint edge extruded downwards; the opaque union forms the wall silhouette. */}
                  {showElevation &&
                    footprint.map((corner, index) => {
                      const next = footprint[(index + 1) % footprint.length];
                      return (
                        <polygon
                          key={`${wall.id}-face-${index}`}
                          points={toPoints([
                            corner,
                            next,
                            { x: next.x, y: next.y + facePx },
                            { x: corner.x, y: corner.y + facePx }
                          ])}
                          fill={selected ? "#8c3b3b" : "#7a6340"}
                          pointerEvents="none"
                        />
                      );
                    })}
                  <polygon
                    points={toPoints(footprint)}
                    fill={selected ? "#a52222" : showElevation ? "#b08f55" : "#5a4526"}
                    pointerEvents="none"
                  />
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="transparent"
                    strokeWidth={Math.max(22, mmToPx(wall.thicknessMm, activeScale) * zoom + 14)}
                    strokeLinecap="round"
                    pointerEvents="stroke"
                    style={{ cursor: canEdit ? "pointer" : "default" }}
                    onMouseDown={(event) => {
                      onDragStartEntity(event as unknown as ReactMouseEvent, "wall", wall.id, wall.startPoint);
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelectEntity?.({ kind: "wall", id: wall.id });
                    }}
                  />
                </g>
              );
            })}

            {wallPreview && (
              <line
                x1={mmToPx(wallPreview.start.x, activeScale) * zoom}
                y1={mmToPx(wallPreview.start.y, activeScale) * zoom}
                x2={mmToPx(wallPreview.end.x, activeScale) * zoom}
                y2={mmToPx(wallPreview.end.y, activeScale) * zoom}
                stroke="#5f3f20"
                strokeWidth={8}
                strokeDasharray="6 8"
              />
            )}

            {walkPathPreview && (
              <line
                x1={mmToPx(walkPathPreview.start.x, activeScale) * zoom}
                y1={mmToPx(walkPathPreview.start.y, activeScale) * zoom}
                x2={mmToPx(walkPathPreview.end.x, activeScale) * zoom}
                y2={mmToPx(walkPathPreview.end.y, activeScale) * zoom}
                stroke="rgba(47, 112, 196, 0.45)"
                strokeWidth={Math.max(10, mmToPx(walkPathPreview.widthMm, activeScale) * zoom)}
                strokeLinecap="round"
                strokeDasharray="14 10"
              />
            )}

            {safeOperators.map((operator) => {
              const points = [{ x: operator.x, y: operator.y }, ...operator.path];
              if (points.length < 2) {
                return null;
              }

              return (
                <polyline
                  key={`path-${operator.id}`}
                  points={points
                    .map((point) => `${mmToPx(point.x, activeScale) * zoom},${mmToPx(point.y, activeScale) * zoom}`)
                    .join(" ")}
                  fill="none"
                  stroke="rgba(21, 95, 172, 0.7)"
                  strokeWidth={2}
                  strokeDasharray="6 8"
                />
              );
            })}

            {snapIndicator && (
              <circle
                cx={mmToPx(snapIndicator.x, activeScale) * zoom}
                cy={mmToPx(snapIndicator.y, activeScale) * zoom}
                r={6}
                fill="#22c55e"
                stroke="white"
                strokeWidth={2}
              />
            )}
          </svg>

          {safeTables.map((table) => {
            const widthPx = mmToPx(table.widthMm, activeScale) * zoom;
            const depthPx = mmToPx(table.lengthMm, activeScale) * zoom;
            const facePx = mmToPx((table.heightMm ?? 750) * VERTICAL_FORESHORTEN, activeScale) * zoom;
            const selected = isSelected("officeTable", table.id);
            const bodyColor = "#bf8e57";

            return (
              <button
                key={table.id}
                type="button"
                onMouseDown={(event) => onDragStartEntity(event, "table", table.id, { x: table.x, y: table.y })}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectEntity?.({ kind: "officeTable", id: table.id });
                }}
                className={`canvas-no-jitter absolute border ${selected ? "is-selected" : ""} ${showElevation ? "rounded-t-sm" : "flex items-center justify-center overflow-hidden rounded-sm px-1 text-center text-[10px] font-semibold leading-tight"}`}
                style={{
                  left: mmToPx(table.x, activeScale) * zoom,
                  top: mmToPx(table.y, activeScale) * zoom,
                  width: widthPx,
                  height: depthPx,
                  zIndex: depthZIndex(table.y),
                  backgroundColor: showElevation ? shadeColor(bodyColor, 0.22) : bodyColor,
                  color: readableTextColor(bodyColor),
                  borderColor: selected ? "#0f355f" : shadeColor(bodyColor, -0.45),
                  cursor: canEdit && isPointerMode ? "move" : "default"
                }}
                title={table.name}
              >
                {showElevation ? (
                  <span
                    className="absolute left-0 right-0 top-full flex items-center justify-center overflow-hidden rounded-b-sm border border-t-0 px-1 text-center text-[10px] font-semibold leading-tight"
                    style={{
                      height: facePx,
                      backgroundColor: bodyColor,
                      borderColor: selected ? "#0f355f" : shadeColor(bodyColor, -0.45),
                      color: readableTextColor(bodyColor)
                    }}
                  >
                    <span className="truncate">{table.name}</span>
                  </span>
                ) : (
                  <span className="truncate">{table.name}</span>
                )}
              </button>
            );
          })}

          {safePassboxes.map((passbox) => {
            const widthPx = mmToPx(passbox.widthMm, activeScale) * zoom;
            const depthPx = mmToPx(passbox.lengthMm, activeScale) * zoom;
            const facePx = mmToPx(passbox.heightMm * VERTICAL_FORESHORTEN, activeScale) * zoom;
            const selected = isSelected("passbox", passbox.id);
            const bodyColor = "#8fb9b2";

            return (
              <button
                key={passbox.id}
                type="button"
                onMouseDown={(event) => onDragStartEntity(event, "passbox", passbox.id, { x: passbox.x, y: passbox.y })}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectEntity?.({ kind: "passbox", id: passbox.id });
                }}
                className={`canvas-no-jitter absolute border ${selected ? "is-selected" : ""} ${showElevation ? "rounded-t-sm" : "flex items-center justify-center overflow-hidden rounded-sm px-1 text-center text-[10px] font-semibold leading-tight"}`}
                style={{
                  left: mmToPx(passbox.x, activeScale) * zoom,
                  top: mmToPx(passbox.y, activeScale) * zoom,
                  width: widthPx,
                  height: depthPx,
                  zIndex: depthZIndex(passbox.y),
                  backgroundColor: showElevation ? shadeColor(bodyColor, 0.22) : bodyColor,
                  color: readableTextColor(bodyColor),
                  borderColor: selected ? "#0f355f" : shadeColor(bodyColor, -0.45),
                  cursor: canEdit && isPointerMode ? "move" : "default"
                }}
                title={passbox.name}
              >
                {showElevation ? (
                  <span
                    className="absolute left-0 right-0 top-full flex items-center justify-center overflow-hidden rounded-b-sm border border-t-0 px-1 text-center text-[10px] font-semibold leading-tight"
                    style={{
                      height: facePx,
                      backgroundColor: bodyColor,
                      borderColor: selected ? "#0f355f" : shadeColor(bodyColor, -0.45),
                      color: readableTextColor(bodyColor)
                    }}
                  >
                    <span className="truncate">{passbox.name}</span>
                  </span>
                ) : (
                  <span className="truncate">{passbox.name}</span>
                )}
              </button>
            );
          })}

          {safeCabinets.map((cabinet) => {
            const facing = cabinet.facing ?? "south";
            // East/west facing turns the unit a quarter turn, so its footprint swaps axes.
            const turned = facing === "east" || facing === "west";
            const widthPx = mmToPx(turned ? cabinet.height : cabinet.width, activeScale) * zoom;
            const depthPx = mmToPx(turned ? cabinet.width : cabinet.height, activeScale) * zoom;
            const isShelf = cabinet.storageType === "shelf";
            const bodyColor = cabinet.bodyColor ?? (isShelf ? "#8b6f47" : "#5f85b5");
            const facePx = mmToPx((cabinet.unitHeightMm ?? 1800) * VERTICAL_FORESHORTEN, activeScale) * zoom;
            const selected = isSelected("cabinet", cabinet.id);
            const borderColor = selected ? "#0f355f" : cabinet.trimColor ?? shadeColor(bodyColor, -0.45);
            const frontEdgeStyle: CSSProperties = {
              position: "absolute",
              backgroundColor: shadeColor(bodyColor, -0.55),
              ...(facing === "north"
                ? { left: 0, right: 0, top: 0, height: 3 }
                : facing === "south"
                  ? { left: 0, right: 0, bottom: 0, height: 3 }
                  : facing === "east"
                    ? { top: 0, bottom: 0, right: 0, width: 3 }
                    : { top: 0, bottom: 0, left: 0, width: 3 })
            };

            return (
              <button
                key={cabinet.id}
                type="button"
                onMouseDown={(event) => onDragStartEntity(event, "cabinet", cabinet.id, { x: cabinet.x, y: cabinet.y })}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectEntity?.({ kind: "cabinet", id: cabinet.id });
                }}
                className={`canvas-no-jitter absolute border ${selected ? "is-selected" : ""} ${showElevation ? "rounded-t-sm" : "flex items-center justify-center overflow-hidden rounded-sm px-1 text-center text-[10px] font-semibold leading-tight"}`}
                style={{
                  left: mmToPx(cabinet.x, activeScale) * zoom,
                  top: mmToPx(cabinet.y, activeScale) * zoom,
                  width: widthPx,
                  height: depthPx,
                  zIndex: depthZIndex(cabinet.y),
                  backgroundColor: showElevation ? shadeColor(bodyColor, 0.22) : bodyColor,
                  color: readableTextColor(bodyColor),
                  borderColor,
                  cursor: canEdit && isPointerMode ? "move" : "default"
                }}
                title={`${cabinet.name} (faces ${facing})`}
              >
                <span style={frontEdgeStyle} />
                {showElevation ? (
                  <span
                    className="absolute left-0 right-0 top-full flex items-center justify-center overflow-hidden rounded-b-sm border border-t-0 px-1 text-center text-[10px] font-semibold leading-tight"
                    style={{
                      height: facePx,
                      backgroundColor: bodyColor,
                      borderColor,
                      color: readableTextColor(bodyColor)
                    }}
                  >
                    <span className="truncate">{cabinet.name}</span>
                  </span>
                ) : (
                  <span className="truncate">{cabinet.name}</span>
                )}
              </button>
            );
          })}

          {safeOperators.map((operator) => {
            const point = operator.currentPosition ?? { x: operator.x, y: operator.y };
            const selected = isSelected("operator", operator.id);
            const target = operator.targetPosition;
            const isWalking = Boolean(
              simulationRunning &&
              target &&
              Math.hypot((target.x ?? point.x) - point.x, (target.y ?? point.y) - point.y) > 20
            );
            const movementState = operator.carryingHardwareCase
              ? "Carrying"
              : simulationRunning
                ? isWalking
                  ? "Walking"
                  : "Waiting"
                : "Idle";
            const heightCm = OPERATOR_HEIGHT_CM[operator.gender] ?? OPERATOR_HEIGHT_CM.other;
            const heightPx = Math.max(18, mmToPx(heightCm * 10, activeScale) * zoom);
            const spriteWidthPx = Math.max(14, Math.round(heightPx * 0.62));
            const headingX = (target?.x ?? point.x) - point.x;
            const headingY = (target?.y ?? point.y) - point.y;
            const facingDirection: OperatorDirection =
              Math.abs(headingX) > Math.abs(headingY)
                ? headingX > 0
                  ? "east"
                  : "west"
                : headingY < 0
                  ? "north"
                  : "south";

            return (
              <button
                key={operator.id}
                type="button"
                onMouseDown={(event) => onDragStartEntity(event, "operator", operator.id, { x: point.x, y: point.y })}
                onClick={(event) => {
                  event.stopPropagation();
                  onOperatorSelect?.(operator.id);
                  onSelectEntity?.({ kind: "operator", id: operator.id });
                }}
                className="canvas-entity absolute flex flex-col items-center"
                style={{
                  left: mmToPx(point.x, activeScale) * zoom - spriteWidthPx / 2,
                  top: mmToPx(point.y, activeScale) * zoom - heightPx,
                  width: spriteWidthPx,
                  zIndex: depthZIndex(point.y) + 1,
                  cursor: canEdit && isPointerMode ? "move" : "default"
                }}
                title={`${operator.name} (${movementState})`}
              >
                <OperatorSprite
                  heightPx={heightPx}
                  gender={operator.gender}
                  carrying={operator.carryingHardwareCase}
                  walking={isWalking}
                  direction={facingDirection}
                  selected={selected || operator.id === selectedOperatorId}
                />
                <span className="mt-0.5 whitespace-nowrap rounded bg-[#194f86] px-1 text-[9px] font-semibold text-white shadow">
                  {operator.name}
                </span>
              </button>
            );
          })}

          <div className="pointer-events-none absolute bottom-2 right-2 rounded-md bg-black/45 px-2 py-1 text-[10px] text-white">
            {mode === "build" ? "Build Mode" : "Simulation Mode"}
          </div>
        </div>
      </div>

      {minimapOpen && (
      <div className="absolute bottom-3 right-3 z-20 rounded-md border border-steel-300 bg-white/95 p-2 shadow">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-steel-600">Minimap</p>
          <button
            type="button"
            onClick={() => setMinimapOpen(false)}
            className="rounded border border-steel-300 px-1 text-[10px] leading-none hover:bg-steel-50"
            aria-label="Close minimap"
          >
            ✕
          </button>
        </div>
        <div className="relative mt-1 overflow-hidden rounded border border-steel-200 bg-[#f7f1de]" style={{ width: miniWidth, height: miniHeight }}>
          {safeWalls.map((wall) => (
            <div
              key={`mini-wall-${wall.id}`}
              className="absolute bg-[#7c5f2b]"
              style={{
                left: mmToPx(Math.min(wall.startPoint.x, wall.endPoint.x), activeScale) * miniScale,
                top: mmToPx(Math.min(wall.startPoint.y, wall.endPoint.y), activeScale) * miniScale,
                width: Math.max(2, Math.abs(mmToPx(wall.endPoint.x - wall.startPoint.x, activeScale)) * miniScale),
                height: Math.max(2, Math.abs(mmToPx(wall.endPoint.y - wall.startPoint.y, activeScale)) * miniScale)
              }}
            />
          ))}

          {safeCabinets.map((cabinet) => (
            <div
              key={`mini-cabinet-${cabinet.id}`}
              className="absolute rounded-sm bg-[#6b8fbd]"
              style={{
                left: mmToPx(cabinet.x, activeScale) * miniScale,
                top: mmToPx(cabinet.y, activeScale) * miniScale,
                width: Math.max(3, mmToPx(cabinet.width, activeScale) * miniScale),
                height: Math.max(3, mmToPx(cabinet.height, activeScale) * miniScale)
              }}
            />
          ))}

          {safeTables.map((table) => (
            <div
              key={`mini-table-${table.id}`}
              className="absolute rounded-sm bg-[#b78652]"
              style={{
                left: mmToPx(table.x, activeScale) * miniScale,
                top: mmToPx(table.y, activeScale) * miniScale,
                width: Math.max(3, mmToPx(table.widthMm, activeScale) * miniScale),
                height: Math.max(3, mmToPx(table.lengthMm, activeScale) * miniScale)
              }}
            />
          ))}

          {safeOperators.map((operator) => {
            const point = operator.currentPosition ?? { x: operator.x, y: operator.y };
            return (
              <div
                key={`mini-op-${operator.id}`}
                className="absolute h-2 w-2 rounded-full bg-[#114a86]"
                style={{
                  left: mmToPx(point.x, activeScale) * miniScale - 1,
                  top: mmToPx(point.y, activeScale) * miniScale - 1
                }}
              />
            );
          })}

          <div
            className="pointer-events-none absolute border border-[#1d4c82] bg-[#7db4ef]/20"
            style={{
              left: mmToPx(viewport.left, activeScale) * miniScale,
              top: mmToPx(viewport.top, activeScale) * miniScale,
              width: Math.max(8, mmToPx(viewport.width, activeScale) * miniScale),
              height: Math.max(8, mmToPx(viewport.height, activeScale) * miniScale)
            }}
          />
        </div>
      </div>
      )}
    </div>

    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-steel-200 bg-white p-2 text-xs">
      <button
        type="button"
        onClick={() => setZoomAroundViewportCenter(clamp(zoom + 0.1, MIN_ZOOM, MAX_ZOOM))}
        className="rounded border border-steel-300 px-2 py-1 hover:bg-steel-50"
      >
        Zoom In
      </button>
      <button
        type="button"
        onClick={() => setZoomAroundViewportCenter(clamp(zoom - 0.1, MIN_ZOOM, MAX_ZOOM))}
        className="rounded border border-steel-300 px-2 py-1 hover:bg-steel-50"
      >
        Zoom Out
      </button>
      <button
        type="button"
        onClick={fitToScreen}
        className="rounded border border-steel-300 px-2 py-1 hover:bg-steel-50"
      >
        Fit To Screen
      </button>
            <p className="numeric-readout self-center text-steel-700">{Math.round(zoom * 100)}%</p>
      <button
        type="button"
        onClick={() => setMinimapOpen((value) => !value)}
        className={`ml-auto rounded border px-2 py-1 ${minimapOpen ? "border-steel-700 bg-steel-700 text-white" : "border-steel-300"}`}
        aria-label="Toggle minimap"
        title="Toggle minimap"
      >
        🗺️
      </button>
    </div>
    </div>
  );
}
