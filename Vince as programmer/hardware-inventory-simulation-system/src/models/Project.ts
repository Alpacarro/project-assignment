import type { Room } from "./Room";
import type { Cabinet } from "./Cabinet";
import type { Handler } from "./Handler";

export interface Project {
  id: string;
  name: string;
  roomId: string;
  createdDate: Date;
  modifiedDate: Date;
}

export interface ProjectSnapshot {
  project: Project;
  room: Room;
  cabinets: Cabinet[];
  handler: Handler;
}
