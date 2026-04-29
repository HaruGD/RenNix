# RenNix Project Structure

RenNix projects use two fixed content roots:

- `game/` for RenNix script and gameplay definition files.
- `assets/` for images, audio, fonts, video, and other game resources.

Additional folders can be added later, but `game/` and `assets/` stay stable so Studio, the checker, and the compiler can share the same assumptions.

## Default Layout

```text
MyGame/
├─ project.rnx.json
├─ game/
│  ├─ script.rnx
│  ├─ characters.rnx
│  └─ screens.rnx
├─ assets/
│  ├─ images/
│  ├─ audio/
│  └─ fonts/
├─ build/
└─ .rennix/
   └─ cache/
```

## `project.rnx.json`

`project.rnx.json` is the project manifest. It should stay small and stable. Large generated state belongs in `.rennix/`.

```json
{
  "schemaVersion": 1,
  "name": "MyGame",
  "engineVersion": "0.1.0",
  "paths": {
    "game": "game",
    "assets": "assets",
    "build": "build",
    "cache": ".rennix/cache"
  },
  "runtime": {
    "startLabel": "start",
    "resolution": {
      "width": 1280,
      "height": 720
    }
  },
  "buildProfiles": [
    {
      "id": "debug",
      "name": "Debug",
      "outputPath": "build/debug"
    },
    {
      "id": "release",
      "name": "Release",
      "outputPath": "build/release"
    }
  ]
}
```

## Extension Points

The stable roots are intentionally simple:

- Add new script folders under `game/` when needed.
- Add new asset categories under `assets/` when needed.
- Add tool-specific generated data under `.rennix/`.
- Add build targets through `buildProfiles`.

Studio should display `game/` and `assets/` by default, hide `.rennix/` by default, and treat `build/` as generated output.
