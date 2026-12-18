import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { Project } from "@/models/Project";
import type { Room, RoomTemplate } from "@/models/Room";
import type { CabinetTemplate } from "@/models/Cabinet";
import type { Cabinet } from "@/models/Cabinet";
import type { Shelf, ShelfFacing, ShelfTemplate } from "@/models/Shelf";
import type { Hardware, HardwareTemplate } from "@/models/Hardware";
import type { Handler, HandlerTemplate } from "@/models/Handler";
import type { Operator, OperatorGender, OperatorPathPoint } from "@/models/Operator";
import type { TaskSet, TaskSetItem, TaskStep } from "@/models/Task";
import { DEFAULT_SCAN_SECONDS_PER_HARDWARE } from "@/models/Task";
import type { ProjectWorkspace } from "@/models/Workspace";
import { DEFAULT_WORKSPACE_SCALE } from "@/models/WorkspaceScale";
import type { WorkspaceWall } from "@/models/Wall";
import type { WorkspaceWalkPath } from "@/models/WalkPath";
import type { OfficeTable } from "@/models/OfficeTable";
import type { Passbox } from "@/models/Passbox";
import { createProjectDraft } from "@/services/projectService";
import type { AppSnapshot } from "@/services/projectFileService";
import { createId } from "@/utils/id";

interface TemplateLibrary {
  rooms: RoomTemplate[];
  cabinets: CabinetTemplate[];
  shelves: ShelfTemplate[];
  hardware: HardwareTemplate[];
  handlers: HandlerTemplate[];
}

interface AppState {
  projects: Project[];
  selectedProjectId: string | null;
  templates: TemplateLibrary;
  workspaces: Record<string, ProjectWorkspace>;
  undoLastAction: () => boolean;
  redoLastAction: () => boolean;
  createProject: (name: string) => void;
  openProject: (id: string) => void;
  renameProject: (id: string, name: string) => void;
  deleteProject: (id: string) => void;
  duplicateProject: (id: string) => void;
  addTemplate: (kind: keyof TemplateLibrary, name: string) => void;
  addCabinetTemplate: (template: Omit<CabinetTemplate, "id">) => void;
  updateCabinetTemplate: (templateId: string, patch: Partial<Omit<CabinetTemplate, "id">>) => void;
  deleteCabinetTemplate: (templateId: string) => void;
  addHardwareTemplate: (template: Omit<HardwareTemplate, "id">) => void;
  updateHardwareTemplate: (templateId: string, patch: Partial<Omit<HardwareTemplate, "id">>) => void;
  deleteHardwareTemplate: (templateId: string) => void;
  addShelfTemplate: (template: Omit<ShelfTemplate, "id">) => void;
  updateShelfTemplate: (templateId: string, patch: Partial<Omit<ShelfTemplate, "id">>) => void;
  deleteShelfTemplate: (templateId: string) => void;
  updateRoomForProject: (projectId: string, patch: Partial<Room>) => void;
  updateHandlerForProject: (projectId: string, patch: Partial<Handler>) => void;
  addCabinetToProject: (
    projectId: string,
    cabinet: Omit<Cabinet, "id" | "shelves"> & { shelves?: Shelf[] }
  ) => void;
  addShelfToCabinet: (
    projectId: string,
    cabinetId: string,
    shelf: Omit<Shelf, "id" | "hardware"> & { hardware?: Hardware[] }
  ) => void;
  addHardwareToShelf: (
    projectId: string,
    cabinetId: string,
    shelfId: string,
    hardware: Omit<Hardware, "id">
  ) => void;
  placeCabinetFromTemplate: (projectId: string, templateId: string, point: OperatorPathPoint) => void;
  placeShelfFromTemplate: (projectId: string, templateId: string, point: OperatorPathPoint) => void;
  placeHardwareCaseFromTemplate: (
    projectId: string,
    cabinetId: string,
    shelfId: string,
    templateId: string
  ) => void;
  moveCabinetInProject: (projectId: string, cabinetId: string, point: OperatorPathPoint) => void;
  updateCabinetInProject: (
    projectId: string,
    cabinetId: string,
    patch: Partial<Pick<Cabinet, "x" | "y" | "width" | "height" | "name" | "facing">>
  ) => void;
  deleteCabinetFromProject: (projectId: string, cabinetId: string) => void;
  addOfficeTableToProject: (projectId: string, payload?: Partial<OfficeTable>) => void;
  addPassboxToProject: (projectId: string, payload?: Partial<Passbox>) => void;
  movePassboxInProject: (projectId: string, passboxId: string, point: OperatorPathPoint) => void;
  deletePassboxFromProject: (projectId: string, passboxId: string) => void;
  moveOfficeTableInProject: (projectId: string, tableId: string, point: OperatorPathPoint) => void;
  updateOfficeTableInProject: (
    projectId: string,
    tableId: string,
    patch: Partial<Pick<OfficeTable, "x" | "y" | "widthMm" | "lengthMm" | "name">>
  ) => void;
  deleteOfficeTableFromProject: (projectId: string, tableId: string) => void;
  addOperatorToProject: (projectId: string, payload?: Partial<Operator>) => void;
  moveOperatorInProject: (projectId: string, operatorId: string, point: OperatorPathPoint) => void;
  deleteOperatorFromProject: (projectId: string, operatorId: string) => void;
  updateOperatorInProject: (
    projectId: string,
    operatorId: string,
    patch: Partial<Pick<Operator, "name" | "walkingSpeed" | "pickingSpeedSeconds" | "gender">>
  ) => void;
  addOperatorPathPoint: (projectId: string, operatorId: string, point: OperatorPathPoint) => void;
  clearOperatorPath: (projectId: string, operatorId: string) => void;
  addWallToProject: (projectId: string, payload: Omit<WorkspaceWall, "id">) => void;
  updateWallInProject: (
    projectId: string,
    wallId: string,
    patch: Partial<Omit<WorkspaceWall, "id">>
  ) => void;
  moveWallInProject: (projectId: string, wallId: string, deltaX: number, deltaY: number) => void;
  deleteWallFromProject: (projectId: string, wallId: string) => void;
  addWalkPathToProject: (projectId: string, payload: Omit<WorkspaceWalkPath, "id">) => void;
  updateWalkPathInProject: (
    projectId: string,
    walkPathId: string,
    patch: Partial<Omit<WorkspaceWalkPath, "id">>
  ) => void;
  deleteWalkPathFromProject: (projectId: string, walkPathId: string) => void;
  assignOperatorNavigation: (
    projectId: string,
    operatorId: string,
    targetPosition: OperatorPathPoint,
    assignedPathId?: string
  ) => void;
  setOperatorCurrentPosition: (projectId: string, operatorId: string, point: OperatorPathPoint) => void;
  setOperatorCarryingState: (projectId: string, operatorId: string, carrying: boolean) => void;
  addTaskStep: (projectId: string, step: Omit<TaskStep, "id">) => void;
  deleteTaskStep: (projectId: string, stepId: string) => void;
  clearTaskPlan: (projectId: string) => void;
  addTaskSet: (projectId: string, set: Omit<TaskSet, "id" | "sequence" | "items">) => string;
  updateTaskSet: (projectId: string, setId: string, patch: Partial<Omit<TaskSet, "id" | "items">>) => void;
  deleteTaskSet: (projectId: string, setId: string) => void;
  clearTaskSets: (projectId: string) => void;
  addTaskSetItem: (projectId: string, setId: string, item: Omit<TaskSetItem, "id">) => void;
  deleteTaskSetItem: (projectId: string, setId: string, itemId: string) => void;
  exportSnapshot: () => AppSnapshot;
  importSnapshot: (snapshot: AppSnapshot) => void;
}

