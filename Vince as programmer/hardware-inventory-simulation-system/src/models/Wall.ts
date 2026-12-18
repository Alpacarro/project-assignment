export interface WorkspacePoint {
  x: number;
  y: number;
}

export interface WorkspaceWall {
  id: string;
  startPoint: WorkspacePoint;
  endPoint: WorkspacePoint;
  lengthMm: number;
  thicknessMm: number;
}
