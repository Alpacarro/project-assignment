export type OperatorGender = "male" | "female" | "other";

export interface OperatorPathPoint {
  x: number;
  y: number;
}

export interface Operator {
  id: string;
  name: string;
  gender: OperatorGender;
  x: number;
  y: number;
  carryingHardwareCase?: boolean;
  currentPosition?: OperatorPathPoint;
  assignedPathId?: string;
  targetPosition?: OperatorPathPoint;
  walkingSpeed: number;
  pickingSpeedSeconds: number;
  path: OperatorPathPoint[];
}