const defaultTemplates: TemplateLibrary = {
  rooms: [],
  cabinets: [],
  shelves: [],
  hardware: [],
  handlers: []
};

// Fixed real-world furniture footprints, in mm.
const OFFICE_TABLE_WIDTH_MM = 1200;
const OFFICE_TABLE_LENGTH_MM = 600;
const OFFICE_TABLE_HEIGHT_MM = 750;
const PASSBOX_WIDTH_MM = 1000;
const PASSBOX_DEPTH_MM = 600;
const PASSBOX_HEIGHT_MM = 1500;

function createDefaultRoom(roomId: string, projectName: string): Room {
  return {
    id: roomId,
    name: `${projectName} Room`,
    width: 12000,
    height: 9000,
    startPoint: { x: 1200, y: 1200 },
    exitPoint: { x: 10800, y: 1200 }
  };
}

function createDefaultOfficeTable(partial?: Partial<OfficeTable>): OfficeTable {
  return {
    id: partial?.id ?? createId("table"),
    name: partial?.name ?? "Office Table 1",
    x: partial?.x ?? 1400,
    y: partial?.y ?? 1400,
    widthMm: OFFICE_TABLE_WIDTH_MM,
    lengthMm: OFFICE_TABLE_LENGTH_MM,
    heightMm: OFFICE_TABLE_HEIGHT_MM
  };
}

function createDefaultPassbox(partial?: Partial<Passbox>): Passbox {
  return {
    id: partial?.id ?? createId("passbox"),
    name: partial?.name ?? "Passbox",
    x: partial?.x ?? 1400,
    y: partial?.y ?? 2400,
    widthMm: PASSBOX_WIDTH_MM,
    lengthMm: PASSBOX_DEPTH_MM,
    heightMm: PASSBOX_HEIGHT_MM
  };
}

function createDefaultHandler(): Handler {
  return {
    id: createId("handler"),
    name: "Default Handler",
    walkingSpeed: 1.2,
    ladderClimbSpeed: 0.7,
    hardwarePickSeconds: 3
  };
}

