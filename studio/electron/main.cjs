const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const { spawn } = require("node:child_process");
const fsSync = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");

const ignoredFolders = new Set([".git", ".rennix", "build", "node_modules"]);

let mainWindow;
let currentProjectRoot = "";
let terminalCwd = process.cwd();
let defaultProjectsDir = "";
let settingsFilePath = "";
let recentProjectsFilePath = "";
let closeConfirmed = false;
let projectWatcher;
const projectWatchTimers = new Map();

app.setName("RenNix Studio");
if (process.platform === "win32") {
  const appDataDir = process.env.APPDATA || path.join(process.env.USERPROFILE || process.cwd(), "AppData", "Roaming");
  const userDataDir = path.join(appDataDir, "RenNix Studio");
  fsSync.mkdirSync(userDataDir, { recursive: true });
  app.setPath("userData", userDataDir);
}

app.whenReady().then(async () => {
  initializeAppPaths();
  await ensureAppStorage();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  stopProjectWatcher();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 980,
    minHeight: 620,
    frame: false,
    backgroundColor: "#1e1e1e",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, "..", "index.html"));
  mainWindow.webContents.on("did-finish-load", () => {
    mainWindow?.webContents.setZoomFactor(1);
  });
  mainWindow.webContents.on("before-input-event", (event, input) => {
    const zoomDirection = getZoomShortcutDirection(input);
    if (!zoomDirection) {
      return;
    }

    event.preventDefault();
    mainWindow?.webContents.send("app:zoom-shortcut", zoomDirection);
  });
  mainWindow.on("maximize", sendWindowState);
  mainWindow.on("unmaximize", sendWindowState);
  mainWindow.on("restore", sendWindowState);
  mainWindow.on("close", (event) => {
    if (closeConfirmed) {
      return;
    }

    event.preventDefault();
    mainWindow?.webContents.send("app:close-request");
  });
}

ipcMain.handle("project:open-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Open RenNix Project",
    properties: ["openDirectory"]
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  currentProjectRoot = result.filePaths[0];
  terminalCwd = currentProjectRoot;
  await saveRecentProject(currentProjectRoot);
  startProjectWatcher(currentProjectRoot);
  return loadProject(currentProjectRoot);
});

ipcMain.handle("app:set-zoom", (_event, factor) => {
  const zoomFactor = Math.min(Math.max(Number(factor) || 1, 0.75), 1.75);
  mainWindow?.webContents.setZoomFactor(zoomFactor);
  return zoomFactor;
});

ipcMain.handle("project:create", async (_event, options = {}) => {
  const name = sanitizeProjectName(options.name || "MyGame");
  const rootPath = options.rootPath
    ? path.resolve(options.rootPath)
    : path.join(defaultProjectsDir, name);

  if (await exists(rootPath)) {
    const entries = await fs.readdir(rootPath);
    if (entries.length > 0) {
      throw new Error(`${rootPath} already exists and is not empty.`);
    }
  }

  await createProjectTemplate(rootPath, name);
  currentProjectRoot = rootPath;
  terminalCwd = rootPath;
  await saveRecentProject(rootPath);
  startProjectWatcher(rootPath);
  return loadProject(rootPath);
});

ipcMain.handle("project:update-settings", async (_event, settings = {}) => {
  assertProjectOpen();
  const manifestPath = path.join(currentProjectRoot, "project.rnx.json");
  const manifest = await readManifest(manifestPath) ?? createManifest(path.basename(currentProjectRoot));
  const name = sanitizeProjectName(settings.name || manifest.name || path.basename(currentProjectRoot));
  const languageVersion = sanitizeVersion(settings.languageVersion || manifest.language?.version || "0.1");
  const targetVersion = sanitizeVersion(settings.targetVersion || manifest.target?.version || manifest.engineVersion || "0.1.0");
  const startLabel = sanitizeStartLabel(settings.startLabel || manifest.game?.startLabel || manifest.runtime?.startLabel || "start");
  const resolutionWidth = clampNumber(settings.resolutionWidth, 320, 7680, manifest.game?.resolution?.width ?? manifest.runtime?.resolution?.width ?? 1280);
  const resolutionHeight = clampNumber(settings.resolutionHeight, 240, 4320, manifest.game?.resolution?.height ?? manifest.runtime?.resolution?.height ?? 720);
  const debugOutputPath = sanitizeRelativeSettingPath(settings.debugOutputPath || findBuildProfile(manifest, "debug")?.outputPath || "build/debug");
  const releaseOutputPath = sanitizeRelativeSettingPath(settings.releaseOutputPath || findBuildProfile(manifest, "release")?.outputPath || "build/release");

  delete manifest.engineVersion;
  delete manifest.runtime;
  manifest.schemaVersion = 1;
  manifest.name = name;
  manifest.language = {
    id: "rnx",
    version: languageVersion
  };
  manifest.target = {
    id: "rennix-native",
    version: targetVersion
  };
  manifest.paths = {
    game: "game",
    assets: "assets",
    build: manifest.paths?.build ?? "build",
    cache: manifest.paths?.cache ?? ".rennix/cache"
  };
  manifest.game = {
    startLabel,
    resolution: {
      width: resolutionWidth,
      height: resolutionHeight
    }
  };
  manifest.buildProfiles = [
    { id: "debug", name: "Debug", outputPath: debugOutputPath },
    { id: "release", name: "Release", outputPath: releaseOutputPath }
  ];

  await writeJson(manifestPath, manifest);
  return loadProject(currentProjectRoot);
});

