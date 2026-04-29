export interface ProjectFileNode {
  name: string;
  path: string;
  kind: "file" | "directory";
  children?: ProjectFileNode[];
}

export interface RnxProjectPaths {
  game: "game";
  assets: "assets";
  build: string;
  cache: string;
}

export interface RnxProjectGame {
  startLabel: string;
  resolution: {
    width: number;
    height: number;
  };
}

export interface RnxProjectLanguage {
  id: "rnx";
  version: string;
}

export interface RnxProjectTarget {
  id: "rennix-native";
  version: string;
}

export interface RnxProjectBuildProfile {
  id: string;
  name: string;
  outputPath: string;
}

export interface RnxProject {
  schemaVersion: 1;
  name: string;
  rootPath: string;
  language: RnxProjectLanguage;
  target: RnxProjectTarget;
  paths: RnxProjectPaths;
  game: RnxProjectGame;
  buildProfiles: RnxProjectBuildProfile[];
  files: ProjectFileNode[];
}
