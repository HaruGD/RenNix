import { spawn } from "node:child_process";
import electronPath from "electron";

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronPath, ["electron/main.cjs"], {
  env,
  stdio: "inherit",
  windowsHide: false
});

child.on("close", (code) => {
  process.exit(code ?? 0);
});