ipcMain.handle("project:get-default-root", () => {
  return defaultProjectsDir;
});

ipcMain.handle("settings:get", async () => {
  return {
    userDataDir: app.getPath("userData"),
    defaultProjectsDir,
    recentProjects: await readJson(recentProjectsFilePath, [])
  };
});

ipcMain.handle("file:read", async (_event, relativePath) => {
  assertProjectOpen();
  const filePath = resolveProjectPath(relativePath);
  return fs.readFile(filePath, "utf8");
});

ipcMain.handle("file:write", async (_event, relativePath, contents) => {
  assertProjectOpen();
  const filePath = resolveProjectPath(relativePath);
  const normalizedRelativePath = normalizeSlashes(path.relative(path.resolve(currentProjectRoot), filePath));
  if (isProtectedProjectFile(normalizedRelativePath)) {
    throw new Error("Use Project Settings to edit project.rnx.json.");
  }

  await fs.writeFile(filePath, contents, "utf8");
  return true;
});

ipcMain.handle("file:create", async (_event, relativePath, contents = "") => {
  assertProjectOpen();
  assertSafeFileName(path.basename(relativePath));
  const filePath = resolveProjectPath(relativePath);
  const parentPath = path.dirname(filePath);
  const parentStat = await fs.stat(parentPath);
  if (!parentStat.isDirectory()) {
    throw new Error("Parent path is not a directory.");
  }

  await fs.writeFile(filePath, contents, { encoding: "utf8", flag: "wx" });
  return loadProject(currentProjectRoot);
});

ipcMain.handle("file:rename", async (_event, relativePath, newName) => {
  assertProjectOpen();
  assertSafeFileName(newName);
  const oldPath = resolveProjectPath(relativePath);
  const normalizedOldPath = normalizeSlashes(path.relative(path.resolve(currentProjectRoot), oldPath));
  if (isProtectedProjectDirectory(normalizedOldPath) || isProtectedProjectFile(normalizedOldPath)) {
    throw new Error(`${normalizedOldPath} cannot be renamed.`);
  }

  const newPath = path.join(path.dirname(oldPath), newName);
  const rootPath = path.resolve(currentProjectRoot);
  const nextRelativePath = path.relative(rootPath, newPath);
  if (nextRelativePath.startsWith("..") || path.isAbsolute(nextRelativePath)) {
    throw new Error("Path escapes the project root.");
  }

  if (await exists(newPath)) {
    throw new Error(`${newName} already exists.`);
  }

  await fs.rename(oldPath, newPath);
  return {
    project: await loadProject(currentProjectRoot),
    path: normalizeSlashes(nextRelativePath),
    name: newName
  };
});

ipcMain.handle("folder:create", async (_event, relativePath) => {
  assertProjectOpen();
  assertSafeFileName(path.basename(relativePath));
  const folderPath = resolveProjectPath(relativePath);
  await fs.mkdir(folderPath, { recursive: false });
  return loadProject(currentProjectRoot);
});

