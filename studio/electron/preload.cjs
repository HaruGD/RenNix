const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("rennix", {
  openProjectFolder: () => ipcRenderer.invoke("project:open-folder"),
  createProject: (name, rootPath) => ipcRenderer.invoke("project:create", { name, rootPath }),
  updateProjectSettings: (settings) => ipcRenderer.invoke("project:update-settings", settings),
  getDefaultProjectRoot: () => ipcRenderer.invoke("project:get-default-root"),
  getStudioSettings: () => ipcRenderer.invoke("settings:get"),
  readFile: (relativePath) => ipcRenderer.invoke("file:read", relativePath),
  writeFile: (relativePath, contents) => ipcRenderer.invoke("file:write", relativePath, contents),
  createFile: (relativePath, contents) => ipcRenderer.invoke("file:create", relativePath, contents),
  renameFile: (relativePath, newName) => ipcRenderer.invoke("file:rename", relativePath, newName),
  createFolder: (relativePath) => ipcRenderer.invoke("folder:create", relativePath),
  deletePath: (relativePath) => ipcRenderer.invoke("path:delete", relativePath),
  openFolderExternal: (relativePath) => ipcRenderer.invoke("folder:open-external", relativePath),
  runTerminal: (command) => ipcRenderer.invoke("terminal:run", command),
  getTerminalCwd: () => ipcRenderer.invoke("terminal:get-cwd"),
  setTerminalCwd: (targetPath) => ipcRenderer.invoke("terminal:set-cwd", targetPath),
  minimizeWindow: () => ipcRenderer.invoke("window:minimize"),
  toggleMaximizeWindow: () => ipcRenderer.invoke("window:maximize-toggle"),
  isWindowMaximized: () => ipcRenderer.invoke("window:is-maximized"),
  setAppZoom: (factor) => ipcRenderer.invoke("app:set-zoom", factor),
  onWindowStateChange: (callback) => {
    ipcRenderer.on("window:state", (_event, state) => callback(state));
  },
  onAppZoomShortcut: (callback) => {
    ipcRenderer.on("app:zoom-shortcut", (_event, direction) => callback(direction));
  },
  onCloseRequest: (callback) => {
    ipcRenderer.on("app:close-request", () => callback());
  },
  onProjectFileChanged: (callback) => {
    ipcRenderer.on("project:file-changed", (_event, path) => callback(path));
  },
  closeWindow: () => ipcRenderer.invoke("window:close"),
  forceCloseWindow: () => ipcRenderer.invoke("window:force-close")
});
