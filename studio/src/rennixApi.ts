import type { RnxProject } from "./models/project.js";

export interface TerminalResult {
  code: number;
  output: string;
}

export interface StudioSettings {
  userDataDir: string;
  defaultProjectsDir: string;
  recentProjects: string[];
}

export interface WindowState {
  isMaximized: boolean;
}

export interface RenameFileResult {
  project: RnxProject;
  path: string;
  name: string;
}

export interface ProjectSettingsUpdate {
  name: string;
  languageVersion: string;
  targetVersion: string;
  startLabel: string;
  resolutionWidth: number;
  resolutionHeight: number;
  debugOutputPath: string;
  releaseOutputPath: string;
}

export type ZoomDirection = "in" | "out" | "reset";

export interface RenNixApi {
  openProjectFolder(): Promise<RnxProject | null>;
  createProject(name: string, rootPath?: string): Promise<RnxProject>;
  updateProjectSettings(settings: ProjectSettingsUpdate): Promise<RnxProject>;
  getDefaultProjectRoot(): Promise<string>;
  getStudioSettings(): Promise<StudioSettings>;
  readFile(relativePath: string): Promise<string>;
  writeFile(relativePath: string, contents: string): Promise<boolean>;
  createFile(relativePath: string, contents?: string): Promise<RnxProject>;
  renameFile(relativePath: string, newName: string): Promise<RenameFileResult>;
  createFolder(relativePath: string): Promise<RnxProject>;
  deletePath(relativePath: string): Promise<RnxProject>;
  openFolderExternal(relativePath: string): Promise<boolean>;
  runTerminal(command: string): Promise<TerminalResult>;
  getTerminalCwd(): Promise<string>;
  setTerminalCwd(targetPath: string): Promise<string>;
  minimizeWindow(): Promise<void>;
  toggleMaximizeWindow(): Promise<boolean>;
  isWindowMaximized(): Promise<boolean>;
  setAppZoom(factor: number): Promise<number>;
  onWindowStateChange(callback: (state: WindowState) => void): void;
  onAppZoomShortcut(callback: (direction: ZoomDirection) => void): void;
  onCloseRequest(callback: () => void): void;
  onProjectFileChanged(callback: (path: string) => void): void;
  closeWindow(): Promise<void>;
  forceCloseWindow(): Promise<void>;
}

declare global {
  interface Window {
    rennix?: RenNixApi;
  }
}
