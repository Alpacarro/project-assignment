const { app, BrowserWindow, shell, ipcMain, dialog } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");

const DEV_URL = process.env.ELECTRON_START_URL || "http://127.0.0.1:5173";
const CHANNEL_SAVE = "project-file:save";
const CHANNEL_OPEN = "project-file:open";

function registerIpcHandlers() {
  ipcMain.removeHandler(CHANNEL_SAVE);
  ipcMain.removeHandler(CHANNEL_OPEN);

  ipcMain.handle(CHANNEL_SAVE, async (_event, payload) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: "Save Hardware Simulation Project",
      defaultPath: "hardware-simulation-project.hiss.json",
      filters: [{ name: "Hardware Simulation Project", extensions: ["json"] }]
    });

    if (canceled || !filePath) {
      return { canceled: true };
    }

    await fs.writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
    return { canceled: false, filePath };
  });

  ipcMain.handle(CHANNEL_OPEN, async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Open Hardware Simulation Project",
      properties: ["openFile"],
      filters: [{ name: "Hardware Simulation Project", extensions: ["json"] }]
    });

    if (canceled || filePaths.length === 0) {
      return { canceled: true };
    }

    const filePath = filePaths[0];
    const rawText = await fs.readFile(filePath, "utf8");

    return {
      canceled: false,
      filePath,
      text: rawText
    };
  });
}

function createMainWindow() {
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1080,
    minHeight: 720,
    title: "Hardware Inventory Simulation System",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  if (app.isPackaged) {
    window.loadFile(path.join(__dirname, "..", "dist", "index.html"));
    return;
  }

  window.loadURL(DEV_URL);
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
