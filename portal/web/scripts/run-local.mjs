#!/usr/bin/env node
import { spawnSync, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..");
const mode = process.argv[2] === "start" ? "start" : "dev";
const extraArgs = process.argv.slice(3);

const seed = spawnSync(process.execPath, [path.join(here, "seed-demo.mjs")], {
  cwd: webRoot,
  stdio: "inherit",
  env: process.env
});
if (seed.status !== 0) {
  process.exit(seed.status ?? 1);
}

const nextBin = path.join(webRoot, "node_modules", "next", "dist", "bin", "next");
const port = process.env.PORT || "3000";
const child = spawn(
  process.execPath,
  [nextBin, mode, "--hostname", "127.0.0.1", "--port", port, ...extraArgs],
  {
    cwd: webRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      ATLAS_MODE: process.env.ATLAS_MODE ?? "local"
    }
  }
);

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
