import type { Room } from "./Room";
import type { Cabinet } from "./Cabinet";
import type { Handler } from "./Handler";
import type { Operator } from "./Operator";
import type { ProjectTaskPlan } from "./Task";
import type { WorkspaceScale } from "./WorkspaceScale";
import type { WorkspaceWall } from "./Wall";
import type { WorkspaceWalkPath } from "./WalkPath";
import type { OfficeTable } from "./OfficeTable";
import type { Passbox } from "./Passbox";

export interface ProjectWorkspace {
  room: Room;
  cabinets: Cabinet[];
  officeTables: OfficeTable[];
  passboxes: Passbox[];
  handler: Handler;
  operators: Operator[];
  walls: WorkspaceWall[];
  walkPaths: WorkspaceWalkPath[];
  scale: WorkspaceScale;
  taskPlan: ProjectTaskPlan;
}
