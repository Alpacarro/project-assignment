import type { Project } from "@/models/Project";
import type { RoomTemplate } from "@/models/Room";
import type { CabinetTemplate } from "@/models/Cabinet";
import type { ShelfTemplate } from "@/models/Shelf";
import type { HardwareTemplate } from "@/models/Hardware";
import type { HandlerTemplate } from "@/models/Handler";
import type { ProjectWorkspace } from "@/models/Workspace";

interface TemplateLibrary {
  rooms: RoomTemplate[];
  cabinets: CabinetTemplate[];
  shelves: ShelfTemplate[];
  hardware: HardwareTemplate[];
  handlers: HandlerTemplate[];
}

export interface AppSnapshot {
  version: number;
  projects: Project[];
  selectedProjectId: string | null;
  templates: TemplateLibrary;
  workspaces: Record<string, ProjectWorkspace>;
  exportedAt: string;
}

export function createSnapshot(input: {
  projects: Project[];
  selectedProjectId: string | null;
  templates: TemplateLibrary;
  workspaces: Record<string, ProjectWorkspace>;
}): AppSnapshot {
  return {
    version: 1,
    projects: input.projects,
    selectedProjectId: input.selectedProjectId,
    templates: input.templates,
    workspaces: input.workspaces,
    exportedAt: new Date().toISOString()
  };
}

export function parseSnapshot(rawText: string): AppSnapshot {
  const data = JSON.parse(rawText) as Partial<AppSnapshot>;

  if (!data || !Array.isArray(data.projects) || !data.templates) {
    throw new Error("Invalid project file format.");
  }

  return {
    version: data.version ?? 1,
    projects: data.projects,
    selectedProjectId: data.selectedProjectId ?? null,
    templates: data.templates,
    workspaces: data.workspaces ?? {},
    exportedAt: data.exportedAt ?? new Date().toISOString()
  };
}