function createDefaultOperator(partial?: Partial<Operator>): Operator {
  return {
    id: partial?.id ?? createId("operator"),
    name: partial?.name ?? "Operator",
    gender: partial?.gender ?? "other",
    x: partial?.x ?? 120,
    y: partial?.y ?? 220,
    carryingHardwareCase: partial?.carryingHardwareCase ?? false,
    walkingSpeed: partial?.walkingSpeed ?? 1.2,
    pickingSpeedSeconds: partial?.pickingSpeedSeconds ?? 3,
    currentPosition: partial?.currentPosition ?? {
      x: partial?.x ?? 120,
      y: partial?.y ?? 220
    },
    assignedPathId: partial?.assignedPathId,
    targetPosition: partial?.targetPosition,
    path: partial?.path ?? []
  };
}

function normalizeWorkspace(input: Partial<ProjectWorkspace> | undefined): ProjectWorkspace {
  return {
    room: input?.room ?? createDefaultRoom(createId("room"), "Workspace"),
    // Legacy cabinets stored their vertical height in `height`; move it and give them a real depth.
    cabinets: Array.isArray(input?.cabinets)
      ? input.cabinets.map((cabinet) =>
          cabinet.unitHeightMm === undefined
            ? {
                ...cabinet,
                unitHeightMm: cabinet.height,
                height: cabinet.storageType === "shelf" ? 450 : 600
              }
            : cabinet
        )
      : [],
    officeTables: Array.isArray(input?.officeTables)
      ? input.officeTables.map((table) => createDefaultOfficeTable(table))
      : [],
    passboxes: Array.isArray(input?.passboxes)
      ? input.passboxes.map((passbox) => createDefaultPassbox(passbox))
      : [],
    handler: input?.handler ?? createDefaultHandler(),
    operators: Array.isArray(input?.operators)
      ? input.operators.map((operator) => createDefaultOperator(operator))
      : [],
    walls: Array.isArray(input?.walls) ? input.walls : [],
    walkPaths: Array.isArray(input?.walkPaths) ? input.walkPaths : [],
    scale: input?.scale ?? DEFAULT_WORKSPACE_SCALE,
    taskPlan: {
      steps: Array.isArray(input?.taskPlan?.steps) ? input.taskPlan.steps : [],
      sets: Array.isArray(input?.taskPlan?.sets)
        ? input.taskPlan.sets.map((set) => ({
            ...set,
            items: Array.isArray(set.items) ? set.items : [],
            scanSecondsPerHardware:
              typeof set.scanSecondsPerHardware === "number"
                ? set.scanSecondsPerHardware
                : DEFAULT_SCAN_SECONDS_PER_HARDWARE
          }))
        : []
    }
  };
}

function ensureWorkspace(state: AppState, projectId: string): ProjectWorkspace {
  const existing = state.workspaces[projectId];
  if (existing) {
    return normalizeWorkspace(existing);
  }

  return normalizeWorkspace(undefined);
}

let workspaceHistory: Array<Record<string, ProjectWorkspace>> = [];
let workspaceRedoHistory: Array<Record<string, ProjectWorkspace>> = [];
let previousWorkspaces: Record<string, ProjectWorkspace> = {};
let restoringWorkspace = false;

