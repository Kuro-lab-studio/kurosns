import { mkdir, copyFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "www");
await mkdir(out, { recursive: true });
await copyFile(resolve(root, "index.html"), resolve(out, "index.html"));
await copyFile(resolve(root, "manifest.webmanifest"), resolve(out, "manifest.webmanifest"));
console.log("KURO SNS Mobile web shell copied to www/");
