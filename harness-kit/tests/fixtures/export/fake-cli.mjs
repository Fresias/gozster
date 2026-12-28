#!/usr/bin/env node
// CLI falsa para harness-export.spec.ts: responde desde un mapa JSON (FAKE_CLI_DATA) y anota cada llamada (FAKE_CLI_LOG).
// Clave del mapa: los argumentos unidos por un espacio. `{ "__fail": "mensaje", "__code": 3 }` simula un comando que falla.
import { appendFileSync, readFileSync } from "node:fs";

const key = process.argv.slice(2).join(" ");
if (process.env.FAKE_CLI_LOG) appendFileSync(process.env.FAKE_CLI_LOG, `${key}\n`);
const data = JSON.parse(readFileSync(process.env.FAKE_CLI_DATA, "utf8"));
const hit = data[key];
if (hit === undefined) {
  process.stderr.write(`unknown command: ${key}\n`);
  process.exit(2);
}
if (hit && typeof hit === "object" && "__fail" in hit) {
  process.stderr.write(`${hit.__fail}\n`);
  process.exit(hit.__code || 1);
}
process.stdout.write(JSON.stringify(hit));
