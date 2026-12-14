import { access } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}
function run(args) {
  const result = spawnSync("npx", args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
if (!(await exists(resolve(root, "ios")))) run(["cap", "add", "ios"]);
run(["cap", "sync", "ios"]);
run(["node", "scripts/configure-native-call.mjs"]);
console.log("KURO SNS iOS native call configuration prepared. Build/signing requires macOS and Xcode.");