ipcMain.handle("path:delete", async (_event, relativePath) => {
  assertProjectOpen();
  const targetPath = resolveProjectPath(relativePath);
  const normalizedRelativePath = normalizeSlashes(path.relative(path.resolve(currentProjectRoot), targetPath));
  if (!normalizedRelativePath) {
    throw new Error("Project root cannot be deleted.");
  }

  if (isProtectedProjectDirectory(normalizedRelativePath) || isProtectedProjectFile(normalizedRelativePath)) {
    throw new Error(`${normalizedRelativePath} cannot be deleted.`);
  }

  const stat = await fs.stat(targetPath);
  if (stat.isDirectory()) {
    await fs.rm(targetPath, { recursive: true, force: false });
  } else {
    await fs.unlink(targetPath);
  }

  return loadProject(currentProjectRoot);
});

ipcMain.handle("folder:open-external", async (_event, relativePath) => {
  assertProjectOpen();
  const targetPath = resolveProjectPath(relativePath);
  const stat = await fs.stat(targetPath);
  if (!stat.isDirectory()) {
    throw new Error("Only folders can be opened in File Explorer.");
  }

  const error = await shell.openPath(targetPath);
  if (error) {
    throw new Error(error);
  }

  return true;
});

ipcMain.handle("terminal:run", async (_event, command) => {
  return runShellCommand(command, terminalCwd);
});

ipcMain.handle("terminal:get-cwd", () => {
  return terminalCwd;
});

ipcMain.handle("terminal:set-cwd", async (_event, targetPath) => {
  const nextCwd = path.resolve(terminalCwd, targetPath || ".");
  const stat = await fs.stat(nextCwd);
  if (!stat.isDirectory()) {
    throw new Error(`${nextCwd} is not a directory.`);
  }

  terminalCwd = nextCwd;
  return terminalCwd;
});

ipcMain.handle("window:minimize", () => {
  mainWindow?.minimize();
});

ipcMain.handle("window:maximize-toggle", () => {
  if (!mainWindow) {
    return false;
  }

  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }

  mainWindow.maximize();
  return true;
});

ipcMain.handle("window:is-maximized", () => {
  return Boolean(mainWindow?.isMaximized());
});

ipcMain.handle("window:close", () => {
  mainWindow?.close();
});

ipcMain.handle("window:force-close", () => {
  closeConfirmed = true;
  mainWindow?.close();
});

function sendWindowState() {
  mainWindow?.webContents.send("window:state", {
    isMaximized: mainWindow.isMaximized()
  });
}

function startProjectWatcher(rootPath) {
  stopProjectWatcher();
  try {
    projectWatcher = fsSync.watch(rootPath, { recursive: true }, (_eventType, filename) => {
      if (!filename || shouldIgnoreWatchPath(filename)) {
        return;
      }

      const relativePath = normalizeSlashes(String(filename));
      clearTimeout(projectWatchTimers.get(relativePath));
      projectWatchTimers.set(relativePath, setTimeout(() => {
        projectWatchTimers.delete(relativePath);
        mainWindow?.webContents.send("project:file-changed", relativePath);
      }, 80));
    });
  } catch {
    projectWatcher = null;
  }
}

function stopProjectWatcher() {
  for (const timer of projectWatchTimers.values()) {
    clearTimeout(timer);
  }

  projectWatchTimers.clear();
  projectWatcher?.close();
  projectWatcher = undefined;
}

function shouldIgnoreWatchPath(filename) {
  const normalized = normalizeSlashes(String(filename));
  return normalized
    .split("/")
    .some((part) => ignoredFolders.has(part));
}

function getZoomShortcutDirection(input) {
  if (!(input.control || input.meta) || input.alt) {
    return null;
  }

  const key = String(input.key).toLowerCase();
  if (key === "-" || key === "_") {
    return "out";
  }

  if (key === "+" || key === "=") {
    return "in";
  }

  if (key === "0") {
    return "reset";
  }

  return null;
}

async function loadProject(rootPath) {
  const manifestPath = path.join(rootPath, "project.rnx.json");
  const manifest = await readManifest(manifestPath);
  const files = await buildProjectTree(rootPath);
  const gameConfig = manifest?.game ?? manifest?.runtime ?? {};

  return {
    schemaVersion: 1,
    name: manifest?.name ?? path.basename(rootPath),
    rootPath,
    language: {
      id: manifest?.language?.id ?? "rnx",
      version: manifest?.language?.version ?? "0.1"
    },
    target: {
      id: manifest?.target?.id ?? "rennix-native",
      version: manifest?.target?.version ?? manifest?.engineVersion ?? "0.1.0"
    },
    paths: {
      game: "game",
      assets: "assets",
      build: manifest?.paths?.build ?? "build",
      cache: manifest?.paths?.cache ?? ".rennix/cache"
    },
    game: {
      startLabel: gameConfig.startLabel ?? "start",
      resolution: {
        width: gameConfig.resolution?.width ?? 1280,
        height: gameConfig.resolution?.height ?? 720
      }
    },
    buildProfiles: manifest?.buildProfiles ?? [
      { id: "debug", name: "Debug", outputPath: "build/debug" },
      { id: "release", name: "Release", outputPath: "build/release" }
    ],
    files
  };
}

