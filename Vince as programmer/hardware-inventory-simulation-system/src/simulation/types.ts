export interface RetrievalRequest {
  projectId: string;
  cabinetId: string;
  shelfId: string;
  hardwareId: string;
  quantity: number;
  startPoint?: { x: number; y: number };
  dropOffPoint?: { x: number; y: number };
}

export interface SimulationMetrics {
  travelDistanceMeters: number;
  travelTimeSeconds: number;
  walkingTimeSeconds: number;
  cabinetOpeningTimeSeconds: number;
  ladderClimbTimeSeconds: number;
  hardwarePickTimeSeconds: number;
  scanTimeSeconds: number;
  cabinetMovementCount: number;
  ladderUsageCount: number;
  totalRetrievalTimeSeconds: number;
  averageRetrievalTimeSeconds: number;
  storageUtilizationPercent: number;
  cabinetUtilizationPercent: number;
  shelfUtilizationPercent: number;
}

export interface SimulationResult {
  success: boolean;
  message: string;
  metrics: SimulationMetrics;
}
