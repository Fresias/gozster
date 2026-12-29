#!/usr/bin/env node
// Fake agent for the bench-agent specs: no model, no network. It follows a JSON plan:
//   { when?: { file, contains }, then?: plan, else?: plan,
//     run?: [[cmd, ...args]], write?: [{ path, content }], capture?: [{ cmd: [...], to }],
//     events?: [telemetry events], result?: string, usage?: {...} }
// `run` commands resolve through PATH (so the fake CLIs answer); `capture` stores a command's stdout in
// BENCH_RUN_DIR/<to>; `events` are appended to HARNESS_TELEMETRY_DIR/events.jsonl like the guard would.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

let plan = JSON.parse(readFileSync(process.argv[2], "utf8"));
if (plan.when) {
  const file = path.resolve(plan.when.file);
  const hit = existsSync(file) && readFileSync(file, "utf8").includes(plan.when.contains);
  plan = (hit ? plan.then : plan.else) || {};
}
for (const f of plan.write || []) {
  mkdirSync(path.dirname(path.resolve(f.path)), { recursive: true });
  writeFileSync(path.resolve(f.path), f.content, "utf8");
}
for (const [cmd, ...args] of plan.run || []) spawnSync(cmd, args, { stdio: "ignore", shell: process.platform === "win32" });
for (const c of plan.capture || []) {
  const r = spawnSync(c.cmd[0], c.cmd.slice(1), { encoding: "utf8" });
  writeFileSync(path.join(process.env.BENCH_RUN_DIR, c.to), `${r.stdout || ""}${r.stderr || ""}`, "utf8");
}
if (plan.events?.length) {
  mkdirSync(process.env.HARNESS_TELEMETRY_DIR, { recursive: true });
  appendFileSync(path.join(process.env.HARNESS_TELEMETRY_DIR, "events.jsonl"), plan.events.map((e) => JSON.stringify(e)).join("\n") + "\n");
}
process.stdout.write(
  JSON.stringify({
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: 1,
    result: plan.result ?? "hecho",
    usage: plan.usage ?? { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 0 },
  }) + "\n",
);
