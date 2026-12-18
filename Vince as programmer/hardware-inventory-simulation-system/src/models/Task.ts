export interface TaskStep {
  id: string;
  sequence: number;
  operatorId: string;
  cabinetId: string;
  shelfId: string;
  hardwareId: string;
  dropOffDestination: string;
  startStationId?: string;
  dropOffStationId?: string;
}

export type TaskSetMode = "retrieve" | "return";

export const DEFAULT_SCAN_SECONDS_PER_HARDWARE = 30;

export interface TaskSetItem {
  id: string;
  cabinetId: string;
  shelfId: string;
  hardwareId: string;
}

/** One full trip: the operator handles every item in `items` before finishing. */
export interface TaskSet {
  id: string;
  sequence: number;
  name: string;
  mode: TaskSetMode;
  operatorId: string;
  officeStationId: string;
  passboxStationId: string;
  scanSecondsPerHardware: number;
  items: TaskSetItem[];
}

export interface ProjectTaskPlan {
  steps: TaskStep[];
  sets: TaskSet[];
}
