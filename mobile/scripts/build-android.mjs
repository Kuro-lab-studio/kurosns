import { access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const platformDir = resolve(root, "android");
const variant = String(process.argv[2] || "debug").toLowerCase();

if (!["debug", "release"].includes(variant)) {
  throw new Error("Expected build variant: debug or release");
}

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

if (!(await exists(platformDir))) {
  run("npx", ["cap", "add", "android"]);
}

run("npx", ["cap", "sync", "android"]);
run("node", ["scripts/configure-native-call.mjs"]);

const task = variant === "release" ? "assembleRelease" : "assembleDebug";
if (process.platform === "win32") {
  run("cmd", ["/c", "gradlew.bat", task], platformDir);
} else {
  run("bash", ["./gradlew", task], platformDir);
}

console.log(`Android ${variant} APK build completed.`);