function cloneWorkspaces(workspaces: Record<string, ProjectWorkspace>): Record<string, ProjectWorkspace> {
  return JSON.parse(JSON.stringify(workspaces)) as Record<string, ProjectWorkspace>;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      projects: [],
      selectedProjectId: null,
      templates: defaultTemplates,
      workspaces: {},
      undoLastAction: () => {
        const previous = workspaceHistory.pop();
        if (!previous) {
          return false;
        }

        workspaceRedoHistory.push(cloneWorkspaces(get().workspaces));
        restoringWorkspace = true;
        set({ workspaces: cloneWorkspaces(previous) });
        previousWorkspaces = cloneWorkspaces(previous);
        restoringWorkspace = false;
        return true;
      },
      redoLastAction: () => {
        const next = workspaceRedoHistory.pop();
        if (!next) {
          return false;
        }

        workspaceHistory.push(cloneWorkspaces(get().workspaces));
        restoringWorkspace = true;
        set({ workspaces: cloneWorkspaces(next) });
        previousWorkspaces = cloneWorkspaces(next);
        restoringWorkspace = false;
        return true;
      },
      createProject: (name) => {
        const roomId = createId("room");
        const project = createProjectDraft(name, roomId);
        const workspace: ProjectWorkspace = {
          room: createDefaultRoom(roomId, name),
          cabinets: [],
          officeTables: [],
          passboxes: [],
          handler: createDefaultHandler(),
          operators: [],
          walls: [],
          walkPaths: [],
          scale: DEFAULT_WORKSPACE_SCALE,
          taskPlan: { steps: [], sets: [] }
        };

        set((state) => ({
          projects: [...state.projects, project],
          selectedProjectId: project.id,
          workspaces: {
            ...state.workspaces,
            [project.id]: workspace
          }
        }));
      },
      openProject: (id) => {
        set((state) => {
          if (state.workspaces[id]) {
            return { selectedProjectId: id };
          }

          const project = state.projects.find((item) => item.id === id);
          const roomId = project?.roomId ?? createId("room");
          const workspace: ProjectWorkspace = {
            room: createDefaultRoom(roomId, project?.name ?? "Workspace"),
            cabinets: [],
            officeTables: [],
            passboxes: [],
            handler: createDefaultHandler(),
            operators: [],
            walls: [],
            walkPaths: [],
            scale: DEFAULT_WORKSPACE_SCALE,
            taskPlan: { steps: [], sets: [] }
          };

          return {
            selectedProjectId: id,
            workspaces: {
              ...state.workspaces,
              [id]: workspace
            }
          };
        });
      },
      renameProject: (id, name) => {
        set((state) => ({
          projects: state.projects.map((project) =>
            project.id === id ? { ...project, name, modifiedDate: new Date() } : project
          )
        }));
      },
      deleteProject: (id) => {
        set((state) => ({
          projects: state.projects.filter((project) => project.id !== id),
          selectedProjectId:
            state.selectedProjectId === id ? null : state.selectedProjectId,
          workspaces: Object.fromEntries(
            Object.entries(state.workspaces).filter(([projectId]) => projectId !== id)
          )
        }));
      },
      duplicateProject: (id) => {
        const source = get().projects.find((project) => project.id === id);
        const sourceWorkspace = get().workspaces[id];
        if (!source) {
          return;
        }
        const duplicateId = createId("project");
        const duplicate: Project = {
          ...source,
          id: duplicateId,
          name: `${source.name} (Copy)`,
          createdDate: new Date(),
          modifiedDate: new Date()
        };
        set((state) => ({ projects: [...state.projects, duplicate] }));

        if (sourceWorkspace) {
          set((state) => ({
            workspaces: {
              ...state.workspaces,
              [duplicateId]: JSON.parse(JSON.stringify(sourceWorkspace)) as ProjectWorkspace
            }
          }));
        }
      },
      addTemplate: (kind, name) => {
        const templateId = createId(`${kind}_template`);
        set((state) => {
          const nextTemplates = { ...state.templates };

          if (kind === "rooms") {
            nextTemplates.rooms = [
              ...state.templates.rooms,
              { id: templateId, name, width: 1200, height: 900 }
            ];
          }

          if (kind === "cabinets") {
            nextTemplates.cabinets = [
              ...state.templates.cabinets,
              {
                id: templateId,
                name,
                numberOfShelves: 4,
                widthMm: 900,
                lengthMm: 550,
                heightMm: 1800,
                movable: true,
                openTimeSeconds: 6,
                bodyColor: "#5b8def",
                trimColor: "#1f2937"
              }
            ];
          }

          if (kind === "shelves") {
            nextTemplates.shelves = [
              ...state.templates.shelves,
              {
                id: templateId,
                name,
                shelfCount: 5,
                defaultShelfHeight: 30
              }
            ];
          }

          if (kind === "hardware") {
            nextTemplates.hardware = [
              ...state.templates.hardware,
              {
                id: templateId,
                name,
                size: 1,
                weight: 1,
                quantity: 1,
                dimension: {
                  widthCm: 20,
                  heightCm: 10,
                  depthCm: 30
                },
                widthMm: 200,
                heightMm: 100,
                lengthMm: 300,
                boxColor: "blue",
                trimColor: "silver",
                notes: "Reusable hardware template"
              }
            ];
          }

          if (kind === "handlers") {
            nextTemplates.handlers = [
              ...state.templates.handlers,
              {
                id: templateId,
                name,
                walkingSpeed: 1.2,
                ladderClimbSpeed: 0.7,
                hardwarePickSeconds: 3
              }
            ];
          }

          return { templates: nextTemplates };
        });
      },
      addHardwareTemplate: (template) => {
        const templateId = createId("hardware_template");
        set((state) => ({
          templates: {
            ...state.templates,
            hardware: [...state.templates.hardware, { id: templateId, ...template }]
          }
        }));
      },
      addShelfTemplate: (template) => {
        const templateId = createId("shelf_template");
        set((state) => ({
          templates: {
            ...state.templates,
            shelves: [...state.templates.shelves, { id: templateId, ...template }]
          }
        }));
      },
      updateShelfTemplate: (templateId, patch) => {
        set((state) => ({
          templates: {
            ...state.templates,
            shelves: state.templates.shelves.map((template) =>
              template.id === templateId ? { ...template, ...patch } : template
            )
          }
        }));
      },
      deleteShelfTemplate: (templateId) => {
        set((state) => ({
          templates: {
            ...state.templates,
            shelves: state.templates.shelves.filter((template) => template.id !== templateId)
          }
        }));
      },
      updateHardwareTemplate: (templateId, patch) => {
        set((state) => ({
          templates: {
            ...state.templates,
            hardware: state.templates.hardware.map((template) =>
              template.id === templateId
                ? {
                    ...template,
                    ...patch
                  }
                : template
            )
          }
        }));
      },
      deleteHardwareTemplate: (templateId) => {
        set((state) => ({
          templates: {
            ...state.templates,
            hardware: state.templates.hardware.filter((template) => template.id !== templateId)
          }
        }));
      },
      addCabinetTemplate: (template) => {
        const templateId = createId("cabinet_template");
        set((state) => ({
          templates: {
            ...state.templates,
            cabinets: [...state.templates.cabinets, { id: templateId, ...template }]
          }
        }));
      },
      updateCabinetTemplate: (templateId, patch) => {
        set((state) => ({
          templates: {
            ...state.templates,
            cabinets: state.templates.cabinets.map((template) =>
              template.id === templateId
                ? {
                    ...template,
                    ...patch
                  }
                : template
            )
          }
        }));
      },
      deleteCabinetTemplate: (templateId) => {
        set((state) => ({
          templates: {
            ...state.templates,
            cabinets: state.templates.cabinets.filter((template) => template.id !== templateId)
          }
        }));
      },
      updateRoomForProject: (projectId, patch) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                room: {
                  ...workspace.room,
                  ...patch
                }
              }
            }
          };
        });
      },
      updateHandlerForProject: (projectId, patch) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                handler: {
                  ...workspace.handler,
                  ...patch
                }
              }
            }
          };
        });
      },
      addCabinetToProject: (projectId, cabinet) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const nextCabinet: Cabinet = {
            ...cabinet,
            id: createId("cabinet"),
            shelves: cabinet.shelves ?? []
          };

          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                cabinets: [...workspace.cabinets, nextCabinet]
              }
            }
          };
        });
      },
      addShelfToCabinet: (projectId, cabinetId, shelf) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const nextShelf: Shelf = {
            ...shelf,
            id: createId("shelf"),
            hardware: shelf.hardware ?? []
          };

          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                cabinets: workspace.cabinets.map((cabinet) =>
                  cabinet.id === cabinetId
                    ? {
                        ...cabinet,
                        shelves: [...cabinet.shelves, nextShelf]
                      }
                    : cabinet
                )
              }
            }
          };
        });
      },
      addHardwareToShelf: (projectId, cabinetId, shelfId, hardware) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const nextHardware: Hardware = {
            ...hardware,
            id: createId("hardware")
          };

          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                cabinets: workspace.cabinets.map((cabinet) => {
                  if (cabinet.id !== cabinetId) {
                    return cabinet;
                  }

                  return {
                    ...cabinet,
                    shelves: cabinet.shelves.map((shelf) =>
                      shelf.id === shelfId
                        ? {
                            ...shelf,
                            hardware: [...shelf.hardware, nextHardware]
                          }
                        : shelf
                    )
                  };
                })
              }
            }
          };
        });
      },
      placeCabinetFromTemplate: (projectId, templateId, point) => {
        const template = get().templates.cabinets.find((item) => item.id === templateId);
        if (!template) {
          return;
        }

        const widthMm = Math.max(300, Math.round(template.widthMm ?? (template.width ?? 120) * 10));
        const heightMm = Math.max(600, Math.round(template.heightMm ?? (template.height ?? 200) * 10));
        const depthMm = Math.max(200, Math.round(template.lengthMm ?? 600));
        const shelfCount = Math.max(1, template.numberOfShelves ?? 1);
        const shelfSpacing = heightMm / (shelfCount + 1);
        const shelves: Shelf[] = Array.from({ length: shelfCount }, (_value, index) => ({
          id: createId("shelf"),
          level: index + 1,
          heightFromGround: Math.max(50, Math.round(heightMm - shelfSpacing * (index + 1))),
          requiresLadder: heightMm - shelfSpacing * (index + 1) > 1800,
          hardware: []
        }));

        get().addCabinetToProject(projectId, {
          name: template.name,
          x: point.x,
          y: point.y,
          width: widthMm,
          height: depthMm,
          unitHeightMm: heightMm,
          movable: template.movable ?? true,
          openTimeSeconds: template.openTimeSeconds ?? 6,
          bodyColor: template.bodyColor,
          trimColor: template.trimColor,
          shelves
        });
      },
      placeShelfFromTemplate: (projectId, templateId, point) => {
        const template = get().templates.shelves.find((item) => item.id === templateId);
        if (!template) {
          return;
        }

        const widthMm = Math.max(300, Math.round((template.widthCm ?? 90) * 10));
        const heightMm = Math.max(600, Math.round((template.heightCm ?? 180) * 10));
        const depthMm = Math.max(200, Math.round((template.depthCm ?? 45) * 10));
        const shelfCount = Math.max(1, Math.round(template.shelfCount));
        const shelfSpacing = heightMm / (shelfCount + 1);
        const shelves: Shelf[] = Array.from({ length: shelfCount }, (_value, index) => ({
          id: createId("shelf_level"),
          level: index + 1,
          heightFromGround: Math.max(50, Math.round(heightMm - shelfSpacing * (index + 1))),
          requiresLadder: heightMm - shelfSpacing * (index + 1) > 1800,
          hardware: []
        }));

        get().addCabinetToProject(projectId, {
          name: template.name,
          x: point.x,
          y: point.y,
          width: widthMm,
          height: depthMm,
          unitHeightMm: heightMm,
          movable: true,
          openTimeSeconds: 0,
          bodyColor: "#8b6f47",
          trimColor: "#2b2b2b",
          storageType: "shelf",
          facing: "south",
          shelves
        });
      },
      placeHardwareCaseFromTemplate: (projectId, cabinetId, shelfId, templateId) => {
        const template = get().templates.hardware.find((item) => item.id === templateId);
        if (!template) {
          return;
        }

        get().addHardwareToShelf(projectId, cabinetId, shelfId, {
          name: template.name,
          size: template.size,
          weight: template.weight,
          quantity: Math.max(1, template.quantity ?? 1),
          dimension: {
            widthCm: Math.max(1, Math.round((template.widthMm ?? template.dimension.widthCm * 10) / 10)),
            heightCm: Math.max(1, Math.round((template.heightMm ?? template.dimension.heightCm * 10) / 10)),
            depthCm: Math.max(1, Math.round((template.lengthMm ?? template.dimension.depthCm * 10) / 10))
          },
          boxColor: template.boxColor,
          trimColor: template.trimColor
        });
      },
      moveCabinetInProject: (projectId, cabinetId, point) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                cabinets: workspace.cabinets.map((cabinet) =>
                  cabinet.id === cabinetId
                    ? {
                        ...cabinet,
                        x: Math.max(0, Math.round(point.x)),
                        y: Math.max(0, Math.round(point.y))
                      }
                    : cabinet
                )
              }
            }
          };
        });
      },
      updateCabinetInProject: (projectId, cabinetId, patch) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                cabinets: workspace.cabinets.map((cabinet) =>
                  cabinet.id === cabinetId
                    ? {
                        ...cabinet,
                        ...(patch.name !== undefined ? { name: patch.name } : {}),
                        ...(patch.x !== undefined ? { x: Math.max(0, Math.round(patch.x)) } : {}),
                        ...(patch.y !== undefined ? { y: Math.max(0, Math.round(patch.y)) } : {}),
                        ...(patch.width !== undefined ? { width: Math.max(100, Math.round(patch.width)) } : {}),
                        ...(patch.height !== undefined ? { height: Math.max(100, Math.round(patch.height)) } : {}),
                        ...(patch.facing !== undefined ? { facing: patch.facing } : {})
                      }
                    : cabinet
                )
              }
            }
          };
        });
      },
      deleteCabinetFromProject: (projectId, cabinetId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                cabinets: workspace.cabinets.filter((cabinet) => cabinet.id !== cabinetId)
              }
            }
          };
        });
      },
      addOfficeTableToProject: (projectId, payload) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const table = createDefaultOfficeTable(payload);

          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                officeTables: [...workspace.officeTables, table]
              }
            }
          };
        });
      },
      addPassboxToProject: (projectId, payload) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                passboxes: [...workspace.passboxes, createDefaultPassbox(payload)]
              }
            }
          };
        });
      },
      movePassboxInProject: (projectId, passboxId, point) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                passboxes: workspace.passboxes.map((passbox) =>
                  passbox.id === passboxId
                    ? { ...passbox, x: Math.max(0, Math.round(point.x)), y: Math.max(0, Math.round(point.y)) }
                    : passbox
                )
              }
            }
          };
        });
      },
      deletePassboxFromProject: (projectId, passboxId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                passboxes: workspace.passboxes.filter((passbox) => passbox.id !== passboxId)
              }
            }
          };
        });
      },
      moveOfficeTableInProject: (projectId, tableId, point) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                officeTables: workspace.officeTables.map((table) =>
                  table.id === tableId
                    ? {
                        ...table,
                        x: Math.max(0, Math.round(point.x)),
                        y: Math.max(0, Math.round(point.y))
                      }
                    : table
                )
              }
            }
          };
        });
      },
      updateOfficeTableInProject: (projectId, tableId, patch) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                officeTables: workspace.officeTables.map((table) =>
                  table.id === tableId
                    ? {
                        ...table,
                        ...(patch.name !== undefined ? { name: patch.name } : {}),
                        ...(patch.x !== undefined ? { x: Math.max(0, Math.round(patch.x)) } : {}),
                        ...(patch.y !== undefined ? { y: Math.max(0, Math.round(patch.y)) } : {}),
                        ...(patch.widthMm !== undefined
                          ? { widthMm: Math.max(300, Math.round(patch.widthMm)) }
                          : {}),
                        ...(patch.lengthMm !== undefined
                          ? { lengthMm: Math.max(300, Math.round(patch.lengthMm)) }
                          : {})
                      }
                    : table
                )
              }
            }
          };
        });
      },
      deleteOfficeTableFromProject: (projectId, tableId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                officeTables: workspace.officeTables.filter((table) => table.id !== tableId)
              }
            }
          };
        });
      },
      addOperatorToProject: (projectId, payload) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const operator = createDefaultOperator(payload);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: [...workspace.operators, operator]
              }
            }
          };
        });
      },
      deleteOperatorFromProject: (projectId, operatorId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: workspace.operators.filter((operator) => operator.id !== operatorId)
              }
            }
          };
        });
      },
      moveOperatorInProject: (projectId, operatorId, point) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: workspace.operators.map((operator) =>
                  operator.id === operatorId
                    ? {
                        ...operator,
                        x: Math.max(0, Math.round(point.x)),
                        y: Math.max(0, Math.round(point.y)),
                        currentPosition: {
                          x: Math.max(0, Math.round(point.x)),
                          y: Math.max(0, Math.round(point.y))
                        }
                      }
                    : operator
                )
              }
            }
          };
        });
      },
      updateOperatorInProject: (projectId, operatorId, patch) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: workspace.operators.map((operator) =>
                  operator.id === operatorId
                    ? {
                        ...operator,
                        ...(patch.name ? { name: patch.name } : {}),
                        ...(patch.gender ? { gender: patch.gender as OperatorGender } : {}),
                        ...(patch.walkingSpeed !== undefined ? { walkingSpeed: patch.walkingSpeed } : {}),
                        ...(patch.pickingSpeedSeconds !== undefined
                          ? { pickingSpeedSeconds: patch.pickingSpeedSeconds }
                          : {})
                      }
                    : operator
                )
              }
            }
          };
        });
      },
      addOperatorPathPoint: (projectId, operatorId, point) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: workspace.operators.map((operator) =>
                  operator.id === operatorId
                    ? {
                        ...operator,
                        path: [...operator.path, { x: Math.round(point.x), y: Math.round(point.y) }]
                      }
                    : operator
                )
              }
            }
          };
        });
      },
      clearOperatorPath: (projectId, operatorId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: workspace.operators.map((operator) =>
                  operator.id === operatorId
                    ? {
                        ...operator,
                        path: []
                      }
                    : operator
                )
              }
            }
          };
        });
      },
      addWallToProject: (projectId, payload) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const wall: WorkspaceWall = {
            id: createId("wall"),
            ...payload
          };

          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                walls: [...workspace.walls, wall]
              }
            }
          };
        });
      },
      updateWallInProject: (projectId, wallId, patch) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                walls: workspace.walls.map((wall) =>
                  wall.id === wallId
                    ? {
                        ...wall,
                        ...(patch.startPoint ? { startPoint: patch.startPoint } : {}),
                        ...(patch.endPoint ? { endPoint: patch.endPoint } : {}),
                        ...(patch.lengthMm !== undefined
                          ? { lengthMm: Math.max(1, Math.round(patch.lengthMm)) }
                          : {}),
                        ...(patch.thicknessMm !== undefined
                          ? { thicknessMm: Math.max(10, Math.round(patch.thicknessMm)) }
                          : {})
                      }
                    : wall
                )
              }
            }
          };
        });
      },
      moveWallInProject: (projectId, wallId, deltaX, deltaY) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                walls: workspace.walls.map((wall) =>
                  wall.id === wallId
                    ? {
                        ...wall,
                        startPoint: {
                          x: Math.max(0, Math.round(wall.startPoint.x + deltaX)),
                          y: Math.max(0, Math.round(wall.startPoint.y + deltaY))
                        },
                        endPoint: {
                          x: Math.max(0, Math.round(wall.endPoint.x + deltaX)),
                          y: Math.max(0, Math.round(wall.endPoint.y + deltaY))
                        }
                      }
                    : wall
                )
              }
            }
          };
        });
      },
      deleteWallFromProject: (projectId, wallId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                walls: workspace.walls.filter((wall) => wall.id !== wallId)
              }
            }
          };
        });
      },
      addWalkPathToProject: (projectId, payload) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const walkPath: WorkspaceWalkPath = {
            id: createId("walk_path"),
            ...payload
          };

          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                walkPaths: [...workspace.walkPaths, walkPath]
              }
            }
          };
        });
      },
      updateWalkPathInProject: (projectId, walkPathId, patch) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                walkPaths: workspace.walkPaths.map((walkPath) =>
                  walkPath.id === walkPathId
                    ? {
                        ...walkPath,
                        ...(patch.points ? { points: patch.points } : {}),
                        ...(patch.widthMm !== undefined
                          ? { widthMm: Math.max(900, Math.round(patch.widthMm)) }
                          : {}),
                        ...(patch.connectedPathIds ? { connectedPathIds: patch.connectedPathIds } : {})
                      }
                    : walkPath
                )
              }
            }
          };
        });
      },
      deleteWalkPathFromProject: (projectId, walkPathId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                walkPaths: workspace.walkPaths.filter((walkPath) => walkPath.id !== walkPathId)
              }
            }
          };
        });
      },
      assignOperatorNavigation: (projectId, operatorId, targetPosition, assignedPathId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: workspace.operators.map((operator) =>
                  operator.id === operatorId
                    ? {
                        ...operator,
                        assignedPathId,
                        targetPosition
                      }
                    : operator
                )
              }
            }
          };
        });
      },
      setOperatorCurrentPosition: (projectId, operatorId, point) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: workspace.operators.map((operator) =>
                  operator.id === operatorId
                    ? {
                        ...operator,
                        x: point.x,
                        y: point.y,
                        currentPosition: point
                      }
                    : operator
                )
              }
            }
          };
        });
      },
      setOperatorCarryingState: (projectId, operatorId, carrying) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                operators: workspace.operators.map((operator) =>
                  operator.id === operatorId
                    ? {
                        ...operator,
                        carryingHardwareCase: carrying
                      }
                    : operator
                )
              }
            }
          };
        });
      },
      addTaskStep: (projectId, step) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const nextStep: TaskStep = {
            ...step,
            id: createId("task_step")
          };

          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  steps: [...workspace.taskPlan.steps, nextStep]
                }
              }
            }
          };
        });
      },
      deleteTaskStep: (projectId, stepId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  steps: workspace.taskPlan.steps.filter((step) => step.id !== stepId)
                }
              }
            }
          };
        });
      },
      clearTaskPlan: (projectId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  steps: []
                }
              }
            }
          };
        });
      },
      addTaskSet: (projectId, taskSet) => {
        const setId = createId("task_set");
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const nextSet: TaskSet = {
            ...taskSet,
            id: setId,
            sequence: workspace.taskPlan.sets.length + 1,
            items: []
          };

          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  sets: [...workspace.taskPlan.sets, nextSet]
                }
              }
            }
          };
        });
        return setId;
      },
      updateTaskSet: (projectId, setId, patch) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  sets: workspace.taskPlan.sets.map((item) =>
                    item.id === setId ? { ...item, ...patch } : item
                  )
                }
              }
            }
          };
        });
      },
      deleteTaskSet: (projectId, setId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  sets: workspace.taskPlan.sets
                    .filter((item) => item.id !== setId)
                    .map((item, index) => ({ ...item, sequence: index + 1 }))
                }
              }
            }
          };
        });
      },
      clearTaskSets: (projectId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  sets: []
                }
              }
            }
          };
        });
      },
      addTaskSetItem: (projectId, setId, item) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          const nextItem: TaskSetItem = { ...item, id: createId("task_item") };
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  sets: workspace.taskPlan.sets.map((taskSet) =>
                    taskSet.id === setId
                      ? { ...taskSet, items: [...taskSet.items, nextItem] }
                      : taskSet
                  )
                }
              }
            }
          };
        });
      },
      deleteTaskSetItem: (projectId, setId, itemId) => {
        set((state) => {
          const workspace = ensureWorkspace(state, projectId);
          return {
            workspaces: {
              ...state.workspaces,
              [projectId]: {
                ...workspace,
                taskPlan: {
                  ...workspace.taskPlan,
                  sets: workspace.taskPlan.sets.map((taskSet) =>
                    taskSet.id === setId
                      ? { ...taskSet, items: taskSet.items.filter((item) => item.id !== itemId) }
                      : taskSet
                  )
                }
              }
            }
          };
        });
      },
      exportSnapshot: () => {
        const state = get();
        return {
          version: 1,
          projects: state.projects,
          selectedProjectId: state.selectedProjectId,
          templates: state.templates,
          workspaces: state.workspaces,
          exportedAt: new Date().toISOString()
        };
      },
      importSnapshot: (snapshot) => {
        const normalizedWorkspaces = Object.fromEntries(
          Object.entries(snapshot.workspaces ?? {}).map(([projectId, workspace]) => [
            projectId,
            normalizeWorkspace(workspace)
          ])
        );

        set({
          projects: snapshot.projects,
          selectedProjectId: snapshot.selectedProjectId,
          templates: snapshot.templates,
          workspaces: normalizedWorkspaces
        });
      }
    }),
    {
      name: "hardware-sim-app-store",
      partialize: (state) => ({
        projects: state.projects,
        selectedProjectId: state.selectedProjectId,
        templates: state.templates,
        workspaces: state.workspaces
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) {
          return;
        }
        state.workspaces = Object.fromEntries(
          Object.entries(state.workspaces ?? {}).map(([projectId, workspace]) => [
            projectId,
            normalizeWorkspace(workspace)
          ])
        );
      },
      storage: createJSONStorage(() => localStorage)
    }
  )
);

previousWorkspaces = cloneWorkspaces(useAppStore.getState().workspaces);
useAppStore.subscribe((state) => {
  const nextWorkspaces = cloneWorkspaces(state.workspaces);
  if (!restoringWorkspace && JSON.stringify(nextWorkspaces) !== JSON.stringify(previousWorkspaces)) {
    workspaceHistory.push(previousWorkspaces);
    workspaceRedoHistory = [];
    if (workspaceHistory.length > 50) {
      workspaceHistory.shift();
    }
  }
  previousWorkspaces = nextWorkspaces;
});
