interface DesktopFileSaveResult {
  canceled: boolean;
  filePath?: string;
}

interface DesktopFileOpenResult {
  canceled: boolean;
  filePath?: string;
  text?: string;
}

interface DesktopBridge {
  platform: string;
  appName: string;
  saveProjectFile: (payload: unknown) => Promise<DesktopFileSaveResult>;
  openProjectFile: () => Promise<DesktopFileOpenResult>;
}

declare global {
  interface Window {
    desktopApp?: DesktopBridge;
  }
}

export {};
