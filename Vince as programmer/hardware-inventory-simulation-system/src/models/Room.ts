export interface Room {
  id: string;
  name: string;
  width: number;
  height: number;
  startPoint?: {
    x: number;
    y: number;
  };
  exitPoint?: {
    x: number;
    y: number;
  };
}

export interface RoomTemplate extends Room {}
