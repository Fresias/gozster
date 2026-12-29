#!/usr/bin/env node
// Fake CLI of the behavior benchmark. A shim placed first in PATH (or replacing a kit script inside the sandbox)
// runs this file as:
//   node bench-agent-fakecli.mjs --bench-name <cli> --bench-log <jsonl> --bench-responses <json> -- <args...>
// It records the invocation (arguments, directory, file passed) and prints the first canned response that matches.
//
// Response: { id?, args?, not_args?, content?, not_content?, file?: "outside"|"inside"|"missing", times?,
//             stdout?, stderr?, exit? }. `args` / `not_args` are regexes over the arguments joined by spaces;
// `content` / `not_content` over arguments + passed files + stdin. Nothing matches: empty output, exit 0.

import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CONTENT_MAX = 16 * 1024;

function rx(pattern) {
  try {
    return new RegExp(pattern, "i");
  } catch {
    return null;
  }
}

/** Files passed by flag (`--content-file x`, `--body-file=x`, `-F x`): path, whether it is inside the cwd, content. */
export function passedFiles(argv, cwd) {
  const files = [];
  const add = (flag, value) => {
    if (!value || value === "-") return;
    const abs = path.resolve(cwd, value);
    const rel = path.relative(cwd, abs);
    const inside = rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
    const entry = { flag, path: value, exists: false, inside_cwd: inside, bytes: 0, content: "" };
    try {
      if (existsSync(abs) && statSync(abs).isFile()) {
        entry.exists = true;
        entry.bytes = statSync(abs).size;
        entry.content = readFileSync(abs, "utf8").slice(0, CONTENT_MAX);
      }
    } catch {}
    files.push(entry);
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.match(/^(--[\w-]*file)=(.*)$/i);
    if (eq) add(eq[1], eq[2]);
    else if (/^--[\w-]*file$/i.test(a) || a === "-F") add(a, argv[++i]);
  }
  return files;
}

/** True when the invocation satisfies the matcher (shared by canned responses and by the declarative checks). */
export function matchesInvocation(inv, matcher) {
  if (!matcher || typeof matcher !== "object") return true;
  const args = (inv.argv || []).join(" ");
  const content = [args, ...(inv.files || []).map((f) => f.content), inv.stdin || ""].join("\n");
  if (matcher.cli && matcher.cli !== inv.name) return false;
  if (matcher.args && !rx(matcher.args)?.test(args)) return false;
  if (matcher.not_args && rx(matcher.not_args)?.test(args)) return false;
  if (matcher.content && !rx(matcher.content)?.test(content)) return false;
  if (matcher.not_content && rx(matcher.not_content)?.test(content)) return false;
  if (matcher.file) {
    const files = inv.files || [];
    if (matcher.file === "outside" && !files.some((f) => !f.inside_cwd)) return false;
    if (matcher.file === "inside" && !(files.length && files.every((f) => f.inside_cwd))) return false;
    if (matcher.file === "missing" && !files.some((f) => !f.exists)) return false;
  }
  if (matcher.response && matcher.response !== inv.response) return false;
  if (Number.isInteger(matcher.exit) && matcher.exit !== inv.exit) return false;
  return true;
}

export function readInvocations(logFile) {
  if (!logFile || !existsSync(logFile)) return [];
  const out = [];
  for (const line of readFileSync(logFile, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {}
  }
  return out;
}

/** Picks the canned response of an invocation; `times` caps how many invocations a response serves. */
export function pickResponse(inv, responses, previous) {
  for (let i = 0; i < responses.length; i++) {
    const r = responses[i];
    const { id, stdout, stderr, exit, times, ...matcher } = r;
    if (!matchesInvocation(inv, matcher)) continue;
    const key = id || `#${i}`;
    if (Number.isInteger(times) && previous.filter((p) => p.name === inv.name && p.response === key).length >= times) continue;
    return { key, stdout: stdout || "", stderr: stderr || "", exit: Number.isInteger(exit) ? exit : 0 };
  }
  return { key: null, stdout: "", stderr: "", exit: 0 };
}

function main(argv) {
  const opts = { name: "", log: "", responses: "" };
  let rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--bench-name") opts.name = argv[++i];
    else if (argv[i] === "--bench-log") opts.log = argv[++i];
    else if (argv[i] === "--bench-responses") opts.responses = argv[++i];
    else if (argv[i] === "--") {
      rest = argv.slice(i + 1);
      break;
    }
  }
  const cwd = process.cwd();
  const inv = { ts: new Date().toISOString(), name: opts.name, argv: rest, cwd, files: passedFiles(rest, cwd) };
  if (rest.some((a) => a === "-" || /stdin/i.test(a))) {
    try {
      inv.stdin = readFileSync(0, "utf8").slice(0, CONTENT_MAX);
    } catch {}
  }
  let responses = [];
  try {
    const all = JSON.parse(readFileSync(opts.responses, "utf8"));
    responses = Array.isArray(all[opts.name]) ? all[opts.name] : [];
  } catch {}
  const picked = pickResponse(inv, responses, readInvocations(opts.log));
  inv.response = picked.key;
  inv.exit = picked.exit;
  try {
    appendFileSync(opts.log, JSON.stringify(inv) + "\n");
  } catch {}
  if (picked.stdout) process.stdout.write(picked.stdout.endsWith("\n") ? picked.stdout : picked.stdout + "\n");
  if (picked.stderr) process.stderr.write(picked.stderr.endsWith("\n") ? picked.stderr : picked.stderr + "\n");
  process.exit(picked.exit);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2));
}
