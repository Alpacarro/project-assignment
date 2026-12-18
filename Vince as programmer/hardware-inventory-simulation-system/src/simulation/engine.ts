import type { Cabinet } from "@/models/Cabinet";
import type { Handler } from "@/models/Handler";
import type { Room } from "@/models/Room";
import type { RetrievalRequest, SimulationResult } from "./types";

const emptyMetrics = {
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

interface SimulationInput {
  request: RetrievalRequest;
  room: Room;
  cabinets: Cabinet[];
  handler: Handler;
}

function distance(pointA: { x: number; y: number }, pointB: { x: number; y: number }): number {
  const deltaX = pointA.x - pointB.x;
  const deltaY = pointA.y - pointB.y;
  return Math.sqrt(deltaX * deltaX + deltaY * deltaY);
}

function toPercent(value: number): number {
  return Math.max(0, Math.min(100, Number(value.toFixed(2))));
}

export function runSimulation(input: SimulationInput): SimulationResult {
  const { request, room, cabinets, handler } = input;
  const cabinet = cabinets.find((item) => item.id === request.cabinetId);
  if (!cabinet) {
    return {
      success: false,
      message: "Cabinet not found for this retrieval request.",
      metrics: emptyMetrics
    };
  }

  const shelf = cabinet.shelves.find((item) => item.id === request.shelfId);
  if (!shelf) {
    return {
      success: false,
      message: "Shelf not found for this retrieval request.",
      metrics: emptyMetrics
    };
  }

  const hardware = shelf.hardware.find((item) => item.id === request.hardwareId);
  if (!hardware) {
    return {
      success: false,
      message: "Hardware item not found on selected shelf.",
      metrics: emptyMetrics
    };
  }

  const startPoint = request.startPoint ?? room.startPoint ?? { x: 0, y: 0 };
  const exitPoint = request.dropOffPoint ?? room.exitPoint ?? { x: room.width, y: 0 };
  const cabinetPoint = {
    x: cabinet.x + cabinet.width / 2,
    y: cabinet.y + cabinet.height / 2
  };

  const distanceMm = distance(startPoint, cabinetPoint) + distance(cabinetPoint, exitPoint);
  const travelDistanceMeters = distanceMm / 1000;
  const walkingTimeSeconds = travelDistanceMeters / Math.max(handler.walkingSpeed, 0.01);

  const ladderDistanceMeters = shelf.requiresLadder ? (shelf.heightFromGround / 1000) * 2 : 0;
  const ladderClimbTimeSeconds = ladderDistanceMeters / Math.max(handler.ladderClimbSpeed, 0.01);
  const cabinetOpeningTimeSeconds = cabinet.openTimeSeconds;
  const hardwarePickTimeSeconds = handler.hardwarePickSeconds * request.quantity;

  const totalRetrievalTimeSeconds =
    walkingTimeSeconds + cabinetOpeningTimeSeconds + ladderClimbTimeSeconds + hardwarePickTimeSeconds;

  const allShelves = cabinets.flatMap((item) => item.shelves);
  const allHardware = allShelves.flatMap((item) => item.hardware);
  const totalHardwareVolume = allHardware.reduce((sum, item) => {
    const dimension = item.dimension ?? { widthCm: 1, heightCm: 1, depthCm: 1 };
    const volume = dimension.widthCm * dimension.heightCm * dimension.depthCm;
    return sum + volume * item.quantity;
  }, 0);

  const roomVolume = (room.width / 10) * (room.height / 10) * 250;
  const storageUtilizationPercent = toPercent((totalHardwareVolume / Math.max(roomVolume, 1)) * 100);
  const cabinetUtilizationPercent = toPercent((allShelves.length / Math.max(cabinets.length * 12, 1)) * 100);
  const shelfUtilizationPercent = toPercent(
    allShelves.length === 0
      ? 0
      : (allShelves.filter((item) => item.hardware.length > 0).length / allShelves.length) * 100
  );

  return {
    success: true,
    message: `Simulation completed for ${hardware.name}.`,
    metrics: {
      travelDistanceMeters: Number(travelDistanceMeters.toFixed(2)),
      travelTimeSeconds: Number(totalRetrievalTimeSeconds.toFixed(2)),
      walkingTimeSeconds: Number(walkingTimeSeconds.toFixed(2)),
      cabinetOpeningTimeSeconds: Number(cabinetOpeningTimeSeconds.toFixed(2)),
      ladderClimbTimeSeconds: Number(ladderClimbTimeSeconds.toFixed(2)),
      hardwarePickTimeSeconds: Number(hardwarePickTimeSeconds.toFixed(2)),
      scanTimeSeconds: 0,
      cabinetMovementCount: cabinet.movable ? 1 : 0,
      ladderUsageCount: shelf.requiresLadder ? 1 : 0,
      totalRetrievalTimeSeconds: Number(totalRetrievalTimeSeconds.toFixed(2)),
      averageRetrievalTimeSeconds: Number((totalRetrievalTimeSeconds / Math.max(request.quantity, 1)).toFixed(2)),
      storageUtilizationPercent,
      cabinetUtilizationPercent,
      shelfUtilizationPercent
    }
  };
}
