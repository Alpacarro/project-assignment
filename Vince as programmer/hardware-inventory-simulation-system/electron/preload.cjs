const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktopApp", {
  platform: process.platform,
  appName: "Hardware Inventory Simulation System",
  saveProjectFile: (payload) => ipcRenderer.invoke("project-file:save", payload),
  openProjectFile: () => ipcRenderer.invoke("project-file:open")
});
