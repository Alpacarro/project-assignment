export interface Handler {
  id: string;
  name: string;
  walkingSpeed: number;
  ladderClimbSpeed: number;
  hardwarePickSeconds: number;
}

export interface HandlerTemplate extends Handler {}