function initializeAppPaths() {
  defaultProjectsDir = path.join(app.getPath("documents"), "RenNix Projects");
  settingsFilePath = path.join(app.getPath("userData"), "settings.json");
  recentProjectsFilePath = path.join(app.getPath("userData"), "recent-projects.json");
}

async function ensureAppStorage() {
  await fs.mkdir(app.getPath("userData"), { recursive: true });
  await fs.mkdir(defaultProjectsDir, { recursive: true });

  if (!(await exists(settingsFilePath))) {
    await writeJson(settingsFilePath, {
      defaultProjectsDir,
      recentProjectsFile: recentProjectsFilePath
    });
  }

  if (!(await exists(recentProjectsFilePath))) {
    await writeJson(recentProjectsFilePath, []);
  }
}

async function createProjectTemplate(rootPath, name) {
  await fs.mkdir(path.join(rootPath, "game"), { recursive: true });
  await fs.mkdir(path.join(rootPath, "assets", "images"), { recursive: true });
  await fs.mkdir(path.join(rootPath, "assets", "audio"), { recursive: true });
  await fs.mkdir(path.join(rootPath, "assets", "fonts"), { recursive: true });
  await fs.mkdir(path.join(rootPath, "build"), { recursive: true });
  await fs.mkdir(path.join(rootPath, ".rennix", "cache"), { recursive: true });

  await fs.writeFile(
    path.join(rootPath, "project.rnx.json"),
    `${JSON.stringify(createManifest(name), null, 2)}\n`,
    "utf8"
  );
  await fs.writeFile(
    path.join(rootPath, "game", "script.rnx"),
    'label start:\n    "Welcome to RenNix."\n',
    "utf8"
  );
  await fs.writeFile(
    path.join(rootPath, "game", "characters.rnx"),
    'character narrator = "Narrator"\n',
    "utf8"
  );
  await fs.writeFile(
    path.join(rootPath, "game", "screens.rnx"),
    "screen main_menu:\n    text \"RenNix\"\n",
    "utf8"
  );
}

function createManifest(name) {
  return {
    schemaVersion: 1,
    name,
    language: {
      id: "rnx",
      version: "0.1"
    },
    target: {
      id: "rennix-native",
      version: "0.1.0"
    },
    paths: {
      game: "game",
      assets: "assets",
      build: "build",
      cache: ".rennix/cache"
    },
    game: {
      startLabel: "start",
      resolution: {
        width: 1280,
        height: 720
      }
    },
    buildProfiles: [
      { id: "debug", name: "Debug", outputPath: "build/debug" },
      { id: "release", name: "Release", outputPath: "build/release" }
    ]
  };
}

async function saveRecentProject(rootPath) {
  const recentProjects = await readJson(recentProjectsFilePath, []);
  const nextProjects = [
    rootPath,
    ...recentProjects.filter((projectPath) => projectPath !== rootPath)
  ].slice(0, 10);

  await writeJson(recentProjectsFilePath, nextProjects);
}

async function readJson(filePath, fallback) {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

async function writeJson(filePath, data) {
  await fs.writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

async function readManifest(manifestPath) {
  try {
    const json = await fs.readFile(manifestPath, "utf8");
    return JSON.parse(json);
  } catch {
    return null;
  }
}

async function buildProjectTree(rootPath) {
  const preferred = ["game", "assets", "project.rnx.json"];
  const entries = [];

  for (const entry of preferred) {
    const entryPath = path.join(rootPath, entry);
    if (await exists(entryPath)) {
      entries.push(await createNode(rootPath, entryPath));
    }
  }

  const existing = new Set(preferred);
  const rootEntries = await fs.readdir(rootPath, { withFileTypes: true });
  for (const entry of rootEntries) {
    if (existing.has(entry.name) || ignoredFolders.has(entry.name)) {
      continue;
    }

    entries.push(await createNode(rootPath, path.join(rootPath, entry.name)));
  }

  return entries;
}

async function createNode(rootPath, filePath) {
  const stat = await fs.stat(filePath);
  const relativePath = normalizeSlashes(path.relative(rootPath, filePath));
  const node = {
    name: path.basename(filePath),
    path: relativePath,
    kind: stat.isDirectory() ? "directory" : "file"
  };

  if (!stat.isDirectory()) {
    return node;
  }

  const children = await fs.readdir(filePath, { withFileTypes: true });
  node.children = [];
  for (const child of children) {
    if (ignoredFolders.has(child.name)) {
      continue;
    }

    node.children.push(await createNode(rootPath, path.join(filePath, child.name)));
  }

  node.children.sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind === "directory" ? -1 : 1;
    }

    return a.name.localeCompare(b.name);
  });

  return node;
}

