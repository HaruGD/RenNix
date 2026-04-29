import type { RnxProject } from "../models/project.js";

export class ProjectService {
  createSampleProject(): RnxProject {
    return {
      schemaVersion: 1,
      name: "RenNix",
      rootPath: "",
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
        {
          id: "debug",
          name: "Debug",
          outputPath: "build/debug"
        },
        {
          id: "release",
          name: "Release",
          outputPath: "build/release"
        }
      ],
      files: [
        {
          name: "game",
          path: "game",
          kind: "directory",
          children: [
            { name: "script.rnx", path: "game/script.rnx", kind: "file" },
            { name: "characters.rnx", path: "game/characters.rnx", kind: "file" },
            { name: "screens.rnx", path: "game/screens.rnx", kind: "file" }
          ]
        },
        {
          name: "assets",
          path: "assets",
          kind: "directory",
          children: [
            { name: "images", path: "assets/images", kind: "directory", children: [] },
            { name: "audio", path: "assets/audio", kind: "directory", children: [] },
            { name: "fonts", path: "assets/fonts", kind: "directory", children: [] }
          ]
        },
        { name: "project.rnx.json", path: "project.rnx.json", kind: "file" }
      ]
    };
  }
}