function runShellCommand(command, cwd) {
  return new Promise((resolve) => {
    const isWindows = process.platform === "win32";
    const shell = isWindows ? "powershell.exe" : "/bin/bash";
    const args = isWindows
      ? ["-NoLogo", "-NoProfile", "-NonInteractive", "-OutputFormat", "Text", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePowerShellCommand(command)]
      : ["-lc", command];

    const child = spawn(shell, args, {
      cwd,
      windowsHide: true
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      resolve({ code: -1, output: error.message });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 0, output: `${stdout}${cleanPowerShellCliXml(stderr)}` });
    });
  });
}

function encodePowerShellCommand(command) {
  const utf8Setup = [
    "$ProgressPreference = 'SilentlyContinue'",
    "$utf8 = [System.Text.UTF8Encoding]::new($false)",
    "[Console]::InputEncoding = $utf8",
    "[Console]::OutputEncoding = $utf8",
    "$OutputEncoding = $utf8",
    "chcp 65001 > $null"
  ].join("; ");
  return Buffer.from(`${utf8Setup}; ${command}`, "utf16le").toString("base64");
}

function cleanPowerShellCliXml(value) {
  if (!value.startsWith("#< CLIXML")) {
    return value;
  }

  return value
    .replace(/^#< CLIXML\s*/, "")
    .replace(/<S S="Error">([\s\S]*?)<\/S>/g, (_match, text) => `${decodePowerShellXmlText(text)}\n`)
    .replace(/<AV>([\s\S]*?)<\/AV>/g, "")
    .replace(/<[^>]+>/g, "")
    .trimStart();
}

function decodePowerShellXmlText(value) {
  return value
    .replace(/_x000D__x000A_/g, "\n")
    .replace(/_x000D_/g, "\r")
    .replace(/_x000A_/g, "\n")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function assertProjectOpen() {
  if (!currentProjectRoot) {
    throw new Error("No project folder is open.");
  }
}

function resolveProjectPath(relativePath) {
  const filePath = path.resolve(currentProjectRoot, relativePath);
  const rootPath = path.resolve(currentProjectRoot);
  const relative = path.relative(rootPath, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Path escapes the project root.");
  }

  return filePath;
}

function normalizeSlashes(value) {
  return value.replaceAll(path.sep, "/");
}

function sanitizeProjectName(value) {
  const name = String(value).trim().replace(/[<>:"/\\|?*]/g, "-");
  return name || "MyGame";
}

function sanitizeVersion(value) {
  const version = String(value).trim().replace(/[^0-9A-Za-z._-]/g, "");
  return version || "0.1.0";
}

function sanitizeStartLabel(value) {
  const label = String(value).trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(label) ? label : "start";
}

function sanitizeRelativeSettingPath(value) {
  const normalized = normalizeSlashes(String(value).trim()).replace(/^\/+/, "");
  if (!normalized || normalized.startsWith("../") || normalized === "..") {
    return "build";
  }

  return normalized;
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }

  return Math.min(Math.max(Math.round(number), min), max);
}

function findBuildProfile(manifest, id) {
  return manifest.buildProfiles?.find((profile) => profile.id === id);
}

function assertSafeFileName(fileName) {
  if (!fileName || /[<>:"/\\|?*]/.test(fileName)) {
    throw new Error("File name contains invalid characters.");
  }
}

function isProtectedProjectDirectory(relativePath) {
  return relativePath === "game" || relativePath === "assets";
}

function isProtectedProjectFile(relativePath) {
  return relativePath === "project.rnx.json";
}
