/**
 * telemetry-deep.mjs — Análisis profundo de la telemetría del guard.
 *
 * Módulo versionado (invocado vía `harness-telemetry.mjs --deep`).
 * Reutiliza `filterEvents`, `summarize`, `isExcludedEvent` y `pairPrePostEvents`
 * de `harness-kit/core/scripts/harness-telemetry.mjs`, y aprovecha los campos
 * de fidelidad v2: rutas completas/relativizadas, `start`/`limit`/`bounded`,
 * `cwd`, `kind: "search"`, `id`, `ok` y duración medida (`post.ts - pre.ts`).
 *
 * Sin dependencias externas. Node >= 18. Windows y Linux. UTF-8 sin BOM.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  classifyNativeRead,
  detectGhPrCommands,
  evaluateShellPolling,
  isAntigravityBrainPath,
} from "../guard/guard-core.mjs";
import { CMD_MAX, TELEMETRY_SCHEMA, countableSignals, detectOrch, loadTelemetryExtensions, resolveTelemetryDir } from "../guard/telemetry.mjs";
import {
  filterEvents,
  isExcludedEvent,
  isNonActionEvent,
  NON_ACTION_PHASES,
  pairPrePostEvents,
  parseJsonl,
  percentile,
  sessionStartEvents,
  summarize,
} from "../scripts/harness-telemetry.mjs";

export const VERSION = "2.2.0";
export const LEGACY_CMD_MAX = 120;
export const V2_CMD_MAX = 300;
export const DEFAULT_GATE_MIN_SEC = 60;
const DUP_WINDOW_MS = 10 * 60 * 1000;
const JSON_TOP = 100;
const CUT_SIG_PREFIX = "(cortado a ";

// ───────────────────────────── utilidades ─────────────────────────────

function git(args, cwd) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 15000,
    }).trim();
  } catch {
    return null;
  }
}

function stats(values) {
  const s = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  return {
    n: s.length,
    p50: s.length ? percentile(s, 50) : null,
    p90: s.length ? percentile(s, 90) : null,
    p95: s.length ? percentile(s, 95) : null,
    max: s.length ? s[s.length - 1] : null,
    sum: s.reduce((a, b) => a + b, 0),
  };
}

function inc(m, k, by = 1) {
  m.set(k, (m.get(k) || 0) + by);
}
function addTo(m, k, v) {
  let a = m.get(k);
  if (!a) {
    a = [];
    m.set(k, a);
  }
  a.push(v);
}
function addSet(m, k, v) {
  let a = m.get(k);
  if (!a) {
    a = new Set();
    m.set(k, a);
  }
  a.add(v);
}
function top(m, n) {
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, n);
}

const r1 = (x) => (x == null || !Number.isFinite(x) ? "–" : String(Math.round(x * 10) / 10));
const sec = (ms) => (ms == null ? "–" : r1(ms / 1000));
const mins = (ms) => (ms == null ? "–" : r1(ms / 60000));
const hrs = (ms) => (ms == null ? "–" : r1(ms / 3600000));
const pc = (a, b) => (b ? `${r1((100 * a) / b)}%` : "–");
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ───────────────────────────── parseo de shell ─────────────────────────────

const BLOCK_HELPERS = new Set(["foreach-object", "%", "where-object", "?"]);

/**
 * Parte un comando en tramos (&&, ||, ;, |, salto de línea y bloques { } de bash/PowerShell)
 * respetando comillas y ${VAR}. Los tramos dentro del bloque de un helper de pipe
 * (`Where-Object { … }`, `ForEach-Object { … }`) llevan `inBlock`: no son el comando principal.
 */
function splitTopLevel(cmd) {
  const out = [];
  let cur = "";
  let q = null;
  let piped = false;
  const blocks = [];
  const push = (nextPiped) => {
    const t = cur.trim();
    if (t) out.push({ text: t, piped, inBlock: blocks.includes(true) });
    cur = "";
    piped = nextPiped;
  };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) {
      cur += c;
      if (c === q) q = null;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      cur += c;
      continue;
    }
    if (c === "$" && cmd[i + 1] === "{") {
      const end = cmd.indexOf("}", i + 2);
      const stop = end < 0 ? cmd.length : end + 1;
      cur += cmd.slice(i, stop);
      i = stop - 1;
      continue;
    }
    if (c === "{" || c === "}") {
      if (c === "{") {
        const head = cur.trim().split(/\s+/)[0].toLowerCase();
        const helper = piped && BLOCK_HELPERS.has(head);
        push(false);
        blocks.push(helper);
      } else {
        push(false);
        blocks.pop();
      }
      continue;
    }
    if (c === ";" || c === "\n") {
      push(false);
      continue;
    }
    if (c === "&" && cmd[i + 1] === "&") {
      push(false);
      i++;
      continue;
    }
    if (c === "|" && cmd[i + 1] === "|") {
      push(false);
      i++;
      continue;
    }
    if (c === "|") {
      push(true);
      continue;
    }
    cur += c;
  }
  push(false);
  return out;
}

function tokenize(s) {
  const out = [];
  let cur = "";
  let q = null;
  let has = false;
  for (const c of s) {
    if (q) {
      if (c === q) q = null;
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      has = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (has || cur) {
        out.push(cur);
        cur = "";
        has = false;
      }
      continue;
    }
    cur += c;
  }
  if (has || cur) out.push(cur);
  return out;
}

const TRIVIAL = new Set([
  "cd",
  "set-location",
  "sl",
  "pushd",
  "popd",
  "push-location",
  "pop-location",
  "chdir",
  "echo",
  "printf",
  "write-output",
  "write-host",
  "export",
  "set",
  "true",
  "false",
  ":",
  "clear",
  "cls",
  "$env",
  "(control)",
]);
const CD = new Set(["cd", "set-location", "sl", "pushd", "push-location", "chdir"]);
const LIMITERS = new Set([
  "head",
  "tail",
  "select-object",
  "select",
  "wc",
  "measure-object",
  "grep",
  "rg",
  "findstr",
  "select-string",
  "sls",
  "out-null",
]);
const PIPE_HELPERS = new Set([
  "foreach-object",
  "%",
  "where-object",
  "?",
  "sort",
  "sort-object",
  "uniq",
  "cut",
  "awk",
  "xargs",
  "tr",
  "jq",
  "format-table",
  "ft",
  "out-string",
  "convertfrom-json",
  "tee",
  "tee-object",
]);
const CONTROL_ONLY = new Set([
  "for", "foreach", "done", "fi", "esac", "case", "function", "in", "[", "[[", "test",
  "break", "continue", "return", "exit",
]);
const CONTROL_PREFIX = new Set(["do", "then", "else", "if", "elif", "elseif", "while", "until", "!", "try", "catch", "finally"]);
// PowerShell `if (…)`, `while (…)`, `foreach (…)`, `switch (…)`: la condición no es un comando.
const PS_CONDITION = new Set(["if", "elseif", "while", "foreach", "switch", "until"]);
// Variables que apuntan al CLI de Multica: `M="$MULTICA_CLI_PATH"` (bash) o `$m = $env:MULTICA_CLI_PATH` (PS).
const MULTICA_ALIAS_RE = /(?:^|[\s;&|(])\$?([A-Za-z_]\w*)\s*=\s*["']?\$\{?(?:env:)?MULTICA_CLI_PATH\b/gi;
const VIEW_PROGS = new Set(["cat", "type", "get-content", "gc", "head", "tail", "sed", "less", "more", "bat", "nl"]);
const VALUE_FLAGS = new Set([
  "--reporter",
  "--outputFile",
  "--outputfile",
  "-t",
  "--testNamePattern",
  "--project",
  "--config",
  "-c",
  "--root",
  "-r",
  "--dir",
  "--pool",
  "--environment",
  "--shard",
  "--maxWorkers",
  "--minWorkers",
]);

function baseProg(t) {
  return String(t)
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    .toLowerCase()
    .replace(/\.(exe|cmd|bat|ps1)$/, "");
}
function firstNonFlag(t, start) {
  for (let i = start; i < t.length; i++) if (t[i] && !t[i].startsWith("-")) return [t[i], i];
  return [null, -1];
}
function hasPositional(t, start) {
  for (let i = start; i < t.length; i++) {
    const x = t[i];
    if (x === "--") continue;
    if (/^\d?>|^[<>]/.test(x)) break;
    if (x.startsWith("-")) {
      if (VALUE_FLAGS.has(x)) i++;
      continue;
    }
    if (["run", "watch", "related", "bench", "dev"].includes(x)) continue;
    return true;
  }
  return false;
}
function npxSig(t) {
  let [pkg, i] = firstNonFlag(t, 1);
  if (!pkg) return "npx";
  pkg = pkg.replace(/(.)@[^/]*$/, "$1");
  const name = baseProg(pkg);
  if (name === "vitest") return `npx vitest ${hasPositional(t, i + 1) ? "<archivo>" : "(suite completa)"}`;
  if (["playwright", "supabase", "next", "prisma", "tsx"].includes(name)) {
    const [sub] = firstNonFlag(t, i + 1);
    return sub && /^[a-z][a-z:-]*$/.test(sub) ? `npx ${name} ${sub}` : `npx ${name}`;
  }
  return `npx ${name}`;
}

/** Firma normalizada de un tramo: programa + subcomando, sin argumentos. */
function segSig(text, depth = 0, aliases = null) {
  const t = tokenize(text);
  while (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) t.shift();
  // Agrupadores y literales sueltos de PowerShell: `(& cmd)`, `@(…)`, `, @{…}`, `)`.
  if (t.length) t[0] = t[0].replace(/^[(,@]+/, "");
  while (t.length && (!t[0] || /^[,()@;]+$/.test(t[0]))) t.shift();
  if (t[0] === "&" || t[0] === ".") t.shift();
  const alias = t.length ? /^\$\{?([A-Za-z_]\w*)\}?$/.exec(t[0]) : null;
  if (alias && aliases?.has(alias[1].toLowerCase()) && t[1] !== "=") t[0] = "multica";
  if (t.length && /^\$(env:)?multi/i.test(t[0]) && t[1] !== "=") t[0] = "multica";
  if (t.length && /^\$env:/i.test(t[0])) return "$env";
  // PowerShell `$x = <comando>`: la firma es la del comando; un literal (`"…"`, `@(…)`, número, `$y`) es entorno.
  const assign = /^\s*\$[A-Za-z_][\w:]*\s*=\s*([\s\S]*)$/.exec(text);
  if (assign && t[0]?.startsWith("$")) {
    const rhs = assign[1].trim();
    if (!rhs || /^["'@$\d[{,-]/.test(rhs) || depth >= 6) return "$env";
    return segSig(rhs, depth + 1, aliases) || "$env";
  }
  if (!t.length) return null;
  // Variable sola o propiedad (`$p`, `$_.CommandLine`): salida de un valor, no un comando.
  if (/^\$[\w:.]+$/.test(t[0])) return null;
  const kw = t[0].toLowerCase();
  if (CONTROL_ONLY.has(kw)) return "(control)";
  if (PS_CONDITION.has(kw) && /^\(/.test(t[1] || "")) return "(control)";
  if (CONTROL_PREFIX.has(kw)) return t.length > 1 && depth < 6 ? segSig(t.slice(1).join(" "), depth + 1, aliases) : null;
  const p = baseProg(t[0]);
  if (p === "env" && t.length > 1) {
    let i = 1;
    while (i < t.length && (t[i].startsWith("-") || /^[A-Za-z_]\w*=/.test(t[i]))) i += /^(-u|--unset|-C|--chdir)$/.test(t[i]) ? 2 : 1;
    return i < t.length && depth < 6 ? segSig(t.slice(i).join(" "), depth + 1, aliases) : "env";
  }
  if (["time", "command", "exec"].includes(p) && t.length > 1) return segSig(t.slice(1).join(" "), depth, aliases);
  // `Set-Location repo node …` (saltos de línea aplanados): cd toma un solo argumento, lo demás es otro comando.
  if (CD.has(p) && depth < 6) {
    let skip = /^-(path|literalpath)$/i.test(t[1] || "") ? 3 : 2;
    // `cd dir 2>/dev/null`: la redirección es del cd, no otro programa.
    while (skip < t.length && /^\d?>|^[<>]/.test(t[skip])) skip++;
    if (t.length > skip) return segSig(t.slice(skip).join(" "), depth + 1, aliases) || p;
  }
  if (["bash", "sh", "zsh"].includes(p)) {
    const ci = t.indexOf("-c");
    if (ci > 0 && t[ci + 1] && depth < 3) return mainOf(t[ci + 1], depth + 1, aliases).main;
    const [script] = firstNonFlag(t, 1);
    return script ? `bash ${baseProg(script)}` : p;
  }
  if (p === "powershell" || p === "pwsh") {
    const ci = t.findIndex((x) => /^-(c|command)$/i.test(x));
    if (ci > 0 && depth < 3) return mainOf(t.slice(ci + 1).join(" "), depth + 1).main;
    const fi = t.findIndex((x) => /^-(f|file)$/i.test(x));
    if (fi > 0 && t[fi + 1]) return `pwsh ${baseProg(t[fi + 1])}`;
    return p;
  }
  if (p === "cmd") {
    const ci = t.findIndex((x) => /^\/c$/i.test(x));
    if (ci > 0 && depth < 3) return mainOf(t.slice(ci + 1).join(" "), depth + 1).main;
    return p;
  }
  switch (p) {
    case "git": {
      let i = 1;
      while (i < t.length && t[i].startsWith("-")) {
        i += ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(t[i]) ? 2 : 1;
      }
      const sub = t[i];
      if (!sub) return "git";
      const rest = t.slice(i + 1);
      if (["worktree", "stash", "remote", "submodule", "notes", "bisect", "sparse-checkout"].includes(sub)) {
        const [s2] = firstNonFlag(t, i + 1);
        return s2 && /^[a-z-]+$/.test(s2) ? `git ${sub} ${s2}` : `git ${sub}`;
      }
      if (sub === "branch" && rest.some((x) => ["-D", "-d", "--delete"].includes(x))) return "git branch -d/-D";
      if (sub === "branch" && rest.some((x) => x === "-m" || x === "-M")) return "git branch -m";
      if (sub === "push" && rest.some((x) => /^(--force|--force-with-lease|-f)$/.test(x) || /^\+/.test(x))) {
        return "git push (forzado)";
      }
      if (sub === "reset" && rest.includes("--hard")) return "git reset (hard)";
      return `git ${sub}`;
    }
    case "npm":
    case "pnpm":
    case "yarn": {
      const [sub, i] = firstNonFlag(t, 1);
      if (!sub) return p;
      if (sub === "run" || sub === "run-script") {
        const [script, j] = firstNonFlag(t, i + 1);
        if (!script) return `${p} run`;
        const targeted = /^test/.test(script) && hasPositional(t, j + 1);
        return `${p} run ${script}${targeted ? " <archivo>" : ""}`;
      }
      if (sub === "test" || sub === "t") return `${p} test${hasPositional(t, i + 1) ? " <archivo>" : ""}`;
      if (sub === "exec" || sub === "x") return npxSig(t.slice(i));
      if (["i", "install", "add", "ci"].includes(sub)) return `${p} ${sub === "i" ? "install" : sub}`;
      return `${p} ${sub}`;
    }
    case "npx":
    case "bunx":
    case "pnpx":
      return npxSig(t);
    case "node": {
      if (t.some((x) => ["-e", "--eval", "-p", "--print"].includes(x))) return "node -e";
      const [script] = firstNonFlag(t, 1);
      if (!script) return "node";
      const base = baseProg(script);
      if (base === "harness-pr-status.mjs" && t.some((x) => x === "--wait-checks" || x.startsWith("--wait-checks="))) {
        return "node harness-pr-status.mjs --wait-checks";
      }
      if (base === "multica-ctx.mjs" && t.some((x) => x === "--agents" || x.startsWith("--agents="))) {
        return "node multica-ctx.mjs --agents";
      }
      return `node ${base}`;
    }
    case "python":
    case "python3":
    case "py": {
      if (t.includes("-c")) return "python -c";
      const [script] = firstNonFlag(t, 1);
      return script ? `python ${baseProg(script)}` : "python";
    }
    case "gh":
    case "multica": {
      const [a, i] = firstNonFlag(t, 1);
      if (!a) return p;
      const [b] = firstNonFlag(t, i + 1);
      return b && a !== "api" && /^[a-z][a-z-]*$/.test(b) ? `${p} ${a} ${b}` : `${p} ${a}`;
    }
    case "sed":
      return t.some((x) => /^-i/.test(x) || x === "--in-place") ? "sed -i" : "sed";
    case "ri":
      return "remove-item";
    default:
      return p;
  }
}

function isPathish(x) {
  if (!x || x.startsWith("-") || /^\d+(,\d+)?p?$/.test(x)) return false;
  return /[\\/]/.test(x) || /\.[A-Za-z0-9]{1,8}$/.test(x);
}
function viewTarget(text) {
  const t = tokenize(text);
  let last = null;
  for (let i = 1; i < t.length; i++) if (isPathish(t[i])) last = t[i];
  return last;
}

/** Firma principal de un comando completo + métricas de encadenamiento. */
export function mainOf(cmd, depth = 0, parentAliases = null) {
  const aliases = new Set(parentAliases || []);
  for (const m of String(cmd || "").matchAll(MULTICA_ALIAS_RE)) aliases.add(m[1].toLowerCase());
  const subs = [];
  const flat = String(cmd || "").replace(/\$\(([^()]*)\)/g, (_m, inner) => {
    subs.push(inner);
    return "__SUB__";
  });
  const segs = splitTopLevel(flat);
  const sigs = [];
  let main = null;
  let firstAny = null;
  let limited = false;
  let cdPrefix = false;
  const views = [];
  segs.forEach((s, idx) => {
    if (s.inBlock) return;
    const sig = segSig(s.text, depth, aliases);
    if (!sig) return;
    sigs.push(sig);
    if (idx === 0 && segs.length > 1 && CD.has(sig)) cdPrefix = true;
    if (!firstAny && sig !== "(control)") firstAny = sig;
    const head = sig.split(" ")[0];
    if (s.piped && LIMITERS.has(head)) {
      limited = true;
      return;
    }
    if (s.piped && PIPE_HELPERS.has(head)) return;
    if (!main && !TRIVIAL.has(sig)) main = sig;
    if (VIEW_PROGS.has(head) && sig !== "sed -i") {
      const tgt = viewTarget(s.text);
      if (tgt) views.push(tgt);
    }
  });
  if (depth < 3) {
    for (const inner of subs) {
      const r = mainOf(inner, depth + 1, aliases);
      sigs.push(...r.sigs);
      views.push(...r.views);
      if (!main && !TRIVIAL.has(r.main) && r.main !== "(vacío)") main = r.main;
    }
  }
  return { main: main || firstAny || "(vacío)", sigs, count: segs.length + subs.length, cdPrefix, limited, views };
}

/**
 * Invocación real de `harness-ship.mjs` (no `--help`), también embebida: tras `git checkout … &&`, en un
 * `Set-Location` con saltos de línea aplanados (PowerShell/AGY) o después de un heredoc colapsado.
 */
export function isShipCmd(cmd) {
  return /(?:^|[\s;&|(])node\s+(?:"[^"]*[\\/])?(?:\S*[\\/])?harness-ship\.mjs\b(?![^;&|\n]*--help)/.test(String(cmd || ""));
}

/**
 * Devuelve la firma principal de un evento (comando de shell o kind de herramienta).
 * Usada por `summarize` para el top de firmas por duración y por el análisis profundo.
 */
export function commandSignature(cmd, options = {}) {
  const kind = options.kind || "shell";
  if (kind !== "shell") return kind || "other";
  const raw = String(cmd || "");
  const cmdMax = options.cmdMax || CMD_MAX;
  const trunc = raw.length >= cmdMax;
  const p = mainOf(raw);
  if (trunc && (TRIVIAL.has(p.main) || p.main === "(vacío)")) {
    return `${CUT_SIG_PREFIX}${cmdMax} car.)`;
  }
  return p.main;
}

const FAMILY_RULES = [
  ["comando cortado (solo cd/entorno visible)", (s) => s.startsWith(CUT_SIG_PREFIX)],
  ["gh", (s) => s === "gh" || s.startsWith("gh ") || /\bharness-pr-status(?:\.mjs)?\b/.test(s)],
  ["multica", (s) => s.startsWith("multica") || /\bmultica-(?:ctx|post)(?:\.mjs)?\b/.test(s)],
  ["arnés (harness-*)", (s) => /harness[-_]/.test(s)],
  ["búsqueda", (s) => /^(rg|grep|egrep|fgrep|findstr|select-string|sls|ag|ack|git grep)$/.test(s)],
  ["tests", (s) => /^(npm|pnpm|yarn) (test|run test)/.test(s) || /^npx (vitest|playwright)/.test(s)],
  [
    "build/typecheck/lint",
    (s) => /^(npm|pnpm|yarn) run (build|typecheck|type-check|lint|check)/.test(s) || /^npx (tsc|eslint|next)/.test(s),
  ],
  ["git", (s) => s.startsWith("git ")],
  [
    "operaciones de archivos",
    (s) =>
      /^(rm|remove-item|del|rmdir|rd|mv|move-item|cp|copy-item|mkdir|new-item|touch|set-content|out-file|add-content|sed -i|rename-item)$/.test(
        s,
      ),
  ],
  ["ver archivo por shell", (s) => VIEW_PROGS.has(s.split(" ")[0])],
  ["listar archivos", (s) => /^(ls|dir|tree|find|fd|get-childitem|gci|test-path|resolve-path|get-item)$/.test(s)],
  ["dependencias", (s) => /^(npm|pnpm|yarn) (install|ci|add)/.test(s)],
  ["supabase/db", (s) => /supabase|psql/.test(s)],
  ["node/python/scripts", (s) => /^(node|python|npx|pwsh|bash)\b/.test(s)],
  ["cd/entorno", (s) => TRIVIAL.has(s)],
];

export function family(sig) {
  if (!sig) return "otro";
  for (const [name, test] of FAMILY_RULES) if (test(sig)) return name;
  return "otro";
}

const MULTICA_READ_SUBS = new Set([
  "multica issue get",
  "multica issue list",
  "multica issue comment list",
  "multica issue search",
  "multica issue children",
  "multica agent list",
  "multica issue runs",
  "multica issue wakeup list",
  "multica issue wakeup get",
  "multica chat wakeup list",
  "multica chat wakeup get",
  "multica attachment download",
  "multica daemon status",
]);

const MULTICA_WRITE_SUBS = new Set([
  "multica issue create",
  "multica issue update",
  "multica issue edit-description",
  "multica issue status",
  "multica issue assign",
  "multica issue comment add",
  "multica issue wakeup create",
  "multica issue wakeup update",
  "multica issue wakeup cancel",
  "multica issue wakeup disable",
  "multica chat wakeup create",
  "multica chat wakeup update",
  "multica chat wakeup cancel",
  "multica chat wakeup disable",
  "multica attachment upload",
  "multica repo checkout",
]);

/**
 * Clasifica una llamada Multica (`_fam === "multica"`) en `read | write | help | other`
 * y devuelve su subcomando normalizado (resolviendo `comment <accion>` y `wakeup <accion>`).
 */
export function classifyMulticaCall(sig, cmd = "") {
  const s = String(sig || "");
  const c = String(cmd || "");
  if (/(?:^|\s)(?:--help|-h)(?:\s|$)/.test(c)) {
    return { category: "help", subcommand: s };
  }
  if (/\bmultica-ctx(?:\.mjs)?\b/.test(s)) {
    return { category: "read", subcommand: s };
  }
  if (/\bmultica-post(?:\.mjs)?\b/.test(s)) {
    return { category: "write", subcommand: s };
  }
  let sub = s;
  if (s === "multica issue comment") {
    const m = c.match(/\bcomment\s+([a-z][a-z-]*)\b/i);
    if (m) sub = `multica issue comment ${m[1].toLowerCase()}`;
  } else if (s === "multica issue wakeup" || s === "multica chat wakeup") {
    const m = c.match(/\bwakeup\s+([a-z][a-z-]*)\b/i);
    if (m) sub = `${s} ${m[1].toLowerCase()}`;
  }
  if (MULTICA_READ_SUBS.has(sub)) return { category: "read", subcommand: sub };
  if (MULTICA_WRITE_SUBS.has(sub)) return { category: "write", subcommand: sub };
  return { category: "other", subcommand: sub };
}

/** True cuando un comando shell tiene un tramo `cat` con redirección `>` y heredoc `<<` (escritura, no lectura). */
function isCatHeredocWrite(cmd) {
  const s = String(cmd || "");
  if (!s.includes("<<")) return false;
  return /(?:^|[;&|\n]\s*)(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s+)*cat\s+(?:>>?\s*\S+[\s\S]*<<|<<[\s\S]*>>?\s*\S+)/i.test(
    s,
  );
}

function isReadOnly(e) {
  if (e._kind === "read" || e._kind === "read_many" || e._kind === "search") return true;
  if (e._kind !== "shell") return false;
  const s = e._sig;
  return (
    ["búsqueda", "listar archivos", "ver archivo por shell"].includes(e._fam) ||
    /^git (status|diff|log|show|branch|rev-parse|ls-files|remote|config|blame|describe)$/.test(s) ||
    /^multica \S+ (get|list|view|show|status|search)$/.test(s) ||
    /\bmultica-ctx(?:\.mjs)?\b/.test(s) ||
    /\bharness-pr-status(?:\.mjs)?\b/.test(s) ||
    /^gh \S+ (view|list|checks|status|diff)$/.test(s) ||
    s === "gh api"
  );
}

const LITERAL_FAMS = new Set(["búsqueda", "ver archivo por shell"]);
const LITERAL_SIGS = new Set(["git commit", "echo", "printf", "write-output", "write-host"]);
const NEVER_LITERAL = new Set([
  "read.guard-installed",
  "read.oversize",
  "shell.oversize-cat",
  "fs.protected",
  "db.append-only",
]);

export function looksLiteral(e, rule) {
  if (e._kind !== "shell" || NEVER_LITERAL.has(rule)) return false;
  if (rule === "pr.requires-seal") {
    const rawCmd = e._cmd ?? e.cmd ?? "";
    if (rawCmd) {
      return !detectGhPrCommands(rawCmd).some((m) => m.action === "pr.create");
    }
    return e._fam === "búsqueda" || e._sig === "git commit" || e._sig === "echo" || e._sig === "write-output";
  }
  if (rule === "pr.merge-check") {
    const rawCmd = e._cmd ?? e.cmd ?? "";
    if (rawCmd) {
      if (/gh\s+api\s+[^;&|]*statuses\//i.test(rawCmd) && /harness\/merge-check/i.test(rawCmd)) return false;
      return !detectGhPrCommands(rawCmd).some((m) => m.action === "pr.merge" || m.action === "api.merge");
    }
    return e._fam === "búsqueda" || e._sig === "git commit" || e._sig === "echo" || e._sig === "write-output";
  }
  if (rule.startsWith("pr.")) {
    return e._fam === "búsqueda" || e._sig === "git commit" || e._sig === "echo" || e._sig === "write-output";
  }
  if (LITERAL_FAMS.has(e._fam) || LITERAL_SIGS.has(e._sig)) return true;
  if (e._fam === "multica" || e._fam === "gh") return true;
  return false;
}

// ───────────────────────────── rutas ─────────────────────────────

/**
 * `prepareCmd` colapsa saltos de línea en espacios: con `gh pr merge … gh pr create …` el detector
 * estructural ve solo el merge (sus args absorben el resto) y no corre la red de seguridad.
 * Si detecta alguna invocación `gh`, reevalúa cada cola que empieza en un `gh` posterior (GOZS-804).
 */
function ghStartsOutsideQuotes(cmd) {
  const out = [];
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "g" && cmd.startsWith("gh", i) && /\s/.test(cmd[i + 2] ?? "") && (i === 0 || /[^\w.-]/.test(cmd[i - 1]))) out.push(i);
  }
  return out;
}

function hasRealPrCreate(cmd) {
  const found = detectGhPrCommands(cmd);
  if (found.some((m) => m.action === "pr.create")) return true;
  if (found.length === 0) return false;
  const starts = ghStartsOutsideQuotes(cmd).slice(1, 9);
  return starts.some((at) => detectGhPrCommands(cmd.slice(at)).some((m) => m.action === "pr.create"));
}

/**
 * Clasifica un evento de bloqueo para el total comparable (C4), aplicado de forma idéntica a ambas ventanas.
 * Excluye:
 * - reglas que no existían en la línea base (`shell.polling`, `git.clean-nondry`, `shell.credential-leak`
 *   y `read.sensitive` sobre almacenes de credenciales del usuario);
 * - bloqueos sobre `kind: "search"` (no registrados en la línea base);
 * - clases de falso positivo eliminadas por definición:
 *   - `pr.requires-seal` sin invocación real según `detectGhPrCommands`;
 *   - `fs.protected` sobre la carpeta de borradores de Antigravity o sobre lecturas de `~/.claude/projects/<project>/tool-results/`.
 * Devuelve `{ comparable: boolean, reason: string | null }`.
 */
export function classifyComparableBlock(e) {
  if (!e || e.decision !== "block") return { comparable: false, reason: "notBlock" };
  const rule = e.rule || "";
  if (rule === "shell.polling" || rule === "git.clean-nondry" || rule === "shell.credential-leak") {
    return { comparable: false, reason: "newRules" };
  }
  if ((e.kind || e._kind) === "search") return { comparable: false, reason: "searchKind" };
  const cmd = String(e.cmd ?? e._cmd ?? "");
  // GOZS-1166: read.sensitive sobre almacenes de credenciales del usuario (variante nueva, no estaba en la línea base).
  if (
    rule === "read.sensitive" &&
    /(?:^|[/\\])(\.ssh|\.aws|\.gnupg|\.supabase|\.config[/\\]gh|GitHub CLI|\.git-credentials|\.netrc|_netrc)([/\\]|$)/i.test(cmd)
  ) {
    return { comparable: false, reason: "newRules" };
  }
  if (rule === "pr.requires-seal") {
    const isReal = hasRealPrCreate(cmd);
    if (!isReal) return { comparable: false, reason: "prSealLiterals" };
  }
  if (rule === "fs.protected") {
    if (isAntigravityBrainPath(cmd) || /\.gemini[/\\]antigravity(?:-cli)?[/\\]brain(?:[/\\]|$)/i.test(cmd)) {
      return { comparable: false, reason: "fsProtectedFp" };
    }
    if (cmd.length === LEGACY_CMD_MAX && /\.gemini[/\\]a[ntigravity\-clibrain/\\]*$/i.test(cmd)) {
      return { comparable: false, reason: "fsProtectedFp" };
    }
    if (/\.claude[/\\]projects[/\\][^/\\\s"']+[/\\]tool-results[/\\]/i.test(cmd)) {
      const kind = e.kind || e._kind || "";
      const looksWrite =
        /\b(?:write_text|write_bytes|writeFileSync|writeFile|appendFileSync|appendFile)\b/.test(cmd) ||
        /\bopen\s*\([^)]*["'][wax+]/.test(cmd) ||
        />\s*[^\s|&;]*tool-results/i.test(cmd);
      if (kind === "read" || !looksWrite) {
        return { comparable: false, reason: "fsProtectedFp" };
      }
    }
  }
  return { comparable: true, reason: null };
}

/** True cuando un bloqueo cuenta en la métrica comparable entre ventanas (C4). */
export function isComparableBlock(e) {
  return classifyComparableBlock(e).comparable;
}

function maskText(s, repoRoot) {
  let x = String(s || "").replace(/\\/g, "/");
  if (repoRoot) x = x.replace(new RegExp(escapeRe(repoRoot.replace(/\\/g, "/")), "gi"), "<repo>");
  x = x.replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, "~").replace(/\/(?:home|Users)\/[^/\s"']+/g, "~");
  x = x.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<uuid>");
  x = x.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>");
  x = x.replace(/\b[0-9a-f]{24,}\b/gi, "<hex>").replace(/\b[A-Za-z0-9_-]{36,}\b/g, "<largo>");
  return x;
}

function short(s, max = 90) {
  let x = String(s ?? "–");
  if (x.length > max) x = `${x.slice(0, max - 1)}…`;
  return x.replace(/`/g, "'").replace(/\n/g, " ");
}

function cell(s, max = 90) {
  return short(s, max).replace(/\|/g, "\\|");
}

function isAbsolutePathStr(s) {
  return /^[A-Za-z]:\//.test(s) || s.startsWith("/");
}

/**
 * Normaliza una ruta de evento:
 * - Si ya viene completa/relativizada (formato v2: ruta relativa al repo, `<repo>/...`,
 *   `<workdir>/...` o `~/...`), la toma directamente sin heurísticas de recorte.
 * - Solo aplica el escaneo heurístico por segmentos para rutas absolutas legacy (L-001).
 */
function makePathNormalizer(root, topSet) {
  const cache = new Map();
  return (p) => {
    if (!p) return { rel: "(sin ruta)", inRepo: false, exists: false, complete: false };
    if (cache.has(p)) return cache.get(p);
    const s = String(p)
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/\\/g, "/")
      .replace(/^file:\/\/\/?/i, "");

    let out;
    if (s === "<repo>") {
      out = { rel: "<repo>", inRepo: true, exists: true, complete: true };
    } else if (s.startsWith("<repo>/")) {
      const rel = s.slice("<repo>/".length);
      out = { rel, inRepo: true, exists: existsSync(path.join(root, rel)), complete: true };
    } else if (s.startsWith("<workdir>/") || s === "<workdir>" || s.startsWith("~/") || s === "~") {
      out = { rel: s, inRepo: false, exists: false, complete: true };
    } else if (!isAbsolutePathStr(s)) {
      const cleanRel = s.replace(/^\.\//, "");
      const firstSeg = cleanRel.split("/")[0];
      const exists = existsSync(path.join(root, cleanRel));
      const inRepo = exists || topSet.has(firstSeg) || (!cleanRel.startsWith("..") && !cleanRel.startsWith("(fuera"));
      out = { rel: cleanRel, inRepo, exists, complete: true };
    } else {
      // Ruta absoluta legacy (L-001): busca un prefijo del árbol del repo.
      const segs = s.split("/").filter(Boolean);
      let found = null;
      let fallback = null;
      for (let i = 0; i < segs.length; i++) {
        if (!topSet.has(segs[i])) continue;
        const cand = segs.slice(i).join("/");
        if (!fallback) fallback = cand;
        if (existsSync(path.join(root, cand))) {
          found = cand;
          break;
        }
      }
      if (found) out = { rel: found, inRepo: true, exists: true, complete: false };
      else if (fallback) out = { rel: fallback, inRepo: true, exists: false, complete: false };
      else {
        const m = maskText(s, root).split("/").filter(Boolean);
        out = { rel: `(fuera del repo) …/${m.slice(-4).join("/")}`, inRepo: false, exists: false, complete: false };
      }
    }
    cache.set(p, out);
    return out;
  };
}

function makeLineCounter(root) {
  const cache = new Map();
  return (rel) => {
    if (cache.has(rel)) return cache.get(rel);
    let n = null;
    try {
      const abs = path.join(root, rel);
      const st = statSync(abs);
      if (st.isFile() && st.size < 8_000_000) {
        const t = readFileSync(abs, "utf8");
        n = t.length === 0 ? 0 : t.split("\n").length - (t.endsWith("\n") ? 1 : 0);
      }
    } catch {
      n = null;
    }
    cache.set(rel, n);
    return n;
  };
}

function isV2Event(e) {
  if (!e || typeof e !== "object") return false;
  const cmd = String(e.cmd || "");
  return (
    e.cwd !== undefined ||
    e.id !== undefined ||
    e.bounded !== undefined ||
    e.start !== undefined ||
    e.limit !== undefined ||
    e.ok !== undefined ||
    e.kind === "search" ||
    cmd.length > LEGACY_CMD_MAX ||
    cmd.startsWith("<repo>") ||
    cmd.startsWith("<workdir>") ||
    cmd.startsWith("~/")
  );
}

// ───────────────────────────── análisis profundo ─────────────────────────────

/**
 * Ejecuta el análisis profundo en memoria sobre una lista de eventos crudos,
 * reutilizando `filterEvents`, `summarize` y `pairPrePostEvents` de `harness-telemetry.mjs`.
 *
 * @param {object[]} rawEvents
 * @param {{
 *   since?: string | null,
 *   until?: string | null,
 *   idleMin?: number,
 *   top?: number,
 *   examples?: boolean,
 *   repoRoot?: string,
 *   file?: string,
 *   invalidLines?: number,
 *   ledgerPath?: string | null,
 * }} [options]
 */
/**
 * One hit per observed rule per event: `decision: "observe"` events (rule + `observed`) and events
 * where another rule acted but `observed` lists rules seen in `observe` mode.
 */
export function observeHits(events) {
  const hits = [];
  const list = Array.isArray(events) ? events : [];
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    const ids = new Set(Array.isArray(e?.observed) ? e.observed.filter(Boolean) : []);
    if (e?.decision === "observe" && e.rule) ids.add(e.rule);
    for (const rule of ids) {
      hits.push({
        // Clave de la llamada para el dedupe del impacto (no se exporta en la muestra QA).
        key: `${e?.session || "unknown"}\u0000${e?.id != null && e.id !== "" ? e.id : `#${i}`}`,
        ts: e.ts || null,
        session: e.session || "unknown",
        runtime: e.runtime || "unknown",
        phase: e.phase || "",
        kind: e.kind || "",
        decision: e.decision || "",
        rule,
        cmd: String(e.cmd || ""),
      });
    }
  }
  return hits;
}

/** Deterministic QA sample of `min(n, hits.length)` hits, evenly spaced over the window. */
export function observeSample(hits, n = 100) {
  const list = Array.isArray(hits) ? hits : [];
  if (list.length <= n) return list.slice();
  const out = [];
  for (let i = 0; i < n; i++) out.push(list[Math.floor((i * list.length) / n)]);
  return out;
}

/**
 * v2.2: sellos del gate (`.harness/complete.json`) de cada worktree del clon (`git worktree list`), la única copia
 * local de `layers_ms`. Lee como máximo `max` archivos; los que no son JSON se ignoran.
 */
export function collectWorktreeSeals(repoRoot, max = 500) {
  const out = [];
  const list = git(["worktree", "list", "--porcelain"], repoRoot) || "";
  for (const line of list.split("\n")) {
    if (!line.startsWith("worktree ") || out.length >= max) continue;
    const file = path.join(line.slice("worktree ".length).trim(), ".harness", "complete.json");
    try {
      const seal = JSON.parse(readFileSync(file, "utf8"));
      if (seal && typeof seal === "object") out.push(seal);
    } catch {
      // Sin sello o ilegible.
    }
  }
  return out;
}

/** v2.2: p50/p90/total por capa de `layers_ms` de los sellos cuyo `passed_at` cae en la ventana. */
export function summarizeSealLayers(seals, { since = null, until = null } = {}) {
  const lo = since != null ? Date.parse(since) : null;
  const hi = until != null ? Date.parse(until) : null;
  const inWin = (Array.isArray(seals) ? seals : []).filter((s) => {
    if (!s?.layers_ms || typeof s.layers_ms !== "object") return false;
    const t = Date.parse(s.passed_at);
    if (lo !== null && !(t >= lo)) return false;
    if (hi !== null && !(t < hi)) return false;
    return true;
  });
  const byLayer = new Map();
  for (const s of inWin) {
    for (const [k, v] of Object.entries(s.layers_ms)) if (typeof v === "number" && v >= 0) addTo(byLayer, k, v);
  }
  const layers = Object.fromEntries([...byLayer].map(([k, v]) => [k, stats(v)]));
  return { seals: inWin.length, total: stats(inWin.map((s) => s.duration_ms).filter((v) => typeof v === "number")), layers };
}

export function analyzeDeep(rawEvents, options = {}) {
  const raw = Array.isArray(rawEvents) ? rawEvents : [];
  const since = options.since ?? null;
  const until = options.until ?? null;
  const idleMin = options.idleMin ?? 15;
  const minSchema = options.minSchema != null ? Number(options.minSchema) : null;
  const gateMinSec = options.gateMinSec ?? DEFAULT_GATE_MIN_SEC;
  const excludeKinds = Array.isArray(options.excludeKinds)
    ? [...new Set(options.excludeKinds.map((x) => String(x || "").trim()).filter(Boolean))]
    : [];
  const excludeRules = Array.isArray(options.excludeRules)
    ? [...new Set(options.excludeRules.map((x) => String(x || "").trim()).filter(Boolean))]
    : [];
  const excludeRulesSet = new Set(excludeRules);
  const topN = options.top ?? 20;
  const examples = options.examples !== false;
  const cwd = path.resolve(options.repoRoot || process.cwd());
  const gitRoot = git(["rev-parse", "--show-toplevel"], cwd);
  const root = gitRoot || cwd;
  const displayFile = options.file || "(en memoria)";
  const invalid = options.invalidLines ?? 0;
  const capMs = idleMin * 60000;

  const topSet = new Set(
    (git(["ls-tree", "--name-only", "HEAD"], root) || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const relOf = makePathNormalizer(root, topSet);
  const linesOf = makeLineCounter(root);
  const ex = (s) => (examples ? short(maskText(s, root), 100) : "(oculto)");

  // ── filtro reutilizado de harness-telemetry.mjs
  const nonSynthetic = raw.filter((e) => !isExcludedEvent(e) && !isNonActionEvent(e));
  // Los eventos v5 que no son acciones (turn/prompt/compact, kind "other") no son «excluidos»: los cuenta la sección 24.
  const v5NonActions = raw.filter((e) => !isExcludedEvent(e) && isNonActionEvent(e) && !NON_ACTION_PHASES.has(e.phase)).length;
  const excluded = raw.length - nonSynthetic.length - v5NonActions;
  const inWindow = filterEvents(raw, { since, until });
  const outOfWindow = nonSynthetic.length - inWindow.length;
  const afterKind = excludeKinds.length > 0 ? filterEvents(raw, { since, until, excludeKinds }) : inWindow;
  const excludedByKind = inWindow.length - afterKind.length;
  const sessionsBeforeSchema = new Set(afterKind.map((e) => e.session || "unknown")).size;
  const filtered =
    minSchema != null && Number.isFinite(minSchema) && minSchema > 0
      ? filterEvents(raw, { since, until, excludeKinds, minSchema })
      : afterKind;
  const sessionsAfterSchema = new Set(filtered.map((e) => e.session || "unknown")).size;
  const excludedEventsBySchema = afterKind.length - filtered.length;
  const excludedSessionsBySchema = sessionsBeforeSchema - sessionsAfterSchema;

  // ── cruce obligatorio con summarize()
  const official = summarize(raw, { since, until, idleMin, excludeKinds, excludeRules, minSchema });

  // ── emparejamiento pre/post reutilizado
  const pairs = pairPrePostEvents(filtered);
  const pairByPreIdx = new Map();
  for (const p of pairs) {
    pairByPreIdx.set(p.preIndex, p);
  }

  // ── detección v1 (120 car.) vs v2 (300 car.) vs v3 (1000 car. + v: 3 + cmdLen)
  const datasetHasV3 = filtered.some((e) => typeof e?.v === "number" && e.v >= 3);
  const datasetHasV2 = datasetHasV3 || filtered.some(isV2Event);
  const effectiveCmdMax = datasetHasV3 ? CMD_MAX : datasetHasV2 ? V2_CMD_MAX : LEGACY_CMD_MAX;

  const events = filtered.map((e, idx) => {
    const ev = { ...e, _i: idx, _t: Date.parse(e.ts) };
    ev._kind = ev.kind || "other";
    ev._post = ev.phase === "post";
    ev._block = ev.decision === "block";
    ev._cmd = String(ev.cmd || "");
    ev._v2 = (typeof ev.v === "number" && ev.v >= 2) || isV2Event(ev);
    ev._schema = typeof ev.v === "number" ? ev.v : ev._v2 ? 2 : 1;
    const limit = ev._schema >= 3 ? CMD_MAX : ev._schema === 2 ? V2_CMD_MAX : LEGACY_CMD_MAX;
    ev._cmdMax = limit;
    ev._trunc = typeof ev.cmdLen === "number" ? ev.cmdLen > ev._cmd.length : ev._cmd.length >= limit;

    const paired = pairByPreIdx.get(idx);
    ev._durMs = paired ? paired.durationMs : null;
    ev._ok = paired ? paired.ok : typeof ev.ok === "boolean" ? ev.ok : null;

    if (ev._kind === "shell") {
      const p = mainOf(ev._cmd);
      ev._sig = ev._trunc && (TRIVIAL.has(p.main) || p.main === "(vacío)") ? `${CUT_SIG_PREFIX}${limit} car.)` : p.main;
      ev._segs = p.sigs;
      ev._chain = p.count;
      ev._cd = p.cdPrefix;
      ev._startsWithCd =
        (p.sigs.length > 0 && CD.has(p.sigs[0])) || /^\s*(?:cd|chdir|pushd|push-location|set-location|sl)\b/i.test(ev._cmd);
      ev._limited = p.limited;
      ev._hasPipe = splitTopLevel(ev._cmd).some((s) => s.piped);
      ev._views = p.views.map((v) => relOf(v));
      ev._fam = family(ev._sig);
      ev._usesWorkdirAbs = /<(?:workdir|repo)>/i.test(ev._cmd);
      const poll = evaluateShellPolling(ev._cmd);
      ev._activeWait = poll?.ruleId === "shell.polling";
      ev._shortWait = poll?.ruleId === "shell.wait";
    } else if (["read", "write", "read_many"].includes(ev._kind)) {
      const r = relOf(ev._cmd);
      // Quita la heurística de ruta recortada cuando el evento ya viene completo (< limit).
      ev._path = ev._trunc ? `(ruta cortada) ${r.rel}` : r.rel;
      ev._inRepo = r.inRepo;
      ev._exists = r.exists;
      ev._completePath = r.complete && !ev._trunc;
      ev._sig = ev._kind;
      ev._fam = ev._kind;
    } else if (ev._kind === "search") {
      ev._sig = "search";
      ev._fam = "búsqueda nativa";
      ev._path = ev._cmd;
    } else {
      ev._sig = ev._kind;
      ev._fam = ev._kind;
    }
    return ev;
  });

  const tokOf = (e) => `${e._block ? "✗" : ""}${e._kind === "shell" ? e._sig : e._kind}`;

  // ── sesiones ordenadas y huecos entre llamadas
  const sessions = new Map();
  for (const e of events) {
    const k = e.session || "unknown";
    let s = sessions.get(k);
    if (!s) {
      s = { id: k, all: [], rts: new Map() };
      sessions.set(k, s);
    }
    s.all.push(e);
    inc(s.rts, e.runtime || "unknown");
  }
  for (const s of sessions.values()) {
    s.all.sort((a, b) => (Number.isFinite(a._t) ? a._t : 0) - (Number.isFinite(b._t) ? b._t : 0) || a._i - b._i);
    s.actions = s.all.filter((e) => !e._post);
    s.runtime = top(s.rts, 1)[0][0];
    s.actions.forEach((a, i) => {
      const b = s.actions[i + 1];
      a._gap = b && Number.isFinite(a._t) && Number.isFinite(b._t) ? b._t - a._t : null;
      a._idle = a._gap != null && a._gap > capMs;
      a._pos = i;
      a._sess = s;
    });
    s.firstWrite = s.actions.findIndex((e) => e._kind === "write" && !e._block);
    s.firstRepoWrite = s.actions.findIndex((e) => e._kind === "write" && !e._block && e._inRepo === true);
    s.start = s.actions[0]?._t;
    s.end = s.actions.at(-1)?._t;
    s.active = s.actions.reduce((acc, e) => acc + (e._gap != null && !e._idle ? e._gap : 0), 0);
  }
  const S = [...sessions.values()];
  const actions = S.flatMap((s) => s.actions);
  const postCount = events.length - actions.length;
  const totalActiveMs = S.reduce((acc, s) => acc + s.active, 0);
  const shell = actions.filter((e) => e._kind === "shell");
  const rtCount = new Map();
  for (const e of events) inc(rtCount, e.runtime || "unknown");
  const RTS = top(rtCount, 3).map(([k]) => k);
  const usable = (e) => e._gap != null && !e._idle && !e._block;

  const deepTtfeValues = S.filter((s) => s.firstWrite >= 0)
    .map((s) => s.actions[s.firstWrite]._t - s.start)
    .filter(Number.isFinite);
  const deepTtfeStats = stats(deepTtfeValues);
  const ttfeMatches =
    official.timeToFirstEdit.count === deepTtfeStats.n &&
    (deepTtfeStats.n === 0 || Math.round(official.timeToFirstEdit.medianMs) === Math.round(deepTtfeStats.p50));

  // ── cruce obligatorio con summarize()
  const crossCheck = {
    totalEvents: official.totalEvents,
    totalActions: official.totalActions,
    postEvents: official.postEvents,
    totalSessions: official.totalSessions,
    activeTimeMs: official.activeTimeMs.totalMs,
    timeToFirstEdit: official.timeToFirstEdit,
    callsBeforeFirstEdit: official.callsBeforeFirstEdit,
    matches:
      official.totalEvents === events.length &&
      official.totalActions === actions.length &&
      official.postEvents === postCount &&
      official.totalSessions === sessions.size &&
      Math.round(official.activeTimeMs.totalMs) === Math.round(totalActiveMs) &&
      ttfeMatches,
  };

  // ── cruce opcional con LEDGER L-001
  let ledger = null;
  try {
    const lp = options.ledgerPath !== undefined ? options.ledgerPath : path.join(root, "docs", "harness-library", "LEDGER.json");
    if (lp && existsSync(lp)) {
      const L = JSON.parse(readFileSync(lp, "utf8"));
      const l1 = (L.entries || []).find((x) => x.id === "L-001");
      if (l1?.metrics?.before?.totalEvents != null) {
        ledger = {
          window: l1.window?.before,
          totalEvents: l1.metrics.before.totalEvents,
          totalSessions: l1.metrics.before.totalSessions,
        };
      }
    }
  } catch {
    ledger = null;
  }

  // ── construcción del reporte
  const md = [];
  const J = {
    version: VERSION,
    generatedAt: new Date().toISOString(),
    window: { since, until },
    filters: { excludeKinds, excludeRules, minSchema, gateMinSec },
    idleMin,
    gapCapMin: idleMin,
    cmdMax: effectiveCmdMax,
    hasV2Fields: datasetHasV2,
    hasV3Fields: datasetHasV3,
    telemetrySchema: TELEMETRY_SCHEMA,
  };
  const H = (t) => md.push("", `## ${t}`, "");
  const P = (...t) => md.push(...t);
  const T = (headers, rows) => {
    if (!rows.length) {
      md.push("_(sin datos)_");
      return;
    }
    md.push(
      `| ${headers.join(" | ")} |`,
      `|${headers.map(() => "---").join("|")}|`,
      ...rows.map((r) => `| ${r.map((c) => cell(c ?? "–", 110)).join(" | ")} |`),
    );
  };
  const section = (name, fn) => {
    try {
      fn();
    } catch (err) {
      md.push("", `> Error en la sección «${name}»: ${err?.message}`);
      (J.errors ||= []).push({ section: name, error: String(err?.stack || err) });
    }
  };

  P(
    `# Telemetría del guard — análisis profundo (v${VERSION})`,
    "",
    `Ventana: \`${since || "(inicio)"}\` → \`${until || "(fin)"}\` · generado ${J.generatedAt} · inactividad desde ${idleMin} min · ranking de ${topN}.`,
    "",
    "**Cómo leer los tiempos:** cuando existen pares pre/post, la **duración medida** es `post.ts − pre.ts`. Además se informa el **hueco activo** hasta la siguiente acción de la misma sesión (ejecución + razonamiento, excluyendo huecos mayores al umbral de inactividad).",
  );

  // 0. Cobertura
  section("cobertura", () => {
    H("0. Cobertura y validación");
    const allowedActions = actions.filter((e) => !e._block).length;
    const pairedCount = official.durations.pairedCount;
    const outcomes = official.durations.outcomes;
    P(
      `- Archivo: \`${cell(maskText(displayFile, root), 120)}\` · líneas JSON válidas: ${raw.length} · inválidas: ${invalid}`,
      `- Excluidos (canario/sintético): ${excluded} · fuera de ventana: ${outOfWindow}${excludeKinds.length ? ` · excluidos: ${excludeKinds.join(", ")} (${excludedByKind} eventos)` : ""}${excludeRules.length ? ` · reglas excluidas: ${excludeRules.join(", ")}` : ""}${minSchema != null ? ` · min-schema v >= ${minSchema}: ${excludedSessionsBySchema} sesiones excluidas (${excludedEventsBySchema} eventos)` : ""}`,
      `- **Eventos en ventana: ${events.length}** (acciones: ${actions.length}, post/inyecciones: ${postCount}) · **sesiones: ${sessions.size}** · **bloqueos/sesión: ${official.blocksPerSession}**`,
      `- **Tiempo activo total (umbral ${idleMin} min): ${hrs(totalActiveMs)} h**`,
      `- Cruce obligatorio con \`summarize\`: ${crossCheck.matches ? "**coincide**" : "**NO coincide**"} (eventos ${crossCheck.totalEvents}, acciones ${crossCheck.totalActions}, post ${crossCheck.postEvents}, sesiones ${crossCheck.totalSessions})`,
    );
    if (ledger) {
      P(
        `- Cruce con LEDGER L-001 (${ledger.window?.start} → ${ledger.window?.end}): eventos ${ledger.totalEvents}, sesiones ${ledger.totalSessions} → ${ledger.totalEvents === events.length && ledger.totalSessions === sessions.size ? "**coincide**" : "difiere (normal si la ventana no es la misma)"}`,
      );
    }
    const trunc = shell.filter((e) => e._trunc).length;
    P(`- Comandos de shell que llegan truncados a ${effectiveCmdMax} caracteres: ${trunc} de ${shell.length} (${pc(trunc, shell.length)}).`);

    // C5: % de acciones permitidas con duración medida por runtime y en total
    const durCovByRt = {};
    const rtNames = [...new Set(actions.map((e) => e.runtime || "unknown"))];
    const durCovRows = [];
    for (const rt of [...rtNames, "(todas)"]) {
      const subset = rt === "(todas)" ? actions : actions.filter((e) => (e.runtime || "unknown") === rt);
      const allowedSub = subset.filter((e) => !e._block);
      const pairedSub = allowedSub.filter((e) => e._durMs != null);
      const pctNum = allowedSub.length > 0 ? Math.round((pairedSub.length / allowedSub.length) * 1000) / 10 : 0;
      durCovByRt[rt] = {
        allowedActions: allowedSub.length,
        pairedDurations: pairedSub.length,
        pct: pctNum,
      };
      durCovRows.push([rt, allowedSub.length, pairedSub.length, `${pctNum.toFixed(1)}%`]);
    }
    if (pairedCount > 0 || outcomes.evaluated > 0 || datasetHasV2) {
      P(
        `- Pares pre/post con duración medida: **${pairedCount}** de ${allowedActions} acciones permitidas (${pc(pairedCount, allowedActions)}) · por \`id\`: ${official.durations.pairedById}, por fallback: ${official.durations.pairedByFallback}.`,
        `- Resultados \`ok\` registrados en post: ${outcomes.evaluated} · fallos (\`ok === false\`): ${outcomes.failed} (${outcomes.failureRate != null ? `${r1(outcomes.failureRate * 100)}%` : "–"}).`,
        "",
        "Cobertura de duración medida por runtime:",
        "",
      );
      T(["runtime", "acciones permitidas", "con duración medida", "% cobertura"], durCovRows);
    }

    const cwdMap = new Map();
    for (const e of actions) {
      if (e.cwd) inc(cwdMap, e.cwd);
    }
    if (cwdMap.size > 0) {
      P("", "Distribución de `cwd` en acciones:", "");
      T(["cwd", "acciones", "%"], top(cwdMap, 10).map(([k, v]) => [k, v, pc(v, actions.length)]));
    }

    P("", "Tools registradas por runtime:", "");
    const m = new Map();
    for (const e of events) inc(m, `${e.runtime || "unknown"}\u0000${e.tool || "?"}\u0000${e._kind}${e._post ? " (post)" : ""}`);
    T(["runtime", "tool", "kind", "eventos"], top(m, 40).map(([k, v]) => [...k.split("\u0000"), v]));

    // v2.2: métricas por runtime y por modelo (modelo de la sesión = primer `model` conocido; "(sin modelo)" si no hay).
    const sessModel = new Map();
    for (const e of raw) if (e?.model && !sessModel.has(e.session)) sessModel.set(e.session, String(e.model));
    const byRtModel = new Map();
    for (const e of actions) {
      const k = `${e.runtime || "unknown"}\u0000${sessModel.get(e.session) || "(sin modelo)"}`;
      let r = byRtModel.get(k);
      if (!r) byRtModel.set(k, (r = { sessions: new Set(), actions: 0, blocks: 0 }));
      r.sessions.add(e.session);
      r.actions++;
      if (e._block) r.blocks++;
    }
    const rtModelRows = [...byRtModel.entries()].sort((x, y) => y[1].actions - x[1].actions);
    P("", "Por runtime y modelo:", "");
    T(
      ["runtime", "modelo", "sesiones", "acciones", "acciones/sesión", "bloqueos", "bloqueos/sesión"],
      rtModelRows.map(([k, r]) => [
        ...k.split("\u0000"),
        r.sessions.size,
        r.actions,
        r1(r.actions / r.sessions.size),
        r.blocks,
        r1(r.blocks / r.sessions.size),
      ]),
    );

    // GOZS-1130: entregas de SessionStart (directas o diferidas a la primera tool call en el repo).
    const ss = sessionStartEvents(raw, { since, until });
    P(
      "",
      `SessionStart: **${ss.injected}** entregas (${ss.direct} directas · ${ss.deferred} diferidas) · ${ss.empty} sin contexto · ${ss.total} eventos \`session-start\`.`,
    );

    const hasNativeSearch = actions.some((e) => e._kind === "search");
    P(
      "",
      hasNativeSearch
        ? "> Cobertura: incluye shell, lectura, escritura y búsquedas nativas (`kind: \"search\"`). Subagentes y MCP no se registran."
        : "> Punto ciego: los hooks de esta ventana solo cubren shell, lectura y escritura. Búsquedas nativas (Grep/Glob, grep_search, find_by_name, list_dir), subagentes y MCP no se registran.",
    );

    J.coverage = {
      file: maskText(displayFile, root),
      validLines: raw.length,
      invalid,
      excluded,
      outOfWindow,
      excludedByKind,
      excludedSessionsBySchema,
      excludedEventsBySchema,
      minSchema,
      excludeKinds,
      excludeRules,
      events: events.length,
      actions: actions.length,
      allowedActions,
      post: postCount,
      sessions: sessions.size,
      blocksPerSession: official.blocksPerSession,
      activeTimeMs: totalActiveMs,
      crossCheck,
      ledger,
      cmdMax: effectiveCmdMax,
      truncatedShell: trunc,
      shell: shell.length,
      pairedDurations: pairedCount,
      durationCoverageByRuntime: durCovByRt,
      outcomes,
      byCwd: Object.fromEntries(top(cwdMap, 20)),
      sessionStart: ss,
      byRuntimeModel: rtModelRows.map(([k, r]) => {
        const [runtime, model] = k.split("\u0000");
        return { runtime, model, sessions: r.sessions.size, actions: r.actions, blocks: r.blocks };
      }),
    };
  });

  // 1. Sesiones
  section("sesiones", () => {
    H("1. Forma de las sesiones");
    const groups = new Map();
    for (const s of S) addTo(groups, s.runtime, s);
    const rows = [];
    const repoEditRows = [];
    const jrows = {};
    for (const [rt, list] of [...[...groups].sort((a, b) => b[1].length - a[1].length), ["(todas)", S]]) {
      const ev = stats(list.map((s) => s.actions.length));
      const dur = stats(list.map((s) => (Number.isFinite(s.end) && Number.isFinite(s.start) ? s.end - s.start : NaN)));
      const act = stats(list.map((s) => s.active));
      const w = list.filter((s) => s.firstWrite >= 0);
      const ttfe = stats(w.map((s) => s.actions[s.firstWrite]._t - s.start));
      const before = stats(w.map((s) => s.firstWrite));
      const rw = list.filter((s) => s.firstRepoWrite >= 0);
      const ttfeRepo = stats(rw.map((s) => s.actions[s.firstRepoWrite]._t - s.start));
      const beforeRepo = stats(rw.map((s) => s.firstRepoWrite));
      const writes = stats(list.map((s) => s.actions.filter((e) => e._kind === "write").length));
      rows.push([
        rt,
        list.length,
        r1(ev.p50),
        r1(ev.p90),
        ev.max,
        mins(dur.p50),
        mins(dur.p90),
        mins(act.p50),
        mins(act.p90),
        hrs(act.sum),
        pc(w.length, list.length),
        r1(writes.p50),
        mins(ttfe.p50),
        mins(ttfe.p90),
        r1(before.p50),
        r1(before.p90),
      ]);
      repoEditRows.push([
        rt,
        rw.length,
        pc(rw.length, list.length),
        mins(ttfeRepo.p50),
        mins(ttfeRepo.p90),
        r1(beforeRepo.p50),
        r1(beforeRepo.p90),
      ]);
      jrows[rt] = {
        sessions: list.length,
        calls: ev,
        durationMs: dur,
        activeMs: act,
        withEdit: w.length,
        withRepoEdit: rw.length,
        writes,
        ttfeMs: ttfe,
        callsBeforeFirstEdit: before,
        ttfeRepoMs: ttfeRepo,
        callsBeforeFirstRepoEdit: beforeRepo,
      };
    }
    T(
      [
        "runtime",
        "sesiones",
        "llamadas p50",
        "llamadas p90",
        "máx",
        "duración p50 (min)",
        "duración p90",
        "activo p50 (min)",
        "activo p90",
        "activo total (h)",
        "con edición",
        "ediciones p50",
        "TTFE p50 (min)",
        "TTFE p90",
        "llamadas antes de 1ª edición p50",
        "p90",
      ],
      rows,
    );
    const buckets = [
      [1, 10],
      [11, 30],
      [31, 100],
      [101, 300],
      [301, Infinity],
    ];
    P("", "Sesiones por cantidad de llamadas:", "");
    T(
      ["llamadas", "sesiones", "% sesiones", "% de todas las llamadas"],
      buckets.map(([a, b]) => {
        const l = S.filter((s) => s.actions.length >= a && s.actions.length <= b);
        return [
          b === Infinity ? `${a}+` : `${a}–${b}`,
          l.length,
          pc(l.length, S.length),
          pc(
            l.reduce((x, s) => x + s.actions.length, 0),
            actions.length,
          ),
        ];
      }),
    );
    P("", "Primera edición en el repo (caveat 5, excluye `<workdir>/` y rutas fuera del repo):", "");
    T(
      [
        "runtime",
        "sesiones con edición en repo",
        "% sesiones",
        "TTFE repo p50 (min)",
        "TTFE repo p90",
        "llamadas antes de 1ª edición en repo p50",
        "p90",
      ],
      repoEditRows,
    );
    P("", "_TTFE y llamadas antes de la 1ª edición se miden hasta la primera escritura permitida (definición unificada con `summarize`); la tabla de «primera edición en el repo» restringe esa escritura a rutas dentro del repositorio (`_inRepo`)._");
    J.sessions = jrows;
  });

  // 2. Shell
  section("shell", () => {
    H(`2. Shell: qué son los ${shell.length} comandos`);
    const fam = new Map();
    const famT = new Map();
    const famS = new Map();
    for (const e of shell) {
      inc(fam, e._fam);
      addSet(famS, e._fam, e.session);
      if (usable(e)) inc(famT, e._fam, e._gap);
    }
    const totalT = [...famT.values()].reduce((a, b) => a + b, 0);
    T(
      ["familia", "comandos", "% shell", "sesiones", "tiempo (h)", "% tiempo shell"],
      top(fam, 30).map(([k, v]) => [k, v, pc(v, shell.length), famS.get(k).size, hrs(famT.get(k) || 0), pc(famT.get(k) || 0, totalT)]),
    );

    const sig = new Map();
    const sigS = new Map();
    const sigRt = new Map();
    const sigG = new Map();
    const sigD = new Map();
    const sigB = new Map();
    const sigFail = new Map();
    for (const e of shell) {
      inc(sig, e._sig);
      addSet(sigS, e._sig, e.session);
      inc(sigRt, `${e._sig}\u0000${e.runtime}`);
      if (usable(e)) addTo(sigG, e._sig, e._gap);
      if (e._durMs != null) addTo(sigD, e._sig, e._durMs);
      if (e._block) inc(sigB, e._sig);
      if (e._ok === false) inc(sigFail, e._sig);
    }
    const hasDur = sigD.size > 0;
    P("", `Top ${topN} firmas (comando principal de cada llamada):`, "");
    const sigRows = top(sig, JSON_TOP).map(([k, v]) => {
      const g = stats(sigG.get(k) || []);
      const d = stats(sigD.get(k) || []);
      return {
        sig: k,
        count: v,
        sessions: sigS.get(k).size,
        byRuntime: Object.fromEntries(RTS.map((rt) => [rt, sigRt.get(`${k}\u0000${rt}`) || 0])),
        gapP50: g.p50,
        gapP90: g.p90,
        totalMs: g.sum,
        durP50: d.p50,
        durP90: d.p90,
        durTotalMs: d.sum,
        durCount: d.n,
        failed: sigFail.get(k) || 0,
        blocked: sigB.get(k) || 0,
      };
    });
    T(
      hasDur
        ? ["firma", "llamadas", "% shell", "sesiones", ...RTS, "dur p50 (s)", "dur p90 (s)", "fallos", "hueco p50 (s)", "total (min)", "bloqueadas"]
        : ["firma", "llamadas", "% shell", "sesiones", ...RTS, "hueco p50 (s)", "p90 (s)", "total (min)", "bloqueadas"],
      sigRows.slice(0, topN).map((r) =>
        hasDur
          ? [r.sig, r.count, pc(r.count, shell.length), r.sessions, ...RTS.map((rt) => r.byRuntime[rt]), sec(r.durP50), sec(r.durP90), r.failed, sec(r.gapP50), mins(r.totalMs), r.blocked]
          : [r.sig, r.count, pc(r.count, shell.length), r.sessions, ...RTS.map((rt) => r.byRuntime[rt]), sec(r.gapP50), sec(r.gapP90), mins(r.totalMs), r.blocked],
      ),
    );

    P("", `Top ${topN} firmas por tiempo total (candidatos a acelerar o cachear):`, "");
    T(
      ["firma", "llamadas", "hueco p50 (s)", "p90 (s)", "total (min)"],
      [...sigRows]
        .sort((a, b) => b.totalMs - a.totalMs)
        .slice(0, topN)
        .map((r) => [r.sig, r.count, sec(r.gapP50), sec(r.gapP90), mins(r.totalMs)]),
    );

    const seg = new Map();
    for (const e of shell) for (const s of e._segs) inc(seg, s);
    P("", "Tramos dentro de comandos encadenados (cuenta cada parte de `a && b | c`):", "");
    T(["firma de tramo", "apariciones"], top(seg, topN));

    const chained = shell.filter((e) => e._chain > 1);
    const cd = shell.filter((e) => e._cd).length;
    const lim = shell.filter((e) => e._limited).length;
    const workdirAbs = shell.filter((e) => e._usesWorkdirAbs).length;

    // B5: cwd perdido aproximado (cd / Set-Location al inicio con ok === false), por runtime
    const cwdLostByRt = new Map();
    let cwdLostTotal = 0;
    for (const e of shell) {
      if (e._startsWithCd && e._ok === false) {
        cwdLostTotal++;
        inc(cwdLostByRt, e.runtime || "unknown");
      }
    }

    // L-003: cwd perdido exacto desde eventos post (`cwdLost: true`, independiente de deduplicación)
    // y trazabilidad histórica de inyecciones `remediate.cwd-lost`.
    const postEvents = events.filter((e) => e._post);
    const cwdLostExactByRt = new Map();
    const cwdLostExactSessions = new Set();
    let cwdLostExactTotal = 0;
    const remCwdByRt = new Map();
    const remCwdSessions = new Set();
    let remCwdTotal = 0;
    for (const e of postEvents) {
      const rt = e.runtime || "unknown";
      if (e.cwdLost === true) {
        cwdLostExactTotal++;
        inc(cwdLostExactByRt, rt);
        cwdLostExactSessions.add(e.session || "unknown");
      }
      if (e.rule === "remediate.cwd-lost" && e.inject === true) {
        remCwdTotal++;
        inc(remCwdByRt, rt);
        remCwdSessions.add(e.session || "unknown");
      }
    }

    // B6: intentos de espera activa (> 5 s sin check local, bloqueados o no), por runtime
    const activeWaitEvents = shell.filter((e) => e._activeWait);
    const activeWaitSessions = new Set(activeWaitEvents.map((e) => e.session));
    const activeWaitBlocked = activeWaitEvents.filter((e) => e._block).length;
    const activeWaitExecuted = activeWaitEvents.length - activeWaitBlocked;
    const activeWaitByRtMap = new Map();
    for (const e of activeWaitEvents) {
      const rt = e.runtime || "unknown";
      let rec = activeWaitByRtMap.get(rt);
      if (!rec) {
        rec = { total: 0, blocked: 0, executed: 0, sessions: new Set() };
        activeWaitByRtMap.set(rt, rec);
      }
      rec.total++;
      if (e._block) rec.blocked++;
      else rec.executed++;
      rec.sessions.add(e.session);
    }
    const activeWaitByRt = Object.fromEntries(
      [...activeWaitByRtMap.entries()].map(([rt, rec]) => [
        rt,
        { total: rec.total, blocked: rec.blocked, executed: rec.executed, sessions: rec.sessions.size },
      ]),
    );

    P(
      "",
      `- Encadenados: ${chained.length} (${pc(chained.length, shell.length)}) · tramos promedio en encadenados: ${r1(chained.reduce((a, e) => a + e._chain, 0) / (chained.length || 1))}`,
      `- Empiezan con cd/Set-Location: ${cd} (${pc(cd, shell.length)}). Es la señal de que el agente no confía en su directorio de trabajo.`,
      `- Con limitador de salida (\`| head\`, \`Select-Object\`, \`wc\`, \`grep\`…): ${lim} (${pc(lim, shell.length)}).`,
    );
    if (datasetHasV2 || workdirAbs > 0) {
      P(`- Con referencia a ruta absoluta del workdir/repo (\`<workdir>\` o \`<repo>\`): ${workdirAbs} (${pc(workdirAbs, shell.length)}).`);
    }
    if (cwdLostTotal > 0 || official.durations.outcomes.evaluated > 0) {
      const rtDetail = [...cwdLostByRt.entries()].map(([rt, n]) => `${rt}: ${n}`).join(", ") || "0";
      P(`- Cwd perdido aproximado (\`cd\`/\`Set-Location\` con \`ok=false\`): ${cwdLostTotal} (${rtDetail}).`);
    }
    if (cwdLostExactTotal > 0 || remCwdTotal > 0) {
      const exactDetail = [...cwdLostExactByRt.entries()].map(([rt, n]) => `${rt}: ${n}`).join(", ") || "0";
      const remDetail = [...remCwdByRt.entries()].map(([rt, n]) => `${rt}: ${n}`).join(", ") || "0";
      P(
        `- Cwd perdido exacto (\`post.cwdLost=true\`): **${cwdLostExactTotal}** en ${cwdLostExactSessions.size} sesiones (${exactDetail}) · inyecciones \`remediate.cwd-lost\`: **${remCwdTotal}** en ${remCwdSessions.size} sesiones (${remDetail}).`,
      );
    }
    const waitRtDetail =
      Object.entries(activeWaitByRt)
        .map(([rt, r]) => `${rt}: ${r.total} (bloqueados ${r.blocked}, ejecutados ${r.executed}, ${r.sessions} ses.)`)
        .join(" · ") || "0";
    // C5 (L-003): lecturas Bash puras ejecutadas en Claude Code vía `nr === "read"` o
    // `classifyNativeRead(cmd, "<repo>", "<repo>") === "read" && decision !== "block"`.
    // Reporta aparte bloqueados, heredoc writes (`cat > ... <<EOF`), `sed -i` (`edit`)
    // y llamadas extra por bloqueo de `native-read`.
    const bashReadPrimaryByTool = { grep: 0, "sed -n": 0, cat: 0 };
    const bashReadSecondaryByTool = { head: 0, tail: 0, rg: 0 };
    let primaryPipe = 0;
    let primaryNoPipe = 0;
    let secondaryPipe = 0;
    let secondaryNoPipe = 0;
    let bashReadBlocked = 0;
    const bashReadBlockedByRule = new Map();
    let bashReadHeredocWrites = 0;
    let bashReadEditsExecuted = 0;
    let bashReadEditsBlocked = 0;
    let nativeReadBlockExtraCalls = 0;
    let legacyRawPrimaryTotal = 0;
    let legacyRawPrimaryBlocked = 0;
    for (const e of shell) {
      if ((e.runtime || "") !== "claude-code") continue;
      let primaryKey = null;
      if (e._sig === "grep" || e._sig === "egrep" || e._sig === "fgrep") primaryKey = "grep";
      else if (e._sig === "sed") primaryKey = "sed -n";
      else if (e._sig === "cat") primaryKey = "cat";

      if (primaryKey) {
        legacyRawPrimaryTotal++;
        if (e._block) legacyRawPrimaryBlocked++;
      }
      if (e._sig === "cat" && isCatHeredocWrite(e._cmd)) {
        bashReadHeredocWrites++;
      }
      if (e._block && /native-read/.test(String(e.rule || ""))) {
        nativeReadBlockExtraCalls++;
      }

      const nrKind =
        e.nr === "read" || e.nr === "edit" ? e.nr : classifyNativeRead(e._cmd, "<repo>", "<repo>");
      if (nrKind === "edit") {
        if (e._block) bashReadEditsBlocked++;
        else bashReadEditsExecuted++;
        continue;
      }
      if (nrKind !== "read") continue;

      if (e._block) {
        bashReadBlocked++;
        inc(bashReadBlockedByRule, e.rule || "(sin regla)");
        continue;
      }

      const hasPipe = e._hasPipe || e._cmd.includes("|");
      if (primaryKey) {
        bashReadPrimaryByTool[primaryKey]++;
        if (hasPipe) primaryPipe++;
        else primaryNoPipe++;
      } else if (e._sig === "head" || e._sig === "tail" || e._sig === "rg") {
        bashReadSecondaryByTool[e._sig]++;
        if (hasPipe) secondaryPipe++;
        else secondaryNoPipe++;
      } else {
        // Fallback raro si el primer segmento difiere de `_sig`
        bashReadPrimaryByTool.cat++;
        if (hasPipe) primaryPipe++;
        else primaryNoPipe++;
      }
    }
    const bashReadPrimaryTotal = primaryPipe + primaryNoPipe;
    const bashReadSecondaryTotal = secondaryPipe + secondaryNoPipe;
    const bashReads = {
      runtime: "claude-code",
      definition: "pure-executed-native-read",
      primary: {
        total: bashReadPrimaryTotal,
        withPipe: primaryPipe,
        withoutPipe: primaryNoPipe,
        byTool: bashReadPrimaryByTool,
      },
      secondary: {
        total: bashReadSecondaryTotal,
        withPipe: secondaryPipe,
        withoutPipe: secondaryNoPipe,
        byTool: bashReadSecondaryByTool,
      },
      total: bashReadPrimaryTotal + bashReadSecondaryTotal,
      withPipe: primaryPipe + secondaryPipe,
      withoutPipe: primaryNoPipe + secondaryNoPipe,
      blocked: {
        total: bashReadBlocked,
        byRule: Object.fromEntries(bashReadBlockedByRule),
      },
      heredocWrites: bashReadHeredocWrites,
      edits: {
        executed: bashReadEditsExecuted,
        blocked: bashReadEditsBlocked,
      },
      nativeReadBlockExtraCalls,
      legacyRawPrimary: {
        total: legacyRawPrimaryTotal,
        blocked: legacyRawPrimaryBlocked,
      },
    };

    P(
      `- Intentos de espera activa (\`shell.polling\`, > 5 s sin check local, bloqueados o no): **${activeWaitEvents.length}** en ${activeWaitSessions.size} sesiones (bloqueados: ${activeWaitBlocked}, ejecutados: ${activeWaitExecuted}) · ${waitRtDetail}.`,
      `- Lecturas Bash puras ejecutadas en Claude Code (C5/L-003): **${bashReads.total}** (**${bashReads.primary.total}** principales: \`grep\` ${bashReadPrimaryByTool.grep}, \`sed -n\` ${bashReadPrimaryByTool["sed -n"]}, \`cat\` ${bashReadPrimaryByTool.cat}; **${bashReads.secondary.total}** secundarias: \`head\` ${bashReadSecondaryByTool.head}, \`tail\` ${bashReadSecondaryByTool.tail}, \`rg\` ${bashReadSecondaryByTool.rg}; con pipe: ${bashReads.withPipe}, sin pipe: ${bashReads.withoutPipe}) · bloqueadas: **${bashReadBlocked}** · heredoc writes (\`cat > ... <<EOF\`): **${bashReadHeredocWrites}** · \`sed -i\`: **${bashReadEditsExecuted}** (bloq. ${bashReadEditsBlocked}) · llamadas extra por bloqueo \`native-read\`: **${nativeReadBlockExtraCalls}** *(primarios crudos pre-L-003: ${legacyRawPrimaryTotal}, bloq. ${legacyRawPrimaryBlocked})*.`,
    );
    J.shell = {
      families: Object.fromEntries(top(fam, 50)),
      familyTimeMs: Object.fromEntries(top(famT, 50)),
      signatures: sigRows,
      segments: Object.fromEntries(top(seg, JSON_TOP)),
      chained: chained.length,
      cdPrefix: cd,
      limited: lim,
      workdirRefs: workdirAbs,
      absPathRefs: workdirAbs,
      cwdLostApprox: {
        total: cwdLostTotal,
        byRuntime: Object.fromEntries(cwdLostByRt),
      },
      cwdLost: {
        total: cwdLostExactTotal,
        sessions: cwdLostExactSessions.size,
        byRuntime: Object.fromEntries(cwdLostExactByRt),
        remediateInjections: remCwdTotal,
        remediateSessions: remCwdSessions.size,
        remediateByRuntime: Object.fromEntries(remCwdByRt),
      },
      activeWaits: {
        total: activeWaitEvents.length,
        blocked: activeWaitBlocked,
        executed: activeWaitExecuted,
        sessions: activeWaitSessions.size,
        byRuntime: activeWaitByRt,
      },
      bashReads,
    };
  });

  // 3. Lecturas
  section("lecturas", () => {
    const rd = actions.filter((e) => e._kind === "read" || e._kind === "read_many");
    H(`3. Lecturas (${rd.length})`);
    const f = new Map();
    const fS = new Map();
    const fBlk = new Map();
    const fInRepo = new Map();
    const reread = new Map();
    let rereads = 0;
    let exactRangeRereads = 0;
    let distinctRangeChunks = 0;
    let boundedCount = 0;
    let unboundedCount = 0;

    for (const s of S) {
      const seen = new Map();
      const seenRanges = new Map();
      for (const e of s.actions) {
        if (e._kind !== "read" && e._kind !== "read_many") continue;
        inc(f, e._path);
        addSet(fS, e._path, s.id);
        if (!fInRepo.has(e._path)) fInRepo.set(e._path, e._inRepo);
        if (e.bounded === true) boundedCount++;
        else if (e.bounded === false) unboundedCount++;
        if (e._block) {
          inc(fBlk, e._path);
          continue;
        }
        const c = (seen.get(e._path) || 0) + 1;
        seen.set(e._path, c);
        if (c > 1) {
          rereads++;
          inc(reread, e._path);
          if (e.start !== undefined || e.limit !== undefined || e.bounded !== undefined) {
            const rangeKey = `${e._path}\u0000${e.start ?? ""}\u0000${e.limit ?? ""}\u0000${e.bounded ?? ""}`;
            if (seenRanges.has(rangeKey)) exactRangeRereads++;
            else distinctRangeChunks++;
          }
        }
        if (e.start !== undefined || e.limit !== undefined || e.bounded !== undefined) {
          const rangeKey = `${e._path}\u0000${e.start ?? ""}\u0000${e.limit ?? ""}\u0000${e.bounded ?? ""}`;
          seenRanges.set(rangeKey, (seenRanges.get(rangeKey) || 0) + 1);
        }
      }
    }

    const allowed = rd.filter((e) => !e._block).length;
    const hasRangeFields = boundedCount + unboundedCount > 0;
    if (hasRangeFields) {
      P(
        `- Relecturas del mismo archivo en la misma sesión: ${rereads} de ${allowed} lecturas permitidas (${pc(rereads, allowed)}) · mismo rango exacto: **${exactRangeRereads}** · rangos distintos (paginación): ${distinctRangeChunks}.`,
        `- Lecturas acotadas (\`bounded: true\`): **${boundedCount}** (${pc(boundedCount, boundedCount + unboundedCount)}) · sin acotar (\`bounded: false\`): ${unboundedCount}.`,
      );
    } else {
      P(
        `- Relecturas del mismo archivo en la misma sesión: ${rereads} de ${allowed} lecturas permitidas (${pc(rereads, allowed)}). Incluye lecturas por rangos distintos del mismo archivo: el rango no se registra.`,
      );
    }
    const ext = rd.filter((e) => !e._inRepo).length;
    const cut = rd.filter((e) => e._trunc).length;
    P(
      `- Lecturas fuera del repo: ${ext} (${pc(ext, rd.length)}).`,
      `- Rutas cortadas a ${effectiveCmdMax} caracteres: ${cut} (${pc(cut, rd.length)}).`,
      "",
    );
    const rows = top(f, JSON_TOP).map(([k, v]) => {
      const inRepo = fInRepo.get(k) === true;
      const lines = inRepo && !k.startsWith("(ruta cortada)") ? linesOf(k) : null;
      return { file: k, reads: v, sessions: fS.get(k).size, rereads: reread.get(k) || 0, blocked: fBlk.get(k) || 0, lines };
    });
    T(
      ["archivo", "lecturas", "sesiones", "relecturas", "bloqueadas", "líneas hoy"],
      rows.slice(0, topN).map((r) => [r.file, r.reads, r.sessions, r.rereads, r.blocked, r.lines ?? "–"]),
    );
    const dir = new Map();
    for (const e of rd) {
      let k;
      if (!e._inRepo) {
        k = "(fuera del repo)";
      } else {
        const clean = e._path.replace(/^\(ruta cortada\) /, "");
        const parts = clean.split("/");
        k = parts.length === 1 ? "(raíz)" : parts.slice(0, parts.length > 2 ? 2 : 1).join("/");
      }
      inc(dir, k);
    }
    P("", "Lecturas por carpeta:", "");
    T(["carpeta", "lecturas", "%"], top(dir, topN).map(([k, v]) => [k, v, pc(v, rd.length)]));
    const distinct = [...new Set(rd.filter((e) => e._inRepo && e._exists && !e._trunc).map((e) => e._path))];
    const ls = stats(distinct.map((p) => linesOf(p)).filter((x) => x != null));
    const over = distinct.filter((p) => (linesOf(p) || 0) > 300).length;
    P(
      "",
      `- Archivos distintos leídos (que existen hoy): ${distinct.length} · líneas p50 ${r1(ls.p50)}, p90 ${r1(ls.p90)}, p95 ${r1(ls.p95)}, máx ${ls.max ?? "–"} · con más de 300 líneas: ${over} (${pc(over, distinct.length)}).`,
    );
    J.reads = {
      total: rd.length,
      allowed,
      rereads,
      exactRangeRereads,
      distinctRangeChunks,
      bounded: boundedCount,
      unbounded: unboundedCount,
      truncatedPaths: cut,
      external: ext,
      files: rows,
      byDir: Object.fromEntries(top(dir, JSON_TOP)),
      distinctFiles: distinct.length,
      lineStats: ls,
      over300: over,
    };
  });

  // 4. Escrituras
  section("escrituras", () => {
    const wr = actions.filter((e) => e._kind === "write");
    H(`4. Escrituras (${wr.length})`);
    const f = new Map();
    const fS = new Map();
    const perSess = new Map();
    const tool = new Map();
    for (const e of wr) {
      inc(f, e._path);
      addSet(fS, e._path, e.session);
      inc(perSess, `${e.session}\u0000${e._path}`);
      inc(tool, `${e.runtime}\u0000${e.tool}`);
    }
    const churn = new Map();
    for (const [k, v] of perSess) {
      const p = k.split("\u0000")[1];
      if (v > (churn.get(p) || 0)) churn.set(p, v);
    }
    const rows = top(f, JSON_TOP).map(([k, v]) => ({
      file: k,
      writes: v,
      sessions: fS.get(k).size,
      maxInOneSession: churn.get(k) || 0,
    }));
    T(
      ["archivo", "escrituras", "sesiones", "máx en una sesión"],
      rows.slice(0, topN).map((r) => [r.file, r.writes, r.sessions, r.maxInOneSession]),
    );
    P("", "Escrituras por tool:", "");
    T(["runtime", "tool", "escrituras"], top(tool, 15).map(([k, v]) => [...k.split("\u0000"), v]));
    const churnStats = stats([...perSess.values()]);
    P("", `- Ediciones del mismo archivo dentro de una sesión: p50 ${r1(churnStats.p50)}, p90 ${r1(churnStats.p90)}, máx ${churnStats.max ?? "–"}.`);
    J.writes = { total: wr.length, files: rows, byTool: Object.fromEntries(top(tool, 30)), churn: churnStats };
  });

  // 5. Búsqueda y exploración (shell + nativa kind: "search")
  section("busqueda", () => {
    H("5. Búsqueda y exploración (shell y nativa)");
    const fams = ["búsqueda", "listar archivos", "ver archivo por shell"];
    const rows = [];
    for (const fm of fams) {
      const per = S.map((s) => s.actions.filter((e) => e._kind === "shell" && e._fam === fm).length);
      const pre = S.filter((s) => s.firstWrite > 0).map(
        (s) => s.actions.slice(0, s.firstWrite).filter((e) => e._kind === "shell" && e._fam === fm).length,
      );
      const st = stats(per);
      const sp = stats(pre);
      rows.push([fm, st.sum, r1(st.p50), r1(st.p90), st.max, r1(sp.p50), r1(sp.p90)]);
    }
    const nativeSearch = actions.filter((e) => e._kind === "search");
    if (nativeSearch.length > 0) {
      const perNative = S.map((s) => s.actions.filter((e) => e._kind === "search").length);
      const preNative = S.filter((s) => s.firstWrite > 0).map(
        (s) => s.actions.slice(0, s.firstWrite).filter((e) => e._kind === "search").length,
      );
      const st = stats(perNative);
      const sp = stats(preNative);
      rows.push(["búsqueda nativa (search)", st.sum, r1(st.p50), r1(st.p90), st.max, r1(sp.p50), r1(sp.p90)]);
    }
    T(["familia", "total", "por sesión p50", "p90", "máx", "antes de 1ª edición p50", "p90"], rows);

    const nativeByTool = new Map();
    if (nativeSearch.length > 0) {
      for (const e of nativeSearch) inc(nativeByTool, `${e.runtime || "unknown"}\u0000${e.tool || "?"}`);
      P("", "Búsquedas nativas (`kind: \"search\"`) por runtime y tool:", "");
      T(["runtime", "tool", "llamadas"], top(nativeByTool, 15).map(([k, v]) => [...k.split("\u0000"), v]));
    }

    const views = new Map();
    const viewInRepo = new Map();
    for (const e of shell) {
      for (const v of e._views || []) {
        inc(views, v.rel);
        if (!viewInRepo.has(v.rel)) viewInRepo.set(v.rel, v.inRepo);
      }
    }
    P("", "Archivos más vistos por shell (cat/Get-Content/sed -n/head/tail):", "");
    T(
      ["archivo", "veces", "líneas hoy"],
      top(views, topN).map(([k, v]) => [k, v, viewInRepo.get(k) ? (linesOf(k) ?? "–") : "–"]),
    );
    J.search = {
      perFamily: rows,
      nativeTotal: nativeSearch.length,
      nativeByTool: Object.fromEntries(top(nativeByTool, 20)),
      shellViews: Object.fromEntries(top(views, JSON_TOP)),
    };
  });

  // 6. Repeticiones
  section("repeticiones", () => {
    H("6. Llamadas repetidas (mismo comando o archivo en la misma sesión)");
    const deltas = [];
    const dupKey = new Map();
    const dupFam = new Map();
    let dupAllowed = 0;
    let dupBlocked = 0;
    let backToBack = 0;
    let dupRO = 0;
    for (const s of S) {
      const lastOk = new Map();
      const lastAny = new Map();
      let prev = null;
      for (const e of s.actions) {
        const key = `${e._kind}\u0000${e._cmd}`;
        if (prev === key) backToBack++;
        if (e._block) {
          const la = lastAny.get(key);
          if (la != null && Number.isFinite(e._t) && e._t - la <= DUP_WINDOW_MS) dupBlocked++;
        } else {
          const lt = lastOk.get(key);
          if (lt != null && Number.isFinite(e._t)) {
            const d = e._t - lt;
            deltas.push(d);
            if (d <= DUP_WINDOW_MS) {
              dupAllowed++;
              inc(dupKey, `${e._kind === "shell" ? e._sig : e._kind}\u0000${e._kind === "shell" ? e._cmd : e._path}`);
              inc(dupFam, e._kind === "shell" ? e._fam : e._kind);
              if (isReadOnly(e)) dupRO++;
            }
          }
          lastOk.set(key, e._t);
        }
        lastAny.set(key, e._t);
        prev = key;
      }
    }
    P(
      `- Repeticiones permitidas dentro de ${DUP_WINDOW_MS / 60000} min: **${dupAllowed}** (${pc(dupAllowed, actions.length)} de todas las acciones) · de solo lectura (candidatas a caché): **${dupRO}**`,
      `- Reintentos de llamadas bloqueadas: ${dupBlocked} · llamadas idénticas consecutivas: ${backToBack}`,
      "",
    );
    T(["familia", "repeticiones"], top(dupFam, 15));
    P("", "Lo que más se repite (firma · comando o archivo):", "");
    T(
      ["firma", "comando / archivo", "repeticiones"],
      top(dupKey, topN).map(([k, v]) => {
        const [a, b] = k.split("\u0000");
        return [a, a === "read" || a === "read_many" ? b : ex(b), v];
      }),
    );
    const sens = [1, 5, 10, 30, 60].map((m) => [`${m} min`, deltas.filter((d) => d <= m * 60000).length]);
    P("", "Sensibilidad de la ventana de repetición:", "");
    T(["ventana", "repeticiones permitidas"], sens);
    J.repeats = {
      allowedWithin10m: dupAllowed,
      readOnly: dupRO,
      blockedRetries: dupBlocked,
      backToBack,
      byFamily: Object.fromEntries(top(dupFam, 50)),
      sensitivity: Object.fromEntries(sens),
    };
  });

  // 7. Secuencias
  section("secuencias", () => {
    H("7. Secuencias frecuentes (candidatas a macro-tools)");
    const ng = { 2: new Map(), 3: new Map(), 4: new Map() };
    const macros = new Map();
    const readRuns = [];
    const sameRuns = new Map();
    for (const s of S) {
      const col = [];
      const runs = [];
      for (const e of s.actions) {
        const t = tokOf(e);
        if (col.at(-1) === t) runs[runs.length - 1]++;
        else {
          col.push(t);
          runs.push(1);
        }
      }
      col.forEach((t, i) => {
        if (t === "read") readRuns.push(runs[i]);
        else if (runs[i] > 1 && !["write", "read", "search"].includes(t)) inc(sameRuns, t, runs[i] - 1);
      });
      for (const n of [2, 3, 4]) {
        for (let i = 0; i + n <= col.length; i++) {
          const g = col.slice(i, i + n);
          const key = g.join(" → ");
          inc(ng[n], key);
          if (n >= 3 && g.every((x) => !x.startsWith("✗") && !["read", "write", "read_many", "search", "other"].includes(x))) {
            inc(macros, key);
          }
        }
      }
    }
    P("_Las corridas consecutivas de la misma llamada se agrupan en un solo paso. «✗» marca una llamada bloqueada._", "");
    for (const n of [2, 3, 4]) {
      P(`Top ${n}-gramas:`, "");
      T(["secuencia", "veces"], top(ng[n], n === 2 ? topN : Math.ceil(topN * 0.75)));
      P("");
    }
    P("Secuencias de solo shell, 3 o 4 pasos (lo más directo para convertir en un único script):", "");
    T(["secuencia", "veces"], top(macros, topN).filter(([, v]) => v >= 2));
    // B8: pasos búsqueda ↔ lectura (rg/grep por shell y Grep/Glob nativa, por separado y sumados, por runtime)
    const makeTrans = () => ({ forward: 0, reverse: 0, total: 0, byRuntime: new Map() });
    const srShell = makeTrans();
    const srNative = makeTrans();
    const srTotal = makeTrans();
    const recordTrans = (bucket, dir, rt) => {
      bucket[dir]++;
      bucket.total++;
      inc(bucket.byRuntime, rt);
    };
    const searchKindOf = (e) => {
      if (e._block) return null;
      if (e._kind === "read" || e._kind === "read_many") return "read";
      if (e._kind === "search") return "native";
      if (e._kind === "shell" && e._fam === "búsqueda") return "shell";
      return "other";
    };
    for (const s of S) {
      const rt = s.runtime || "unknown";
      for (let i = 0; i + 1 < s.actions.length; i++) {
        const a = searchKindOf(s.actions[i]);
        const b = searchKindOf(s.actions[i + 1]);
        if (a === "shell" && b === "read") {
          recordTrans(srShell, "forward", rt);
          recordTrans(srTotal, "forward", rt);
        } else if (a === "read" && b === "shell") {
          recordTrans(srShell, "reverse", rt);
          recordTrans(srTotal, "reverse", rt);
        } else if (a === "native" && b === "read") {
          recordTrans(srNative, "forward", rt);
          recordTrans(srTotal, "forward", rt);
        } else if (a === "read" && b === "native") {
          recordTrans(srNative, "reverse", rt);
          recordTrans(srTotal, "reverse", rt);
        }
      }
    }
    const serializeTrans = (tr) => ({
      forward: tr.forward,
      reverse: tr.reverse,
      total: tr.total,
      byRuntime: Object.fromEntries(tr.byRuntime),
    });

    P("", "Pasos búsqueda ↔ lectura (por separado y sumados, por runtime):", "");
    T(
      ["tipo", "búsqueda → lectura", "lectura → búsqueda", "total", ...RTS],
      [
        ["shell (rg/grep ↔ lectura)", srShell.forward, srShell.reverse, srShell.total, ...RTS.map((rt) => srShell.byRuntime.get(rt) || 0)],
        ["nativa (Grep/Glob ↔ Read)", srNative.forward, srNative.reverse, srNative.total, ...RTS.map((rt) => srNative.byRuntime.get(rt) || 0)],
        ["total búsqueda ↔ lectura", srTotal.forward, srTotal.reverse, srTotal.total, ...RTS.map((rt) => srTotal.byRuntime.get(rt) || 0)],
      ],
    );

    const rr = stats(readRuns);
    P(
      "",
      `- Lecturas seguidas sin otra acción en medio: p50 ${r1(rr.p50)}, p90 ${r1(rr.p90)}, máx ${rr.max ?? "–"}. Si el p90 es alto, conviene una lectura por lotes o un «context pack».`,
      "",
      "Mismo comando repetido seguido (llamadas extra):",
      "",
    );
    T(["firma", "llamadas extra"], top(sameRuns, 15));
    J.sequences = {
      bigrams: Object.fromEntries(top(ng[2], JSON_TOP)),
      trigrams: Object.fromEntries(top(ng[3], JSON_TOP)),
      fourgrams: Object.fromEntries(top(ng[4], JSON_TOP)),
      shellMacros: Object.fromEntries(top(macros, JSON_TOP)),
      readRuns: rr,
      sameCommandRuns: Object.fromEntries(top(sameRuns, 50)),
      searchReadTransitions: {
        shell: serializeTrans(srShell),
        native: serializeTrans(srNative),
        total: serializeTrans(srTotal),
      },
    };
  });

  // 8. Tiempos (huecos activos + duraciones medidas pre/post + tasa de fallos)
  section("tiempos", () => {
    H("8. Tiempos y duraciones");
    const usableSum = actions.filter(usable).reduce((a, e) => a + e._gap, 0);
    const rows = [];
    for (const k of ["shell", "read", "write", "search", "read_many", "other"]) {
      const l = actions.filter((e) => e._kind === k);
      if (!l.length) continue;
      const g = stats(l.filter(usable).map((e) => e._gap));
      rows.push([k, l.length, sec(g.p50), sec(g.p90), hrs(g.sum), pc(g.sum, usableSum)]);
    }
    T(["tipo", "llamadas", "hueco p50 (s)", "p90 (s)", "total (h)", "% del tiempo activo"], rows);

    let bySegment = [];
    if (official.durations.pairedCount > 0) {
      P("", "Duración medida por pares pre/post (`post.ts − pre.ts`) por tipo:", "");
      T(
        ["tipo", "pares", "duración p50 (s)", "p90 (s)", "total (min)"],
        Object.entries(official.durations.byKind).map(([k, d]) => [k, d.count, sec(d.p50Ms), sec(d.p90Ms), mins(d.totalMs)]),
      );
      if (official.durations.topSignaturesByTotalMs.length > 0) {
        P("", "Top firmas por duración medida total:", "");
        T(
          ["firma", "pares", "duración p50 (s)", "p90 (s)", "total (min)", "fallos"],
          official.durations.topSignaturesByTotalMs
            .slice(0, topN)
            .map((r) => [r.signature, r.count, sec(r.p50Ms), sec(r.p90Ms), mins(r.totalMs), r.failed]),
        );
      }
      // v2.2 «tiempo por tramo»: la duración de un comando compuesto se reparte entre sus tramos (proporcional a la
      // mediana de cada firma cuando corre sola), en lugar de cargarla entera a la firma principal.
      const SEARCH = new Set(["grep", "rg", "findstr", "select-string", "sls"]);
      const pipeOnly = (s) => {
        const h = s.split(" ")[0];
        return (LIMITERS.has(h) || PIPE_HELPERS.has(h)) && !SEARCH.has(h);
      };
      const segsOf = (e) => (e._segs || []).filter((s) => s !== "(control)" && !TRIVIAL.has(s) && !pipeOnly(s));
      const timed = shell.filter((e) => e._durMs != null && !e._block && segsOf(e).length > 0);
      const solo = new Map();
      for (const e of timed) if (segsOf(e).length === 1) addTo(solo, segsOf(e)[0], e._durMs);
      const soloP50 = new Map([...solo].map(([k, v]) => [k, stats(v).p50]));
      const fallbackMs = stats([...solo.values()].flat()).p50 ?? 1000;
      const bySeg = new Map();
      let timedMs = 0;
      for (const e of timed) {
        const segs = segsOf(e);
        const w = segs.map((s) => Math.max(1, soloP50.get(s) ?? fallbackMs));
        const W = w.reduce((a, b) => a + b, 0);
        timedMs += e._durMs;
        segs.forEach((s, i) => {
          let r = bySeg.get(s);
          if (!r) bySeg.set(s, (r = { count: 0, compound: 0, ms: 0 }));
          r.count++;
          if (segs.length > 1) r.compound++;
          r.ms += (e._durMs * w[i]) / W;
        });
      }
      const segRows = [...bySeg].sort((a, b) => b[1].ms - a[1].ms).slice(0, topN);
      if (segRows.length) {
        P("", "Tiempo por tramo (duración de cada comando repartida entre sus tramos según la mediana de cada firma sola):", "");
        T(
          ["tramo", "apariciones", "en comandos compuestos", "solo p50 (s)", "tiempo estimado (min)", "% del tiempo medido"],
          segRows.map(([k, r]) => [k, r.count, r.compound, sec(soloP50.get(k) ?? null), mins(r.ms), pc(r.ms, timedMs)]),
        );
      }
      bySegment = segRows.map(([k, r]) => ({ segment: k, count: r.count, compound: r.compound, soloP50Ms: soloP50.get(k) ?? null, estimatedMs: Math.round(r.ms) }));
      const o = official.durations.outcomes;
      P(
        "",
        `- Tasa de fallos (\`ok === false\`): ${o.failed} de ${o.evaluated} (${o.failureRate != null ? `${r1(o.failureRate * 100)}%` : "–"}).`,
      );
    }

    const gaps = actions.filter((e) => e._gap != null).map((e) => e._gap);
    const longGaps = [2, 5, 10, 15, 30, 60].map((m) => ({
      min: m,
      count: official.activeTimeMs.gapsOverMin[m] ?? gaps.filter((g) => g > m * 60000).length,
    }));
    P("", "Huecos largos (para calibrar el umbral de inactividad):", "");
    T(["mayor a", "huecos", "% de huecos"], longGaps.map((g) => [`${g.min} min`, g.count, pc(g.count, gaps.length)]));

    P("", "Qué consume el tiempo antes de la primera edición (sesiones con edición):", "");
    const preC = new Map();
    const preT = new Map();
    const preFiles = new Map();
    const preFileInRepo = new Map();
    const preShell = new Map();
    const withW = S.filter((s) => s.firstWrite > 0);
    for (const s of withW) {
      const seen = new Set();
      for (const e of s.actions.slice(0, s.firstWrite)) {
        const k = e._block ? "(bloqueada)" : e._kind === "shell" ? e._fam : e._kind;
        inc(preC, k);
        if (e._gap != null && !e._idle) inc(preT, k, e._gap);
        if ((e._kind === "read" || e._kind === "read_many") && !e._block && !seen.has(e._path)) {
          seen.add(e._path);
          inc(preFiles, e._path);
          if (!preFileInRepo.has(e._path)) preFileInRepo.set(e._path, e._inRepo);
        }
        if (e._kind === "shell" && !e._block) inc(preShell, e._sig);
      }
    }
    const totC = [...preC.values()].reduce((a, b) => a + b, 0);
    const totT = [...preT.values()].reduce((a, b) => a + b, 0);
    T(
      ["tipo/familia", "llamadas", "% llamadas", "tiempo (h)", "% tiempo"],
      top(preC, 20).map(([k, v]) => [k, v, pc(v, totC), hrs(preT.get(k) || 0), pc(preT.get(k) || 0, totT)]),
    );
    P(
      "",
      `Archivos que se leen antes de la primera edición (en cuántas de las ${withW.length} sesiones). Los que aparecen en la mayoría son candidatos a un «context pack»:`,
      "",
    );
    T(
      ["archivo", "sesiones", "% sesiones", "líneas hoy"],
      top(preFiles, topN).map(([k, v]) => [k, v, pc(v, withW.length), preFileInRepo.get(k) ? (linesOf(k) ?? "–") : "–"]),
    );
    P("", "Comandos de shell antes de la primera edición:", "");
    T(["firma", "llamadas"], top(preShell, topN));
    J.timing = {
      byKind: rows,
      measuredDurations: official.durations,
      bySegment,
      longGaps,
      preFirstEdit: {
        calls: Object.fromEntries(top(preC, 50)),
        timeMs: Object.fromEntries(top(preT, 50)),
        files: Object.fromEntries(top(preFiles, JSON_TOP)),
        shell: Object.fromEntries(top(preShell, JSON_TOP)),
        sessions: withW.length,
      },
    };
  });

  // 9. Bloqueos
  const ruleData = new Map();
  section("bloqueos", () => {
    H("9. Bloqueos: costo y recuperación");
    for (const s of S) {
      const a = s.actions;
      for (let i = 0; i < a.length; i++) {
        const b = a[i];
        if (!b._block) continue;
        const rule = b.rule || "(sin regla)";
        if (excludeRulesSet.has(rule)) continue;
        let R = ruleData.get(rule);
        if (!R) {
          R = {
            blocks: 0,
            sessions: new Set(),
            rt: new Map(),
            trig: new Map(),
            next: new Map(),
            examples: new Set(),
            immediate: 0,
            recCalls: [],
            recMs: [],
            unrecovered: 0,
            lostMs: 0,
            literal: 0,
            perSession: new Map(),
          };
          ruleData.set(rule, R);
        }
        R.blocks++;
        R.sessions.add(s.id);
        inc(R.rt, b.runtime);
        inc(R.perSession, s.id);
        inc(R.trig, b._kind === "shell" ? b._sig : b._path);
        if (R.examples.size < 3) R.examples.add(b._cmd);
        const nx = a[i + 1];
        inc(R.next, nx ? tokOf(nx) : "(fin de sesión)");
        if (nx && nx._block && nx.rule === b.rule) R.immediate++;
        let j = i + 1;
        while (j < a.length && (a[j]._block || a[j]._kind !== b._kind)) j++;
        if (j < a.length && Number.isFinite(a[j]._t) && Number.isFinite(b._t)) {
          R.recCalls.push(j - i);
          const dt = a[j]._t - b._t;
          R.recMs.push(dt);
          R.lostMs += Math.min(dt, capMs);
        } else R.unrecovered++;
        // v2.2: en shell el guard ya descarta literales con su parser; la heurística solo queda para otras tools.
        if (b._kind !== "shell" && looksLiteral(b, rule)) R.literal++;
      }
    }
    const rules = [...ruleData.entries()].sort((x, y) => y[1].blocks - x[1].blocks);
    T(
      [
        "regla",
        "bloqueos",
        "sesiones",
        ...RTS,
        "repite de inmediato",
        "llamadas hasta recuperar p50",
        "tiempo hasta recuperar p50 (s)",
        "p90 (s)",
        "sin recuperar",
        "min perdidos (est.)",
        "posibles literales",
      ],
      rules.map(([k, R]) => {
        const rc = stats(R.recCalls);
        const rm = stats(R.recMs);
        return [
          k,
          R.blocks,
          R.sessions.size,
          ...RTS.map((rt) => R.rt.get(rt) || 0),
          R.immediate,
          r1(rc.p50),
          sec(rm.p50),
          sec(rm.p90),
          R.unrecovered,
          mins(R.lostMs),
          R.literal,
        ];
      }),
    );
    // C4: bloqueos comparables («legítimos»), misma función en ambas ventanas
    const compExcl = { newRules: 0, searchKind: 0, prSealLiterals: 0, fsProtectedFp: 0 };
    const compByRtMap = new Map();
    let compTotal = 0;
    let rawBlocksTotal = 0;
    for (const s of S) {
      const rt = s.runtime || "unknown";
      let rtRec = compByRtMap.get(rt);
      if (!rtRec) {
        rtRec = { sessions: 0, total: 0, rawTotal: 0 };
        compByRtMap.set(rt, rtRec);
      }
      rtRec.sessions++;
      for (const e of s.actions) {
        if (!e._block) continue;
        rawBlocksTotal++;
        rtRec.rawTotal++;
        const res = classifyComparableBlock(e);
        if (res.comparable) {
          compTotal++;
          rtRec.total++;
        } else if (res.reason && res.reason in compExcl) {
          compExcl[res.reason]++;
        }
      }
    }
    const compPerSess = sessions.size > 0 ? Math.round((compTotal / sessions.size) * 100) / 100 : 0;
    const rawPerSess = sessions.size > 0 ? Math.round((rawBlocksTotal / sessions.size) * 100) / 100 : 0;
    const compByRuntime = Object.fromEntries(
      [...compByRtMap.entries()].map(([rt, r]) => [
        rt,
        {
          total: r.total,
          perSession: r.sessions > 0 ? Math.round((r.total / r.sessions) * 100) / 100 : 0,
          rawTotal: r.rawTotal,
          rawPerSession: r.sessions > 0 ? Math.round((r.rawTotal / r.sessions) * 100) / 100 : 0,
          sessions: r.sessions,
        },
      ]),
    );

    const totalLost = rules.reduce((acc, [, R]) => acc + R.lostMs, 0);
    P(
      "",
      `- **Bloqueos comparables (C4):** **${compTotal}** (${compPerSess}/sesión) sobre ${rawBlocksTotal} totales (${rawPerSess}/sesión) — excluidos: reglas nuevas (\`shell.polling\`, \`git.clean-nondry\`, \`shell.credential-leak\`, \`read.sensitive\` de credenciales): ${compExcl.newRules}, \`kind: "search"\`: ${compExcl.searchKind}, menciones literales \`pr.requires-seal\`: ${compExcl.prSealLiterals}, FPs \`fs.protected\` (borradores/tool-results): ${compExcl.fsProtectedFp}.`,
      `- Tiempo total estimado entre un bloqueo y la siguiente llamada permitida del mismo tipo: **${hrs(totalLost)} h** (cada caso se corta en ${idleMin} min).`,
      "- «Posibles literales»: solo tools que no son shell (v2.2). En shell el guard ya separa literales de comandos con su parser, así que la heurística se descontinuó ahí.",
    );
    J.comparableBlocks = {
      total: compTotal,
      perSession: compPerSess,
      rawTotal: rawBlocksTotal,
      rawPerSession: rawPerSess,
      excluded: compExcl,
      byRuntime: compByRuntime,
    };
    for (const [k, R] of rules.slice(0, 10)) {
      P("", `### ${k}`, "");
      P(`- Disparadores: ${top(R.trig, 6).map(([t, v]) => `\`${short(t, 70)}\` ×${v}`).join(" · ")}`);
      P(`- Qué hace el agente justo después: ${top(R.next, 4).map(([t, v]) => `\`${short(t, 50)}\` ×${v}`).join(" · ")}`);
      const ps = stats([...R.perSession.values()]);
      P(`- Bloqueos por sesión afectada: p50 ${r1(ps.p50)}, p90 ${r1(ps.p90)}, máx ${ps.max}`);
      if (examples) P(`- Ejemplos: ${[...R.examples].map((x) => `\`${ex(x)}\``).join(" · ")}`);
    }
    J.blocks = Object.fromEntries(
      rules.map(([k, R]) => [
        k,
        {
          blocks: R.blocks,
          sessions: R.sessions.size,
          byRuntime: Object.fromEntries(R.rt),
          triggers: Object.fromEntries(top(R.trig, 30)),
          next: Object.fromEntries(top(R.next, 15)),
          immediateRepeat: R.immediate,
          recoveryCalls: stats(R.recCalls),
          recoveryMs: stats(R.recMs),
          unrecovered: R.unrecovered,
          lostMs: R.lostMs,
          possibleLiteral: R.literal,
          perSession: stats([...R.perSession.values()]),
        },
      ]),
    );
  });

  // 9b. read.oversize en detalle
  section("read.oversize", () => {
    const blocked = actions.filter((e) => e._block && e.rule === "read.oversize");
    if (!blocked.length) return;
    H("9b. read.oversize en detalle");
    const files = new Map();
    const fileInRepo = new Map();
    let laterOk = 0;
    const attempts = new Map();
    for (const b of blocked) {
      inc(files, b._path);
      if (!fileInRepo.has(b._path)) fileInRepo.set(b._path, b._inRepo);
      inc(attempts, `${b.session}\u0000${b._path}`);
      if (b._sess.actions.slice(b._pos + 1).some((x) => x._kind === "read" && !x._block && x._path === b._path)) laterOk++;
    }
    const at = stats([...attempts.values()]);
    P(
      `- Bloqueos: ${blocked.length} · el mismo archivo se termina leyendo bien más tarde en la sesión: ${laterOk} (${pc(laterOk, blocked.length)})`,
      `- Intentos bloqueados por (sesión, archivo): p50 ${r1(at.p50)}, p90 ${r1(at.p90)}, máx ${at.max}`,
      "",
    );
    T(
      ["archivo", "bloqueos", "líneas hoy"],
      top(files, topN).map(([k, v]) => [k, v, fileInRepo.get(k) && !k.startsWith("(ruta cortada)") ? (linesOf(k) ?? "–") : "–"]),
    );
    const withLines = blocked.map((b) => (b._inRepo && !b._trunc ? linesOf(b._path) : null)).filter((x) => x != null);
    P("", `Simulación del umbral (sobre ${withLines.length} bloqueos con archivo medible hoy; supone que la lectura no tenía rango):`, "");
    T(
      ["umbral de líneas", "bloqueos que se evitarían", "%", "líneas extra que entrarían al contexto"],
      [400, 500, 800, 1000, 1500].map((th) => {
        const l = withLines.filter((n) => n <= th);
        return [th, l.length, pc(l.length, withLines.length), l.reduce((a, b) => a + b, 0)];
      }),
    );
    const okBig = actions.filter(
      (e) =>
        e._kind === "read" &&
        !e._block &&
        e._inRepo &&
        !e._trunc &&
        (e.bounded === true || (e.bounded === undefined && (linesOf(e._path) || 0) > 300)),
    );
    P(
      "",
      `- Lecturas permitidas acotadas o de archivos > 300 líneas: ${okBig.length} sobre ${new Set(okBig.map((e) => e._path)).size} archivos.`,
    );
    J.readOversize = {
      blocked: blocked.length,
      laterOk,
      attempts: at,
      files: Object.fromEntries(top(files, JSON_TOP)),
      boundedReadsOfBigFiles: okBig.length,
    };
  });

  // 9c. pr.requires-seal en detalle
  section("pr.requires-seal", () => {
    const allSealBlocks = actions.filter((e) => e._block && e.rule === "pr.requires-seal");
    const sess = S.filter((s) => s.actions.some((e) => e._block && e.rule === "pr.requires-seal"));
    if (!sess.length) return;
    H("9c. pr.requires-seal en detalle");

    // B7: separar `gh pr create` en posición de comando de menciones literales usando el detector de A3
    let cmdPosCount = 0;
    let literalCount = 0;
    const sealRtMap = new Map();
    for (const b of allSealBlocks) {
      const isCmd = detectGhPrCommands(b._cmd).some((m) => m.action === "pr.create");
      const rt = b.runtime || "unknown";
      let rec = sealRtMap.get(rt);
      if (!rec) {
        rec = { total: 0, commandPosition: 0, literalMentions: 0 };
        sealRtMap.set(rt, rec);
      }
      rec.total++;
      if (isCmd) {
        cmdPosCount++;
        rec.commandPosition++;
      } else {
        literalCount++;
        rec.literalMentions++;
      }
    }
    const sealByRuntime = Object.fromEntries(sealRtMap);

    // C2: helper predicates shared across pr.requires-seal (9c), gate (11) and adoption (14)
    const hasAnyPost = postCount > 0;
    const isHarnessGateEv = (e) => e._kind === "shell" && (e._segs || []).some((x) => /harness-gate/.test(x));
    const isHarnessShipEv = (e) => e._kind === "shell" && (e._segs || []).some((x) => /harness-ship/.test(x));
    const isGateRunEv = (e) =>
      isHarnessGateEv(e) || (isHarnessShipEv(e) && (e._durMs == null || e._durMs >= gateMinSec * 1000));
    const isPrCreateEv = (e) =>
      e._kind === "shell" &&
      !e._block &&
      ((e._segs || []).some((x) => x === "gh pr create") ||
        (isHarnessShipEv(e) && (e._ok === true || (e._ok === null && !hasAnyPost))));

    const toOk = [];
    const gates = [];
    let never = 0;
    let staleLearn = 0;
    for (const s of sess) {
      const a = s.actions;
      const f = a.findIndex((e) => e._block && e.rule === "pr.requires-seal");
      const ok = a.findIndex((e, i) => i > f && isPrCreateEv(e));
      if (ok < 0) never++;
      else {
        toOk.push(a[ok]._t - a[f]._t);
        gates.push(a.slice(f, ok).filter(isGateRunEv).length);
      }
      let lastGate = -1;
      let learnAfterGate = false;
      for (let i = 0; i < a.length; i++) {
        const segs = a[i]._segs || [];
        if (isGateRunEv(a[i])) {
          lastGate = i;
          learnAfterGate = false;
        }
        if (segs.some((x) => /harness-learn/.test(x)) && lastGate >= 0) learnAfterGate = true;
        if (a[i]._block && a[i].rule === "pr.requires-seal" && learnAfterGate) {
          staleLearn++;
          break;
        }
      }
    }
    const t = stats(toOk);
    const g = stats(gates);
    const rtSplitStr =
      Object.entries(sealByRuntime)
        .map(([rt, r]) => `${rt}: ${r.commandPosition} comando / ${r.literalMentions} literal`)
        .join(" · ") || "–";
    P(
      `- Bloqueos \`pr.requires-seal\`: **${allSealBlocks.length}** total — **${cmdPosCount}** con \`gh pr create\` en posición de comando · **${literalCount}** menciones literales (${rtSplitStr})`,
      `- Sesiones con el bloqueo: ${sess.length} · nunca lograron crear PR en la misma sesión: ${never}`,
      `- Desde el primer bloqueo hasta la creación de PR exitosa: p50 ${mins(t.p50)} min, p90 ${mins(t.p90)} min`,
      `- Corridas de gate (\`harness-gate\`/\`harness-ship\`) entre el bloqueo y el éxito: p50 ${r1(g.p50)}, p90 ${r1(g.p90)}, máx ${g.max ?? "–"}`,
      `- Sesiones donde \`harness-learn\` corrió después del gate y antes del bloqueo (orden que deja el sello viejo): ${staleLearn}`,
    );
    J.prSeal = {
      sessions: sess.length,
      totalBlocks: allSealBlocks.length,
      commandPosition: cmdPosCount,
      literalMentions: literalCount,
      byRuntime: sealByRuntime,
      never,
      msToSuccess: t,
      gateRunsBetween: g,
      staleLearnPattern: staleLearn,
    };
  });

  // 10. Inyecciones
  section("inyecciones", () => {
    const inj = events.filter((e) => e.inject === true);
    if (!inj.length) return;
    H(`10. Inyecciones (${inj.length})`);
    const by = new Map();
    for (const e of inj) {
      const k = e.rule || "(sin regla)";
      let r = by.get(k);
      if (!r) {
        r = { n: 0, trig: new Map(), ex: new Set() };
        by.set(k, r);
      }
      r.n++;
      inc(r.trig, e._kind === "shell" ? e._sig : e._path || e._kind);
      if (r.ex.size < 2) r.ex.add(e._cmd);
    }
    T(
      ["regla", "inyecciones", "disparadores principales", "ejemplo"],
      [...by]
        .sort((a, b) => b[1].n - a[1].n)
        .map(([k, r]) => [
          k,
          r.n,
          top(r.trig, 4)
            .map(([t, v]) => `${t} ×${v}`)
            .join(", "),
          examples ? ex([...r.ex][0]) : "(oculto)",
        ]),
    );
    J.injections = Object.fromEntries([...by].map(([k, r]) => [k, { count: r.n, triggers: Object.fromEntries(top(r.trig, 20)) }]));
  });

  // 11. Gate y tests
  section("gate", () => {
    H("11. Gate, tests y build");
    const hasAnyPost = postCount > 0;
    const isHarnessGateEv = (e) => e._kind === "shell" && (e._segs || []).some((x) => /harness-gate/.test(x));
    const isHarnessShipEv = (e) => e._kind === "shell" && (e._segs || []).some((x) => /harness-ship/.test(x));
    // C2: harness-ship cuenta como corrida del gate solo si duró >= gateMinSec s, o sin duración (v1) como cota superior.
    const isGateRunEv = (e) =>
      isHarnessGateEv(e) || (isHarnessShipEv(e) && (e._durMs == null || e._durMs >= gateMinSec * 1000));
    // C2: sesión que crea PR tiene un `gh pr create` permitido o un `harness-ship.mjs` con `ok=true` (o sin post en v1).
    const isPrCreateEv = (e) =>
      e._kind === "shell" &&
      !e._block &&
      ((e._segs || []).some((x) => x === "gh pr create") ||
        (isHarnessShipEv(e) && (e._ok === true || (e._ok === null && !hasAnyPost))));
    const gateUpperBound = shell.some((e) => isHarnessShipEv(e) && e._durMs == null);

    const segTest = (fn) => (e) => (e._segs || []).some(fn);
    const classes = [
      ["harness-gate.sh", isHarnessGateEv],
      ["harness-ship.mjs", isHarnessShipEv],
      ["gate (harness-gate + harness-ship)", isGateRunEv],
      ["harness-learn.sh", segTest((x) => /harness-learn/.test(x))],
      ["npm test (suite completa)", segTest((x) => /^(npm|pnpm|yarn) (test|run test)$/.test(x))],
      ["npm test <archivo>", segTest((x) => /^(npm|pnpm|yarn) (test|run test\S*) <archivo>$/.test(x))],
      ["npx vitest (suite completa)", segTest((x) => x === "npx vitest (suite completa)")],
      ["npx vitest <archivo>", segTest((x) => x === "npx vitest <archivo>")],
      ["typecheck", segTest((x) => /^(npm|pnpm|yarn) run (typecheck|type-check)/.test(x) || x === "npx tsc")],
      ["lint", segTest((x) => /^(npm|pnpm|yarn) run lint/.test(x) || x === "npx eslint")],
      ["build", segTest((x) => /^(npm|pnpm|yarn) run build/.test(x) || x === "npx next build")],
      ["e2e/playwright", segTest((x) => /^npx playwright/.test(x) || /run (e2e|test:e2e)/.test(x))],
      ["gh pr create", segTest((x) => x === "gh pr create")],
      ["creación de PR (gh pr create + harness-ship)", isPrCreateEv],
    ];
    const hasDur = official.durations.pairedCount > 0;
    const rows = [];
    const jr = {};
    for (const [name, test] of classes) {
      const ev = shell.filter(test);
      if (!ev.length) {
        rows.push(hasDur ? [name, 0, 0, "–", "–", "–", "–", "–", "–", "–", 0] : [name, 0, 0, "–", "–", "–", "–", "–", "–", 0]);
        continue;
      }
      const per = new Map();
      for (const e of ev) inc(per, e.session);
      const ps = stats([...per.values()]);
      const g = stats(ev.filter(usable).map((e) => e._gap));
      const d = stats(ev.filter((e) => e._durMs != null).map((e) => e._durMs));
      const blocked = ev.filter((e) => e._block).length;
      rows.push(
        hasDur
          ? [name, ev.length, per.size, r1(ps.p50), r1(ps.p90), ps.max, sec(d.p50), sec(g.p50), sec(g.p90), hrs(g.sum), blocked]
          : [name, ev.length, per.size, r1(ps.p50), r1(ps.p90), ps.max, sec(g.p50), sec(g.p90), hrs(g.sum), blocked],
      );
      jr[name] = { calls: ev.length, sessions: per.size, perSession: ps, gapMs: g, durationMs: d, blocked };
    }
    T(
      hasDur
        ? ["acción", "llamadas", "sesiones", "por sesión p50", "p90", "máx", "dur p50 (s)", "hueco p50 (s)", "p90 (s)", "total (h)", "bloqueadas"]
        : ["acción", "llamadas", "sesiones", "por sesión p50", "p90", "máx", "hueco p50 (s)", "p90 (s)", "total (h)", "bloqueadas"],
      rows,
    );

    // C2: corridas del gate por sesión que crea PR (`gh pr create` permitido o `harness-ship.mjs` con `ok=true`)
    const prSessions = S.filter((s) => s.actions.some(isPrCreateEv));
    const gateCountsInPr = prSessions.map((s) => s.actions.filter(isGateRunEv).length);
    const gatePerPrSession = stats(gateCountsInPr);
    const boundNote = gateUpperBound
      ? "cota superior: hay llamadas `harness-ship.mjs` sin duración medida"
      : `\`harness-ship.mjs\` cuenta como gate solo si duró ≥ ${gateMinSec} s`;
    P(
      "",
      `- Sesiones que crean PR (\`gh pr create\` permitido o \`harness-ship.mjs\` con \`ok=true\`): **${prSessions.length}** · corridas del gate en esas sesiones: ${gatePerPrSession.sum} (p50 **${r1(gatePerPrSession.p50)}**, p90 ${r1(gatePerPrSession.p90)}, máx ${gatePerPrSession.max ?? "–"}; ${boundNote}).`,
      "_El hueco después de un gate o de una suite completa aproxima su duración (más el razonamiento siguiente). Si es mayor al umbral de inactividad, no se cuenta._",
    );
    // Ships: invocaciones reales de harness-ship (también embebidas); pares = intentos permitidos con post.
    const shipEv = shell.filter((e) => isShipCmd(e._cmd));
    const ships = {
      attempts: shipEv.length,
      blocked: shipEv.filter((e) => e._block).length,
      pairs: shipEv.filter((e) => !e._block && pairByPreIdx.has(e._i)).length,
      embedded: shipEv.filter((e) => e._sig !== "node harness-ship.mjs").length,
      sessions: new Set(shipEv.map((e) => e.session)).size,
    };
    P(
      `- Ships (\`node harness-ship.mjs\` real, sin \`--help\`, también embebido en cadenas o PowerShell): **${ships.pairs}** pares pre/post · ${ships.attempts} intentos · ${ships.blocked} bloqueados · ${ships.embedded} embebidos (otra firma principal) · ${ships.sessions} sesiones.`,
    );
    jr._ships = ships;

    // v2.2: capas del gate según los sellos (`layers_ms` de `.harness/complete.json` en los worktrees del clon).
    const sealLayers = summarizeSealLayers(options.seals, { since, until });
    if (sealLayers.seals > 0) {
      P("", `Capas del gate según ${sealLayers.seals} sellos (\`layers_ms\` de \`.harness/complete.json\`, worktrees del clon):`, "");
      const layerRows = Object.entries(sealLayers.layers).sort((a, b) => b[1].sum - a[1].sum);
      const totalSum = sealLayers.total.sum || layerRows.reduce((a, [, s]) => a + s.sum, 0);
      T(
        ["capa", "sellos", "p50 (s)", "p90 (s)", "máx (s)", "total (min)", "% del gate"],
        [
          ...layerRows.map(([k, s]) => [k, s.n, sec(s.p50), sec(s.p90), sec(s.max), mins(s.sum), pc(s.sum, totalSum)]),
          ["(gate completo)", sealLayers.total.n, sec(sealLayers.total.p50), sec(sealLayers.total.p90), sec(sealLayers.total.max), mins(sealLayers.total.sum), "100%"],
        ],
      );
    } else {
      P("", "- Capas del gate: no hay sellos con `layers_ms` en la ventana.");
    }
    jr._sealLayers = sealLayers;
    jr._prCreatingSessions = {
      sessions: prSessions.length,
      gateRuns: gatePerPrSession,
      gateMinSec,
      upperBound: gateUpperBound,
    };
    // GOZS-1302 (L-003B): verificación completa = gate (harness-gate / harness-ship con gate) o suite completa
    // (npm test / npx vitest sin filtro). Sesiones con >= 3 sobre las sesiones con al menos una, por runtime.
    const isFullVerificationEv = (e) =>
      !e._block &&
      (isGateRunEv(e) ||
        (e._segs || []).some((x) => /^(npm|pnpm|yarn) (test|run test)$/.test(x) || x === "npx vitest (suite completa)"));
    const fullVerif = (list) => {
      const counts = list.map((s) => s.actions.filter(isFullVerificationEv).length).filter((n) => n > 0);
      const ge3 = counts.filter((n) => n >= 3).length;
      return { sessions: counts.length, ge3, ge3Pct: counts.length ? Math.round((ge3 / counts.length) * 1000) / 10 : null };
    };
    const fullVerifByRuntime = {};
    for (const rt of [...new Set(S.map((s) => s.runtime).filter(Boolean))].sort()) {
      fullVerifByRuntime[rt] = fullVerif(S.filter((s) => s.runtime === rt));
    }
    jr.fullVerifications = { ...fullVerif(S), byRuntime: fullVerifByRuntime };
    P(
      `- Sesiones con 3 o más verificaciones completas (gate o suite completa): **${jr.fullVerifications.ge3}** de ${jr.fullVerifications.sessions} con al menos una (${jr.fullVerifications.ge3Pct ?? "–"} %).`,
    );
    J.gate = jr;
  });

  // 12. Multica y gh
  section("multica-gh", () => {
    H("12. Multica y gh");
    const ev = shell.filter((e) => e._fam === "multica" || e._fam === "gh");
    const sig = new Map();
    const sigS = new Map();
    const dups = new Map();
    for (const s of S) {
      const last = new Map();
      for (const e of s.actions) {
        if (e._kind !== "shell" || (e._fam !== "multica" && e._fam !== "gh") || e._block) continue;
        const lt = last.get(e._cmd);
        if (lt != null && e._t - lt <= DUP_WINDOW_MS) inc(dups, e._sig);
        last.set(e._cmd, e._t);
      }
    }
    for (const e of ev) {
      inc(sig, e._sig);
      addSet(sigS, e._sig, e.session);
    }
    const sg = new Map();
    for (const e of ev) if (usable(e)) addTo(sg, e._sig, e._gap);

    const isPrQuerySig = (s) =>
      s === "gh pr view" ||
      s === "gh pr list" ||
      s === "gh pr checks" ||
      s === "gh pr diff" ||
      s === "gh api" ||
      s === "node harness-pr-status.mjs" ||
      s === "node harness-pr-status.mjs --wait-checks";
    const isChecksSig = (s) =>
      s === "gh pr checks" || s === "gh run view" || s === "node harness-pr-status.mjs --wait-checks";

    const multicaEv = shell.filter((e) => e._fam === "multica");
    const agentListEv = multicaEv.filter(
      (e) =>
        e._sig === "multica agent list" ||
        e._sig === "node multica-ctx.mjs --agents" ||
        (/^multica agent\b/.test(e._sig) && /\blist\b/.test(e._cmd)),
    );
    const prQueryEv = ev.filter((e) => isPrQuerySig(e._sig));
    const checksEv = ev.filter((e) => isChecksSig(e._sig));
    let checksRepeated10m = 0;
    for (const [k, v] of dups.entries()) {
      if (isChecksSig(k)) checksRepeated10m += v;
    }
    const multicaPerSess = sessions.size > 0 ? Math.round((multicaEv.length / sessions.size) * 100) / 100 : 0;
    const prQueryPerSess = sessions.size > 0 ? Math.round((prQueryEv.length / sessions.size) * 100) / 100 : 0;

    // L-003 §12: desglose reproducible de Multica (read/write/help/other) por subcomando y runtime,
    // secuencias {issue get, comment list, children} (ahorro potencial de multica-ctx),
    // e invocaciones embebidas en bloques PowerShell multi-sentencia.
    const byCategory = { read: 0, write: 0, help: 0, other: 0 };
    const byCategoryAndRuntime = { read: {}, write: {}, help: {}, other: {} };
    const multicaByRuntime = {};
    const subMap = new Map();
    const sessContextReads = new Map(); // session -> { runtime, kinds: Set, count: number }

    for (const e of multicaEv) {
      const rt = e.runtime || "unknown";
      const { category, subcommand } = classifyMulticaCall(e._sig, e._cmd);
      byCategory[category]++;
      byCategoryAndRuntime[category][rt] = (byCategoryAndRuntime[category][rt] || 0) + 1;
      multicaByRuntime[rt] = (multicaByRuntime[rt] || 0) + 1;

      const subKey = `${category}\u0000${subcommand}`;
      let rec = subMap.get(subKey);
      if (!rec) {
        rec = { category, subcommand, total: 0, byRuntime: {} };
        subMap.set(subKey, rec);
      }
      rec.total++;
      rec.byRuntime[rt] = (rec.byRuntime[rt] || 0) + 1;

      const sid = e.session || "unknown";
      let sc = sessContextReads.get(sid);
      if (!sc) {
        sc = { runtime: rt, kinds: new Set(), count: 0 };
        sessContextReads.set(sid, sc);
      }
      if (category === "read") {
        if (subcommand === "multica issue get") {
          sc.kinds.add("get");
          sc.count++;
        } else if (subcommand === "multica issue comment list") {
          sc.kinds.add("comment_list");
          sc.count++;
        } else if (subcommand === "multica issue children") {
          sc.kinds.add("children");
          sc.count++;
        }
      }
    }

    const subEntries = [...subMap.values()].sort((a, b) => b.total - a.total || a.subcommand.localeCompare(b.subcommand));
    const bySubcommand = Object.fromEntries(
      subEntries.map((r) => [
        r.category === "help" ? `${r.subcommand} (--help)` : r.subcommand,
        { category: r.category, total: r.total, byRuntime: r.byRuntime },
      ]),
    );

    const ctxSeqByRt = new Map();
    const ensureCtxSeq = (rt) => {
      let o = ctxSeqByRt.get(rt);
      if (!o) {
        o = { sessionsWithMultica: 0, with2Plus: 0, withAll3: 0, estimatedSavedCalls: 0 };
        ctxSeqByRt.set(rt, o);
      }
      return o;
    };
    const ctxAll = ensureCtxSeq("(todas)");
    for (const sc of sessContextReads.values()) {
      const r = ensureCtxSeq(sc.runtime);
      r.sessionsWithMultica++;
      ctxAll.sessionsWithMultica++;
      if (sc.kinds.size >= 2) {
        r.with2Plus++;
        ctxAll.with2Plus++;
        const saved = Math.max(0, sc.count - 1);
        r.estimatedSavedCalls += saved;
        ctxAll.estimatedSavedCalls += saved;
      }
      if (sc.kinds.size === 3) {
        r.withAll3++;
        ctxAll.withAll3++;
      }
    }
    const pct1 = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);
    const contextSequences = Object.fromEntries(
      [...ctxSeqByRt.entries()].map(([rt, o]) => [
        rt,
        {
          sessionsWithMultica: o.sessionsWithMultica,
          with2Plus: o.with2Plus,
          with2PlusPct: pct1(o.with2Plus, o.sessionsWithMultica),
          withAll3: o.withAll3,
          withAll3Pct: pct1(o.withAll3, o.sessionsWithMultica),
          estimatedSavedCalls: o.estimatedSavedCalls,
        },
      ]),
    );

    // Trazabilidad de invocaciones Multica embebidas en bloques multi-sentencia (p. ej. PowerShell)
    const embeddedMulticaEv = shell.filter(
      (e) =>
        e._fam !== "multica" &&
        ((e._segs || []).some((s) => family(s) === "multica") ||
          /(?:&\s*["']?\$env:MULTICA_CLI_PATH["']?|(?<![\w-])\$MULTICA_CLI_PATH\b|\bmultica-(?:ctx|post)(?:\.mjs)?\b)/i.test(
            e._cmd,
          )),
    );
    const embeddedByRt = new Map();
    const embeddedOuterSig = new Map();
    const embeddedSessions = new Set();
    let embeddedMultiStmt = 0;
    for (const e of embeddedMulticaEv) {
      inc(embeddedByRt, e.runtime || "unknown");
      inc(embeddedOuterSig, e._sig);
      embeddedSessions.add(e.session || "unknown");
      if (e._chain > 1 || /[;\n]/.test(e._cmd)) embeddedMultiStmt++;
    }
    const embeddedInShell = {
      total: embeddedMulticaEv.length,
      multiStatement: embeddedMultiStmt,
      sessions: embeddedSessions.size,
      byRuntime: Object.fromEntries(embeddedByRt),
      byOuterSig: Object.fromEntries(top(embeddedOuterSig, 20)),
    };

    const multicaBreakdown = {
      total: multicaEv.length,
      byCategory,
      byCategoryAndRuntime,
      byRuntime: multicaByRuntime,
      bySubcommand,
      contextSequences,
      embeddedInShell,
    };

    const fmtCatRt = (cat) =>
      Object.entries(byCategoryAndRuntime[cat])
        .sort((a, b) => b[1] - a[1])
        .map(([rt, n]) => `${rt}: ${n} (${pc(n, byCategory[cat])})`)
        .join(", ") || "0";

    P(
      `- Llamadas a Multica (CLI + \`multica-ctx\`/\`multica-post\`): **${multicaEv.length}** (${multicaPerSess}/sesión) · \`multica agent list\`: **${agentListEv.length}** en ${new Set(agentListEv.map((e) => e.session)).size} sesiones.`,
      `- Desglose Multica: **Lecturas ${byCategory.read}** (${fmtCatRt("read")}) · **Escrituras ${byCategory.write}** (${fmtCatRt("write")}) · **\`--help\` ${byCategory.help}** (${fmtCatRt("help")}) · **Otros ${byCategory.other}** (${fmtCatRt("other")}).`,
      `- Invocaciones Multica embebidas en bloques multi-sentencia / PowerShell (\`_fam !== "multica"\`): **${embeddedInShell.total}** (multi-sentencia: ${embeddedInShell.multiStatement}, sesiones: ${embeddedInShell.sessions}).`,
      `- Consultas sobre PRs (\`gh pr view/list/checks/diff\`, \`gh api\`, \`harness-pr-status\`): **${prQueryEv.length}** (${prQueryPerSess}/sesión).`,
      `- Consultas de checks (\`gh pr checks\`, \`gh run view\`, \`harness-pr-status --wait-checks\`): **${checksEv.length}** · repetidas en < 10 min: **${checksRepeated10m}**.`,
      "",
    );
    T(
      ["firma", "llamadas", "sesiones", "repetidas en < 10 min", "hueco p50 (s)"],
      top(sig, topN).map(([k, v]) => [k, v, sigS.get(k).size, dups.get(k) || 0, sec(stats(sg.get(k) || []).p50)]),
    );
    if (subEntries.length > 0) {
      P("", "Desglose Multica por categoría, subcomando y runtime:", "");
      T(
        ["categoría", "subcomando", "total", "antigravity", "claude-code"],
        subEntries
          .slice(0, topN)
          .map((r) => [
            r.category,
            r.category === "help" ? `${r.subcommand} (--help)` : r.subcommand,
            r.total,
            r.byRuntime.antigravity || 0,
            r.byRuntime["claude-code"] || 0,
          ]),
      );
      P("", "Secuencias `{issue get, comment list, children}` por sesión (ahorro potencial de `multica-ctx`):", "");
      T(
        ["runtime", "sesiones con Multica", "≥ 2/3", "% ≥ 2/3", "3/3", "% 3/3", "llamadas ahorrables"],
        Object.entries(contextSequences).map(([rt, o]) => [
          rt,
          o.sessionsWithMultica,
          o.with2Plus,
          `${o.with2PlusPct.toFixed(1)}%`,
          o.withAll3,
          `${o.withAll3Pct.toFixed(1)}%`,
          o.estimatedSavedCalls,
        ]),
      );
    }
    J.multicaGh = {
      signatures: Object.fromEntries(top(sig, JSON_TOP)),
      repeatedWithin10m: Object.fromEntries(top(dups, JSON_TOP)),
      multicaTotal: multicaEv.length,
      multicaPerSession: multicaPerSess,
      multicaAgentList: {
        calls: agentListEv.length,
        sessions: new Set(agentListEv.map((e) => e.session)).size,
      },
      multicaBreakdown,
      prQueries: {
        total: prQueryEv.length,
        perSession: prQueryPerSess,
      },
      checksQueries: {
        total: checksEv.length,
        repeatedWithin10m: checksRepeated10m,
      },
    };
  });

  // 13. Parámetros
  section("parametros", () => {
    H("13. Datos para calibrar parámetros del harness");
    const pairsPerRule = [];
    for (const R of ruleData.values()) pairsPerRule.push(...R.perSession.values());
    const dist = [
      ["1", (c) => c === 1],
      ["2", (c) => c === 2],
      ["3", (c) => c === 3],
      ["4–5", (c) => c >= 4 && c <= 5],
      ["6+", (c) => c >= 6],
    ];
    P("Bloqueos de la misma regla por sesión (para el umbral de `repeatedBlockSessions`, hoy >= 3, y el disparador de PPC, hoy >= 2):", "");
    T(["bloqueos de la misma regla en una sesión", "pares (sesión, regla)"], dist.map(([k, fn]) => [k, pairsPerRule.filter(fn).length]));
    const trunc = shell.filter((e) => e._trunc).length;
    const truncChained = shell.filter((e) => e._trunc && e._chain > 1).length;
    P(
      "",
      `- \`CMD_MAX\` (${effectiveCmdMax}): ${pc(trunc, shell.length)} de los comandos de shell se truncan (${truncChained} son encadenados).`,
      "- El umbral de `read.oversize` está simulado en la sección 9b. El umbral de inactividad, en la sección 8. La ventana de repetición, en la sección 6.",
    );
    if (datasetHasV2) {
      const allowedActions = actions.filter((e) => !e._block).length;
      P(
        `- Cobertura de fidelidad L-002: ${pc(official.durations.pairedCount, allowedActions)} de acciones permitidas con duración medida, ${actions.filter((e) => e._kind === "search").length} búsquedas nativas (\`kind: "search"\`).`,
      );
    } else {
      P(
        "- Ventana legacy (L-001): sin campos de fidelidad `01+02` (`id`, `ok`, `bounded`, `cwd`, `kind: \"search\"`).",
      );
    }
    J.parameters = {
      sameRulePerSession: Object.fromEntries(dist.map(([k, fn]) => [k, pairsPerRule.filter(fn).length])),
      cmdMax: effectiveCmdMax,
      truncatedShell: trunc,
      truncatedChained: truncChained,
    };
  });

  // 14. Adopción de intervenciones (C7)
  section("adopcion", () => {
    H("14. Adopción de intervenciones");
    const pctNum = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);

    // 1. % de sesiones que empiezan con harness-context
    const isContextEv = (e) => e && e._kind === "shell" && (e._segs || []).some((x) => /harness-context/.test(x));
    const startsWithContext = S.filter((s) => isContextEv(s.actions[0])).length;
    const anyContext = S.filter((s) => s.actions.some(isContextEv)).length;

    // 2. % de sesiones que crean PR con harness-ship vs gh pr create
    const hasAnyPost = postCount > 0;
    const isShipPrEv = (e) =>
      e._kind === "shell" &&
      !e._block &&
      (e._segs || []).some((x) => /harness-ship/.test(x)) &&
      (e._ok === true || (e._ok === null && !hasAnyPost));
    const isGhPrEv = (e) => e._kind === "shell" && !e._block && (e._segs || []).some((x) => x === "gh pr create");
    const shipPrSess = S.filter((s) => s.actions.some(isShipPrEv)).length;
    const ghPrSess = S.filter((s) => s.actions.some(isGhPrEv)).length;
    const totalPrSess = S.filter((s) => s.actions.some((e) => isShipPrEv(e) || isGhPrEv(e))).length;

    // 3. Parte de las llamadas a Multica que pasa por multica-ctx / multica-post
    const multicaAll = shell.filter((e) => e._fam === "multica");
    const multicaHelpers = multicaAll.filter((e) => /\bmultica-(?:ctx|post)(?:\.mjs)?\b/.test(e._sig)).length;
    const multicaRaw = multicaAll.length - multicaHelpers;

    // 4. Parte de las consultas de PR que pasa por harness-pr-status
    const isPrQuerySig = (s) =>
      s === "gh pr view" ||
      s === "gh pr list" ||
      s === "gh pr checks" ||
      s === "gh pr diff" ||
      s === "gh api" ||
      s === "node harness-pr-status.mjs" ||
      s === "node harness-pr-status.mjs --wait-checks";
    const prQueryAll = shell.filter((e) => isPrQuerySig(e._sig));
    const prStatusHelpers = prQueryAll.filter((e) => /harness-pr-status/.test(e._sig)).length;
    const prStatusRaw = prQueryAll.length - prStatusHelpers;

    // 5. Claude Code: Read / Grep / Glob contra lecturas por Bash
    const ccActions = actions.filter((e) => (e.runtime || "") === "claude-code");
    const ccNativeRead = ccActions.filter((e) => e._kind === "read" || e._kind === "read_many").length;
    const ccNativeSearch = ccActions.filter((e) => e._kind === "search").length;
    const ccNativeTotal = ccNativeRead + ccNativeSearch;
    const ccBashPrimary = J.shell?.bashReads?.primary?.total ?? 0;
    const ccBashAll = J.shell?.bashReads?.total ?? 0;

    const adoption = {
      harnessContext: {
        startsCount: startsWithContext,
        anyCount: anyContext,
        totalSessions: S.length,
        startsPct: pctNum(startsWithContext, S.length),
        anyPct: pctNum(anyContext, S.length),
      },
      prCreation: {
        withShip: shipPrSess,
        withGhPrCreate: ghPrSess,
        totalSessions: totalPrSess,
        shipPct: pctNum(shipPrSess, totalPrSess),
      },
      multicaHelpers: {
        helperCalls: multicaHelpers,
        rawCliCalls: multicaRaw,
        totalCalls: multicaAll.length,
        helperPct: pctNum(multicaHelpers, multicaAll.length),
      },
      prStatusHelper: {
        helperCalls: prStatusHelpers,
        rawGhCalls: prStatusRaw,
        totalCalls: prQueryAll.length,
        helperPct: pctNum(prStatusHelpers, prQueryAll.length),
      },
      claudeCodeNativeVsBash: {
        nativeRead: ccNativeRead,
        nativeSearch: ccNativeSearch,
        nativeTotal: ccNativeTotal,
        bashReadsPrimary: ccBashPrimary,
        bashReadsAll: ccBashAll,
        nativeSharePct: pctNum(ccNativeTotal, ccNativeTotal + ccBashPrimary),
        nativeShareAllPct: pctNum(ccNativeTotal, ccNativeTotal + ccBashAll),
      },
    };

    T(
      ["intervención", "adoptado", "total / alternativa", "% adopción"],
      [
        ["Sesiones que empiezan con `harness-context`", `${startsWithContext} (en cualquier paso: ${anyContext})`, S.length, `${adoption.harnessContext.startsPct.toFixed(1)}%`],
        ["Sesiones que crean PR con `harness-ship` vs `gh pr create`", shipPrSess, `${totalPrSess} (\`gh pr create\`: ${ghPrSess})`, `${adoption.prCreation.shipPct.toFixed(1)}%`],
        ["Llamadas Multica vía `multica-ctx`/`multica-post`", multicaHelpers, `${multicaAll.length} (CLI directo: ${multicaRaw})`, `${adoption.multicaHelpers.helperPct.toFixed(1)}%`],
        ["Consultas de PR vía `harness-pr-status`", prStatusHelpers, `${prQueryAll.length} (\`gh\` directo: ${prStatusRaw})`, `${adoption.prStatusHelper.helperPct.toFixed(1)}%`],
        ["Claude Code: `Read`/`Grep`/`Glob` vs Bash (`grep`/`sed -n`/`cat`)", `${ccNativeTotal} (${ccNativeRead} Read + ${ccNativeSearch} Search)`, `${ccNativeTotal + ccBashPrimary} (Bash: ${ccBashPrimary}, +sec: ${ccBashAll})`, `${adoption.claudeCodeNativeVsBash.nativeSharePct.toFixed(1)}%`],
      ],
    );
    J.adoption = adoption;
  });

  // 15. Reglas en modo observe (solo lectura: no altera bloqueos ni otras métricas)
  section("observe", () => {
    const hits = observeHits(events);
    J.observe = { total: hits.length, byRule: {}, byRuntime: {}, bySession: {}, sample: [] };
    if (!hits.length) return;
    H(`15. Reglas en modo \`observe\` (${hits.length} hits)`);
    const byRule = new Map();
    const byRuntime = new Map();
    const bySession = new Map();
    for (const h of hits) {
      let r = byRule.get(h.rule);
      if (!r) {
        r = { hits: 0, sessions: new Set(), runtimes: new Map(), shadowed: 0, impact: new Set(), impactSessions: new Set() };
        byRule.set(h.rule, r);
      }
      r.hits++;
      r.sessions.add(h.session);
      inc(r.runtimes, h.runtime);
      if (h.decision !== "observe") r.shadowed++;
      // v2.2 «impacto si se promueve»: llamadas (pre) que pasarían a bloquearse. Dedupe de enforce: una llamada que
      // otra regla ya bloqueó no suma; la misma llamada se cuenta una vez por regla (clave sesión + id o índice).
      if (h.phase !== "post" && h.phase !== "result" && h.decision !== "block") {
        r.impact.add(h.key);
        r.impactSessions.add(h.session);
      }
      inc(byRuntime, h.runtime);
      inc(bySession, h.session);
    }
    T(
      ["regla", "hits", "sesiones", "por runtime", "con otra regla que actuó", "impacto si se promueve", "sesiones afectadas", "bloqueos nuevos/sesión"],
      [...byRule]
        .sort((a, b) => b[1].hits - a[1].hits)
        .map(([k, r]) => [
          k,
          r.hits,
          r.sessions.size,
          top(r.runtimes, 6).map(([t, v]) => `${t} ×${v}`).join(", "),
          r.shadowed,
          r.impact.size,
          r.impactSessions.size,
          sessions.size ? r1(r.impact.size / sessions.size) : "–",
        ]),
    );
    P("", "_«Impacto si se promueve»: llamadas `pre` que la regla bloquearía en `enforce`, sin contar las que otra regla ya bloqueó (dedupe de enforce). «bloqueos nuevos/sesión» divide por todas las sesiones de la ventana._");
    P("", `Sesiones con hits: ${bySession.size} · muestra QA exportada: ${Math.min(100, hits.length)} hits (\`observe-sample.jsonl\`).`);
    J.observe.byRule = Object.fromEntries(
      [...byRule].map(([k, r]) => [
        k,
        {
          hits: r.hits,
          sessions: r.sessions.size,
          byRuntime: Object.fromEntries(r.runtimes),
          shadowed: r.shadowed,
          impactIfPromoted: { blocks: r.impact.size, sessions: r.impactSessions.size },
        },
      ]),
    );
    J.observe.byRuntime = Object.fromEntries(byRuntime);
    J.observe.bySession = Object.fromEntries(top(bySession, JSON_TOP));
    J.observe.sample = observeSample(hits, 100).map(({ key: _key, ...h }) => ({ ...h, cmd: examples ? maskText(h.cmd, root) : "(oculto)" }));
  });

  // 16–25. Telemetría v5: lo que antes se recalculaba a mano (tokens, corridas, gate por tipo, fricción).
  section("telemetría v5", () => {
    const v5 = analyzeV5(raw, { since, until, top: topN, gateRuns: options.gateRuns, shipRuns: options.shipRuns });
    md.push(...v5.md);
    Object.assign(J, v5.json);
    if (v5.errors.length) (J.errors ||= []).push(...v5.errors);
  });

  return {
    markdown: `${md.join("\n")}\n`,
    json: J,
    crossCheck,
  };
}

// ───────────────────────────── telemetría v5 (secciones 16–25) ─────────────────────────────

const TOK_FIELDS = ["in", "out", "cr", "cw", "api"];
/** Tramos de llamadas API acumuladas de la sesión: [clave JSON, etiqueta, tope inclusivo]. */
const CTX_BUCKETS = [
  ["1-20", "1–20", 20],
  ["21-50", "21–50", 50],
  ["51-100", "51–100", 100],
  ["101-150", "101–150", 150],
  ["150+", "más de 150", Infinity],
];
/** Una sesión cuya primera foto de `tok` en la ventana trae más llamadas que esto ya venía empezada. */
const SESSION_STARTED_API = 4;
const BLOAT_RULE = "remediate.session-bloat";
const RUN_ORDINALS = ["1", "2", "3", "4", "5+"];
const WAKE_MODES = ["until", "every", "cron", "at", "event"];
const BIG_SESSION_TIERS = [
  ["ge10m", 10e6],
  ["ge20m", 20e6],
];
const SEGMENT_SPLIT_RE = /&&|\|\||[;|\n]/;
const KIT_SCRIPT_RE = /((?:[^\s"'`()=]*[\\/])?harness-[a-z0-9-]+\.(?:mjs|cjs|js|sh|ps1))(?![\w.-])/gi;
const KIT_INTERPRETER_RE = /(?:^|[\s"'`(=])(?:node|bash|sh|zsh|pwsh|powershell(?:\.exe)?|tsx|source|\.|&)\s+(?:-\S+\s+)*["']?$/i;
const KIT_COMMAND_POS_RE = /^(?:\s*(?:[A-Za-z_]\w*=\S*|do|then|else|if|while|until|time|!)(?=\s))*[\s($"'`]*$/i;
const HELP_FLAG_RE = /(?:^|\s)(?:--help|-h)(?=$|[\s"'`)])/;

/** `harness-kit/core/scripts/harness-pr-status.mjs` → `harness-pr-status` (igual para el campo v5 `scripts`). */
function kitScriptName(s) {
  const base = String(s || "").trim().replace(/\\/g, "/").split("/").pop() || "";
  return base.replace(/\.(?:mjs|cjs|js|sh|ps1)$/i, "");
}

/**
 * Scripts del kit que un comando invoca en CUALQUIER tramo (`&&`, `||`, `;`, `|`, salto de línea), no solo en
 * la firma principal. Cuenta el script en posición de comando o detrás de un intérprete; una mención dentro de
 * otro comando (`git commit -m "… harness-ship.mjs"`) no es una invocación.
 * @returns {{ name: string, help: boolean }[]}
 */
export function kitScriptInvocations(cmd) {
  const out = [];
  for (const seg of String(cmd || "").split(SEGMENT_SPLIT_RE)) {
    KIT_SCRIPT_RE.lastIndex = 0;
    let m;
    while ((m = KIT_SCRIPT_RE.exec(seg))) {
      const before = seg.slice(0, m.index);
      if (!KIT_INTERPRETER_RE.test(before) && !KIT_COMMAND_POS_RE.test(before)) continue;
      out.push({ name: kitScriptName(m[1]), help: HELP_FLAG_RE.test(seg.slice(m.index + m[0].length)) });
    }
  }
  return out;
}

/** Modo de un wakeup creado, derivado del texto cuando el evento no trae `wake` (v4). */
function wakeModesFromCmd(cmd) {
  const out = [];
  for (const seg of String(cmd || "").split(SEGMENT_SPLIT_RE)) {
    if (!/\bwakeup\s+create\b/.test(seg)) continue;
    if (/\s--until-[a-z]/.test(seg)) out.push("until");
    else if (/\s--every\b/.test(seg)) out.push("every");
    else if (/\s--cron\b/.test(seg)) out.push("cron");
    else if (/\s--kind[=\s]+["']?at\b|\s--after\b|\s--at\b/.test(seg)) out.push("at");
    else if (/\s--event\b/.test(seg)) out.push("event");
    else out.push("(otro)");
  }
  return out;
}

const zeroTok = () => ({ in: 0, out: 0, cr: 0, cw: 0, api: 0 });
const tokTotal = (t) => t.in + t.out + t.cr + t.cw;
const pctNum = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
const mill = (n) => (n == null ? "–" : `${r1(n / 1e6)} M`);
const kilo = (n) => (n == null ? "–" : `${r1(n / 1000)} K`);

function tokSnap(e) {
  const t = e?.tok;
  if (!t || typeof t !== "object" || !Number.isFinite(t.api)) return null;
  const n = (v) => (Number.isFinite(v) ? v : 0);
  return {
    in: n(t.in),
    out: n(t.out),
    cr: n(t.cr),
    cw: n(t.cw),
    api: t.api,
    ctx: Number.isFinite(t.ctx) ? t.ctx : null,
    ctx0: Number.isFinite(t.ctx0) ? t.ctx0 : null,
  };
}

/** Lo que sumó la sesión entre dos fotos acumuladas; si el contador retrocede (transcript nuevo), la foto entera. */
function tokDelta(cur, prev) {
  const d = zeroTok();
  const reset = cur.api < prev.api;
  for (const f of TOK_FIELDS) d[f] = reset ? cur[f] : Math.max(0, cur[f] - prev[f]);
  return d;
}

/**
 * Sesiones con sus eventos en la ventana (todas las fases) y sus tokens ya recortados a la ventana.
 * `steps`: una entrada por foto de `tok` dentro de la ventana, con lo que sumó desde la foto anterior.
 */
function v5Sessions(raw, sinceMs, untilMs) {
  const map = new Map();
  raw.forEach((e, i) => {
    if (isExcludedEvent(e)) return;
    const id = e.session || "unknown";
    let s = map.get(id);
    if (!s) map.set(id, (s = { id, all: [] }));
    s.all.push({ e, i, t: Date.parse(e.ts) });
  });
  const bounded = sinceMs !== null || untilMs !== null;
  const known = (v) => (v != null && v !== "" && v !== "unknown" ? String(v) : null);
  for (const s of map.values()) {
    s.all.sort((a, b) => (Number.isFinite(a.t) ? a.t : 0) - (Number.isFinite(b.t) ? b.t : 0) || a.i - b.i);
    s.all.forEach((x, o) => {
      x.o = o;
      x.w = !bounded || (Number.isFinite(x.t) && (sinceMs === null || x.t >= sinceMs) && (untilMs === null || x.t < untilMs));
    });
    s.win = s.all.filter((x) => x.w);
    const first = (list, key) => {
      for (const x of list) {
        const v = known(x.e[key]);
        if (v) return v;
      }
      return null;
    };
    s.agent = first(s.all, "agent");
    s.model = first(s.all, "model");
    s.issue = first(s.win, "issue") || first(s.all, "issue");

    // Corridas del orquestador: `run` es por evento; un evento sin `run` hereda la última corrida vista.
    s.runs = [];
    let curRun = null;
    for (const x of s.win) {
      const run = known(x.e.run);
      if (run) {
        curRun = run;
        if (!s.runs.includes(run)) s.runs.push(run);
      }
      x.run = curRun;
    }

    s.steps = [];
    s.tokWin = zeroTok();
    s.tokBefore = zeroTok();
    s.hasTok = false;
    s.ctx0 = null;
    s.ctx0Derived = false;
    let pre = null;
    let prev = null;
    let firstSnap = null;
    for (const x of s.all) {
      const snap = tokSnap(x.e);
      if (!snap) continue;
      if (!firstSnap) firstSnap = snap;
      if (s.ctx0 == null && snap.ctx0 != null) s.ctx0 = snap.ctx0;
      if (!x.w) {
        if (!s.hasTok) pre = prev = snap;
        continue;
      }
      let d;
      if (!s.hasTok) {
        s.hasTok = true;
        if (pre) {
          d = tokDelta(snap, pre);
          if (snap.api >= pre.api) s.tokBefore = { in: pre.in, out: pre.out, cr: pre.cr, cw: pre.cw, api: pre.api };
        } else if (snap.api > SESSION_STARTED_API) {
          d = zeroTok();
          s.tokBefore = { in: snap.in, out: snap.out, cr: snap.cr, cw: snap.cw, api: snap.api };
        } else {
          d = tokDelta(snap, zeroTok());
        }
      } else {
        d = tokDelta(snap, prev);
      }
      for (const f of TOK_FIELDS) s.tokWin[f] += d[f];
      s.steps.push({ x, d, snap });
      prev = snap;
    }
    s.adjusted = TOK_FIELDS.some((f) => s.tokBefore[f] > 0);
    if (s.ctx0 == null && firstSnap && firstSnap.api >= 1 && firstSnap.api <= SESSION_STARTED_API) {
      s.ctx0 = (firstSnap.cr + firstSnap.cw) / firstSnap.api;
      s.ctx0Derived = true;
    }
  }
  return [...map.values()].filter((s) => s.win.length > 0);
}

/** Tipo de infraestructura de una corrida roja del gate; las filas viejas se clasifican por código de salida. */
function gateInfra(r) {
  if (r.ok === true) return null;
  if (Object.hasOwn(r, "infra")) return typeof r.infra === "string" && r.infra ? r.infra : null;
  if (r.failed_stage === "lock" || r.exit_code === 75) return "lock";
  if (r.exit_code === 124) return "deadline";
  if (r.rpc_timeout === true) return "rpc-timeout";
  return null;
}

/**
 * Secciones 16–25 del análisis profundo: lo que el post-mortem de L-004 recalculó a mano. Usa los campos v5
 * cuando existen (`agent`, `run`, `tok.ctx`, `scripts`, `orch`, `wake`, `signals`) y deriva lo que puede de v3/v4.
 * Lee todos los eventos de la ventana (también los que no son acciones) y no altera las secciones 0–15.
 *
 * @param {object[]} rawEvents
 * @param {{ since?: string | null, until?: string | null, top?: number, gateRuns?: object[] | null, shipRuns?: object[] | null }} [options]
 * @returns {{ json: Record<string, any>, md: string[], errors: { section: string, error: string }[] }}
 */
export function analyzeV5(rawEvents, options = {}) {
  const raw = Array.isArray(rawEvents) ? rawEvents : [];
  const sinceMs = options.since != null ? Date.parse(options.since) : null;
  const untilMs = options.until != null ? Date.parse(options.until) : null;
  const topN = options.top ?? 20;
  const bounded = sinceMs !== null || untilMs !== null;
  const inWindowTs = (ts) => {
    if (!bounded) return true;
    const t = Date.parse(ts);
    return Number.isFinite(t) && (sinceMs === null || t >= sinceMs) && (untilMs === null || t < untilMs);
  };
  const S = v5Sessions(raw, sinceMs, untilMs);
  const winEvents = S.flatMap((s) => s.win.map((x) => x.e));
  const isAction = (e) => e.phase !== "post" && !isNonActionEvent(e);
  const windowTok = zeroTok();
  for (const s of S) for (const f of TOK_FIELDS) windowTok[f] += s.tokWin[f];

  const md = [];
  const json = {};
  const errors = [];
  const H = (t) => md.push("", `## ${t}`, "");
  const P = (...t) => md.push(...t);
  const T = (headers, rows) => {
    if (!rows.length) {
      md.push("_(sin datos)_");
      return;
    }
    md.push(
      `| ${headers.join(" | ")} |`,
      `|${headers.map(() => "---").join("|")}|`,
      ...rows.map((r) => `| ${r.map((c) => cell(c ?? "–", 110)).join(" | ")} |`),
    );
  };
  const sub = (name, fn) => {
    try {
      fn();
    } catch (err) {
      md.push("", `> Error en la sección «${name}»: ${err?.message}`);
      errors.push({ section: name, error: String(err?.stack || err) });
    }
  };

  // 16. Adopción real de scripts
  sub("adopción de scripts", () => {
    H("16. Adopción real de scripts (cualquier tramo del comando)");
    const by = new Map();
    let fromField = 0;
    let derived = 0;
    let truncatedWithoutField = 0;
    for (const s of S) {
      for (const { e } of s.win) {
        if (!isAction(e)) continue;
        let inv;
        if (Array.isArray(e.scripts)) {
          inv = e.scripts.map((n) => ({ name: kitScriptName(n), help: e.help === true })).filter((v) => v.name);
          if (inv.length) fromField++;
        } else if (e.kind === "shell") {
          inv = kitScriptInvocations(e.cmd);
          if (inv.length) derived++;
          else if (typeof e.cmdLen === "number" && e.cmdLen > String(e.cmd || "").length) truncatedWithoutField++;
        } else {
          continue;
        }
        if (!inv.length) continue;
        const main = e.kind === "shell" ? mainOf(String(e.cmd || "")).main : "";
        const seen = new Set();
        const helped = new Set();
        for (const v of inv) {
          let r = by.get(v.name);
          if (!r) by.set(v.name, (r = { calls: 0, invocations: 0, sessions: new Set(), help: 0, blocked: 0, asMain: 0 }));
          r.invocations++;
          if (!seen.has(v.name)) {
            seen.add(v.name);
            r.calls++;
            r.sessions.add(s.id);
            if (e.decision === "block") r.blocked++;
            if (main.includes(`${v.name}.`)) r.asMain++;
          }
          if (v.help && !helped.has(v.name)) {
            helped.add(v.name);
            r.help++;
          }
        }
      }
    }
    const rows = [...by].sort((a, b) => b[1].calls - a[1].calls || a[0].localeCompare(b[0]));
    T(
      ["script", "llamadas", "invocaciones", "sesiones", "`--help`", "como firma principal", "bloqueadas"],
      rows.map(([k, r]) => [k, r.calls, r.invocations, r.sessions.size, r.help, r.asMain, r.blocked]),
    );
    P(
      "",
      `_«Llamadas»: comandos que invocan el script en algún tramo; «invocaciones»: veces que aparece (un comando puede llamarlo más de una vez). «Como firma principal» es lo que cuenta la tabla de firmas de la sección 2. Fuente: campo \`scripts\` en ${fromField} comandos, derivado del texto en ${derived}${truncatedWithoutField ? `; ${truncatedWithoutField} comandos truncados sin \`scripts\` pueden esconder invocaciones` : ""}._`,
    );
    json.scriptAdoption = {
      source: { field: fromField, derived },
      truncatedWithoutField,
      scripts: Object.fromEntries(
        rows.map(([k, r]) => [
          k,
          { calls: r.calls, invocations: r.invocations, sessions: r.sessions.size, help: r.help, asMain: r.asMain, blocked: r.blocked },
        ]),
      ),
    };
  });

  // 17. Contexto por llamada API
  sub("contexto por llamada API", () => {
    H("17. Contexto por llamada API");
    const mk = (by) => ({ by, sessions: 0, buckets: CTX_BUCKETS.map(() => []), ctx0: [], over150: 0, over200: 0, floorSessions: 0, floorTok: 0, floorCr: 0 });
    const groups = new Map();
    const total = mk(null);
    let v5Sess = 0;
    let derivedSess = 0;
    for (const s of S) {
      if (!s.hasTok) continue;
      const key = s.agent || s.model || "(sin modelo)";
      let g = groups.get(key);
      if (!g) groups.set(key, (g = mk(s.agent ? "agent" : "model")));
      let peak = null;
      let usedV5 = false;
      let usedDerived = false;
      s.steps.forEach((st, idx) => {
        let ctx = null;
        if (st.snap.ctx != null) {
          // `tok.ctx` es el contexto de la última llamada: una muestra por foto que avanzó de llamada.
          if (st.d.api > 0 || idx === 0) {
            ctx = st.snap.ctx;
            usedV5 = true;
          }
        } else if (st.d.api > 0) {
          ctx = (st.d.cr + st.d.cw) / st.d.api;
          usedDerived = true;
        }
        if (ctx == null) return;
        const b = CTX_BUCKETS.findIndex(([, , max]) => st.snap.api <= max);
        g.buckets[b].push(ctx);
        total.buckets[b].push(ctx);
        peak = peak == null ? ctx : Math.max(peak, ctx);
      });
      if (usedV5) v5Sess++;
      else if (usedDerived) derivedSess++;
      for (const t of [g, total]) {
        t.sessions++;
        if (s.ctx0 != null) t.ctx0.push(s.ctx0);
        if (peak != null && peak > 150000) t.over150++;
        if (peak != null && peak > 200000) t.over200++;
        if (s.ctx0 != null && s.tokWin.api > 0) {
          t.floorSessions++;
          t.floorTok += s.ctx0 * s.tokWin.api;
          t.floorCr += s.tokWin.cr;
        }
      }
    }
    const toJson = (g) => ({
      ...(g.by ? { by: g.by } : {}),
      sessions: g.sessions,
      buckets: Object.fromEntries(
        CTX_BUCKETS.map(([k], i) => {
          const st = stats(g.buckets[i]);
          return [k, { n: st.n, p50: st.p50, p90: st.p90 }];
        }),
      ),
      ctx0: { n: g.ctx0.length, p50: stats(g.ctx0).p50 },
      peakOver150k: g.over150,
      peakOver200k: g.over200,
      floor: { sessions: g.floorSessions, tokens: Math.round(g.floorTok), cacheRead: g.floorCr, pct: pctNum(g.floorTok, g.floorCr) },
    });
    const ordered = [...groups].sort((a, b) => b[1].sessions - a[1].sessions || a[0].localeCompare(b[0]));
    json.apiContext = {
      source: { v5Sessions: v5Sess, derivedSessions: derivedSess },
      groups: Object.fromEntries(ordered.map(([k, g]) => [k, toJson(g)])),
      total: toJson(total),
    };
    if (!total.sessions) {
      P("_(sin fotos de `tok` en la ventana: no se puede calcular el contexto por llamada)_");
      return;
    }
    const row = (name, by, g) => {
      const j = toJson(g);
      return [
        name,
        by === "agent" ? "agente" : by === "model" ? "modelo" : "–",
        j.sessions,
        ...CTX_BUCKETS.map(([k]) => (j.buckets[k].n ? `${kilo(j.buckets[k].p50)} / ${kilo(j.buckets[k].p90)} (${j.buckets[k].n})` : "–")),
        j.ctx0.n ? kilo(j.ctx0.p50) : "–",
        j.peakOver150k,
        j.peakOver200k,
        j.floor.pct != null ? `${j.floor.pct}%` : "–",
      ];
    };
    T(
      ["grupo", "por", "sesiones", ...CTX_BUCKETS.map(([, label]) => `llamadas ${label}: p50 / p90 (n)`), "1.ª llamada p50", "pico > 150 K", "pico > 200 K", "piso % del cache read"],
      [...ordered.map(([k, g]) => row(k, g.by, g)), row("(todas)", null, total)],
    );
    P(
      "",
      `_Contexto de cada llamada API según las llamadas acumuladas de la sesión. Con v5 se usa \`tok.ctx\`/\`tok.ctx0\` (${v5Sess} sesiones); sin ellos se deriva entre fotos consecutivas como (Δcr + Δcw) / Δapi (${derivedSess} sesiones). «Piso»: contexto de la primera llamada × llamadas API de la ventana, sobre el cache read de esas sesiones._`,
    );
  });

  // 18. Corte de ventana
  sub("corte de ventana", () => {
    H("18. Tokens: corte de ventana");
    const rawTok = zeroTok();
    const adjusted = [];
    let withTok = 0;
    for (const s of S) {
      if (!s.hasTok) continue;
      withTok++;
      for (const f of TOK_FIELDS) rawTok[f] += s.tokWin[f] + s.tokBefore[f];
      if (s.adjusted) adjusted.push(s);
    }
    const mis = zeroTok();
    for (const f of TOK_FIELDS) mis[f] = rawTok[f] - windowTok[f];
    const withTotal = (t) => ({ ...t, total: tokTotal(t) });
    adjusted.sort((a, b) => tokTotal(b.tokBefore) - tokTotal(a.tokBefore) || a.id.localeCompare(b.id));
    json.windowCut = {
      sessionsWithTok: withTok,
      adjustedSessions: adjusted.length,
      raw: withTotal(rawTok),
      inWindow: withTotal(windowTok),
      misattributed: withTotal(mis),
      adjusted: adjusted.slice(0, JSON_TOP).map((s) => ({ session: s.id, agent: s.agent, before: withTotal(s.tokBefore) })),
    };
    if (!withTok) {
      P("_(sin fotos de `tok` en la ventana)_");
      return;
    }
    const labels = { in: "input", out: "output", cr: "cache read", cw: "cache write", api: "llamadas API" };
    T(
      ["métrica", "total bruto", "dentro de la ventana", "atribuido de más"],
      [
        ...TOK_FIELDS.map((f) => (f === "api" ? [labels[f], rawTok[f], windowTok[f], mis[f]] : [labels[f], mill(rawTok[f]), mill(windowTok[f]), mill(mis[f])])),
        ["tokens (in + out + cr + cw)", mill(tokTotal(rawTok)), mill(tokTotal(windowTok)), mill(tokTotal(mis))],
      ],
    );
    P(
      "",
      `- Sesiones con \`tok\`: ${withTok} · **ajustadas: ${adjusted.length}** (entraron a la ventana ya empezadas: hay una foto anterior a la ventana o su primera foto trae más de ${SESSION_STARTED_API} llamadas API). El total bruto les sumaba **${mill(tokTotal(mis))}** acumulados antes de la ventana.`,
      "_`tok` es acumulado por sesión: dentro de la ventana cuenta solo lo que la sesión sumó desde su foto de referencia (la última anterior a la ventana o, si no hay, la primera de la ventana)._",
    );
  });

  // 19. Sesiones, issues y corridas
  sub("sesiones, issues y corridas", () => {
    H("19. Sesiones, issues y corridas");
    const hasAgent = S.some((s) => s.agent);
    const hasRun = S.some((s) => s.runs.length > 0);
    const missing = [...(hasAgent ? [] : ["agent"]), ...(hasRun ? [] : ["run"])];
    const NO_AGENT = "(sin agente)";

    const byAgent = new Map();
    for (const s of S) {
      const k = s.agent || NO_AGENT;
      let a = byAgent.get(k);
      if (!a) byAgent.set(k, (a = { sessions: 0, cacheRead: 0, tiers: BIG_SESSION_TIERS.map(() => ({ sessions: 0, cacheRead: 0 })) }));
      a.sessions++;
      a.cacheRead += s.tokWin.cr;
      BIG_SESSION_TIERS.forEach(([, min], i) => {
        if (s.tokWin.cr >= min) {
          a.tiers[i].sessions++;
          a.tiers[i].cacheRead += s.tokWin.cr;
        }
      });
    }
    const agentRows = [...byAgent].sort((a, b) => b[1].sessions - a[1].sessions || a[0].localeCompare(b[0]));
    const agentJson = (a) => ({
      sessions: a.sessions,
      cacheRead: a.cacheRead,
      ...Object.fromEntries(
        BIG_SESSION_TIERS.map(([k], i) => [k, { sessions: a.tiers[i].sessions, cacheRead: a.tiers[i].cacheRead, pct: pctNum(a.tiers[i].cacheRead, a.cacheRead) }]),
      ),
    });

    let issuesMulti = null;
    if (hasAgent) {
      const pairs = new Map();
      for (const s of S) if (s.agent && s.issue) inc(pairs, `${s.issue}\u0000${s.agent}`);
      const list = top(new Map([...pairs].filter(([, n]) => n > 1)), Infinity).map(([k, n]) => {
        const [issue, agent] = k.split("\u0000");
        return { issue, agent, sessions: n };
      });
      issuesMulti = { count: list.length, extraSessions: list.reduce((a, x) => a + x.sessions - 1, 0), list: list.slice(0, JSON_TOP) };
    }

    let runsPerSession = null;
    let byOrdinal = null;
    if (hasRun) {
      const counts = S.filter((s) => s.runs.length > 0).map((s) => s.runs.length);
      const st = stats(counts);
      runsPerSession = { sessions: counts.length, runs: st.sum, p50: st.p50, p90: st.p90, max: st.max, multiRun: counts.filter((n) => n > 1).length };
      const ord = Object.fromEntries(RUN_ORDINALS.map((k) => [k, { runs: 0, cacheRead: 0 }]));
      let unattributed = 0;
      for (const s of S) {
        s.runs.forEach((_, i) => ord[RUN_ORDINALS[Math.min(i, RUN_ORDINALS.length - 1)]].runs++);
        for (const st2 of s.steps) {
          const i = st2.x.run ? s.runs.indexOf(st2.x.run) : -1;
          if (i < 0) unattributed += st2.d.cr;
          else ord[RUN_ORDINALS[Math.min(i, RUN_ORDINALS.length - 1)]].cacheRead += st2.d.cr;
        }
      }
      for (const k of RUN_ORDINALS) ord[k].perRun = ord[k].runs ? Math.round(ord[k].cacheRead / ord[k].runs) : null;
      byOrdinal = { ...ord, unattributed };
    }

    json.sessionsRuns = {
      hasAgent,
      hasRun,
      missing,
      byAgent: Object.fromEntries(agentRows.map(([k, a]) => [k, agentJson(a)])),
      issuesMultiSession: issuesMulti,
      runsPerSession,
      cacheReadByRunOrdinal: byOrdinal,
    };

    if (missing.length) {
      const cannot = [
        ...(hasAgent ? [] : ["sesiones por agente", "issues con más de una sesión del mismo agente"]),
        ...(hasRun ? [] : ["corridas por sesión", "cache read por ordinal de corrida"]),
      ];
      P(`> Sin \`${missing.join("`/`")}\` en los eventos de la ventana (anteriores a v5) no se puede calcular: ${cannot.join("; ")}.`, "");
    }
    T(
      ["agente", "sesiones", "cache read", "sesiones ≥ 10 M", "% del cache read", "sesiones ≥ 20 M", "% del cache read"],
      agentRows.map(([k, a]) => {
        const j = agentJson(a);
        return [k, a.sessions, mill(a.cacheRead), j.ge10m.sessions, j.ge10m.pct != null ? `${j.ge10m.pct}%` : "–", j.ge20m.sessions, j.ge20m.pct != null ? `${j.ge20m.pct}%` : "–"];
      }),
    );
    if (issuesMulti) {
      P("", `- Issues con más de una sesión del mismo agente: **${issuesMulti.count}** (${issuesMulti.extraSessions} sesiones de más).`);
      if (issuesMulti.count) {
        P("");
        T(["issue", "agente", "sesiones"], issuesMulti.list.slice(0, topN).map((x) => [x.issue, x.agent, x.sessions]));
      }
    }
    if (runsPerSession) {
      P(
        "",
        `- Corridas distintas por sesión (\`run\`): p50 **${r1(runsPerSession.p50)}**, p90 ${r1(runsPerSession.p90)}, máx ${runsPerSession.max} · ${runsPerSession.multiRun} de ${runsPerSession.sessions} sesiones con más de una corrida.`,
        "",
        "Cache read por ordinal de corrida dentro de la sesión:",
        "",
      );
      T(
        ["corrida", "corridas", "cache read", "por corrida"],
        RUN_ORDINALS.map((k) => [k === "5+" ? "5.ª o más" : `${k}.ª`, byOrdinal[k].runs, mill(byOrdinal[k].cacheRead), byOrdinal[k].runs ? mill(byOrdinal[k].perRun) : "–"]),
      );
      if (byOrdinal.unattributed > 0) P("", `_Cache read anterior al primer evento con \`run\`: ${mill(byOrdinal.unattributed)} (sin atribuir)._`);
    }
  });

  // 20. Después del aviso de sesión grande
  sub("después del aviso de sesión grande", () => {
    H("20. Después del aviso de sesión grande");
    const list = [];
    for (const s of S) {
      const warn = s.win.find((x) => x.e.rule === BLOAT_RULE && x.e.decision !== "observe");
      if (!warn) continue;
      let cacheRead = 0;
      let apiCalls = 0;
      for (const st of s.steps) {
        if (st.x.o <= warn.o) continue;
        cacheRead += st.d.cr;
        apiCalls += st.d.api;
      }
      list.push({ session: s.id, agent: s.agent, warnedAt: warn.e.ts || null, cacheRead, apiCalls });
    }
    list.sort((a, b) => b.cacheRead - a.cacheRead || a.session.localeCompare(b.session));
    const cacheRead = list.reduce((a, x) => a + x.cacheRead, 0);
    const apiCalls = list.reduce((a, x) => a + x.apiCalls, 0);
    json.afterBloat = {
      rule: BLOAT_RULE,
      sessions: list.length,
      cacheRead,
      apiCalls,
      pctCacheRead: pctNum(cacheRead, windowTok.cr),
      pctApiCalls: pctNum(apiCalls, windowTok.api),
      list: list.slice(0, JSON_TOP),
    };
    if (!list.length) {
      P(`_(ninguna sesión recibió \`${BLOAT_RULE}\` en la ventana)_`);
      return;
    }
    P(
      `- Sesiones con \`${BLOAT_RULE}\`: **${list.length}** · después del primer aviso: **${mill(cacheRead)}** de cache read (${pc(cacheRead, windowTok.cr)} de la ventana) y ${apiCalls} llamadas API (${pc(apiCalls, windowTok.api)}).`,
      "",
    );
    T(["sesión", "agente", "primer aviso", "cache read posterior", "llamadas API posteriores"], list.slice(0, topN).map((x) => [x.session, x.agent || "–", x.warnedAt || "–", mill(x.cacheRead), x.apiCalls]));
  });

  // 21. Gate por tipo
  sub("gate por tipo", () => {
    H("21. Gate por tipo de resultado");
    const allRuns = Array.isArray(options.gateRuns) ? options.gateRuns.filter((r) => r && typeof r === "object") : null;
    const allShips = Array.isArray(options.shipRuns) ? options.shipRuns.filter((r) => r && typeof r === "object") : null;
    let gate = null;
    if (allRuns) {
      const rows = allRuns.filter((r) => inWindowTs(r.ts));
      const spans = allRuns
        .filter((r) => gateInfra(r) !== "lock" && Number.isFinite(Date.parse(r.ts)) && Number.isFinite(r.total_ms))
        .map((r) => ({ r, a: Date.parse(r.ts), b: Date.parse(r.ts) + r.total_ms }));
      let byHolders = 0;
      let byOverlap = 0;
      const shared = (r) => {
        const h = r.holders_at_start;
        if (typeof h === "number" || Array.isArray(h)) {
          byHolders++;
          return (Array.isArray(h) ? h.length : h) > 0;
        }
        byOverlap++;
        const a = Date.parse(r.ts);
        const b = a + (Number.isFinite(r.total_ms) ? r.total_ms : 0);
        return spans.some((o) => o.r !== r && o.a < b && a < o.b);
      };
      const infraByType = new Map();
      const codeByStage = new Map();
      const preflight = new Map();
      const alone = [];
      const withOther = [];
      let green = 0;
      let redInfra = 0;
      let redCode = 0;
      for (const r of rows) {
        if (r.ok === true) {
          green++;
          if (Number.isFinite(r.total_ms)) (shared(r) ? withOther : alone).push(r.total_ms);
          continue;
        }
        const infra = gateInfra(r);
        if (infra) {
          redInfra++;
          inc(infraByType, infra);
          continue;
        }
        redCode++;
        const stage = String(r.failed_stage || "?");
        inc(codeByStage, stage);
        if (stage.startsWith("preflight:")) inc(preflight, stage.slice("preflight:".length));
      }
      const dur = (v) => {
        const st = stats(v);
        return { n: st.n, p50: st.p50, p90: st.p90 };
      };
      gate = {
        runs: rows.length,
        green,
        redInfra,
        redCode,
        infraByType: Object.fromEntries(top(infraByType, Infinity)),
        infraPctOfRuns: pctNum(redInfra, rows.length),
        infraPctOfRed: pctNum(redInfra, redInfra + redCode),
        codeByStage: Object.fromEntries(top(codeByStage, JSON_TOP)),
        preflight: Object.fromEntries(top(preflight, JSON_TOP)),
        // GOZS-1897: every green run (alone + shared) and the infra share of the non-green ones, the paths
        // `gateTypes.greenMs.p50` / `gateTypes.infraRedPct` of L-006-targets.json (same value as infraPctOfRed).
        greenMs: dur([...alone, ...withOther]),
        infraRedPct: pctNum(redInfra, redInfra + redCode),
        greenAloneMs: dur(alone),
        greenSharedMs: dur(withOther),
        sharedSource: { holdersAtStart: byHolders, overlap: byOverlap },
      };
    }
    let ship = null;
    if (allShips) {
      const rows = allShips.filter((r) => inWindowTs(r.ts));
      const byOutcome = new Map();
      const perIssue = new Map();
      for (const r of rows) {
        inc(byOutcome, String(r.outcome || "(sin outcome)"));
        const known = (v) => (v != null && v !== "" && v !== "unknown" ? String(v) : null);
        inc(perIssue, known(r.issue) || known(r.branch) || "(sin issue)");
      }
      const st = stats([...perIssue.values()]);
      ship = {
        invocations: rows.length,
        byOutcome: Object.fromEntries(top(byOutcome, Infinity)),
        attemptsPerIssue: { issues: st.n, p50: st.p50, p90: st.p90, max: st.max },
        topIssues: top(perIssue, JSON_TOP).map(([issue, attempts]) => ({ issue, attempts })),
      };
    }
    json.gateTypes = { available: gate !== null, ...(gate || {}), ship };

    if (!gate) {
      P("_(sin `gate-runs.jsonl`: no se puede clasificar el gate por tipo)_");
    } else {
      T(
        ["tipo", "corridas", "%"],
        [
          ["verdes", gate.green, pc(gate.green, gate.runs)],
          ["rojas de infraestructura", gate.redInfra, pc(gate.redInfra, gate.runs)],
          ...Object.entries(gate.infraByType).map(([k, v]) => [`· ${k}`, v, pc(v, gate.runs)]),
          ["rojas de código", gate.redCode, pc(gate.redCode, gate.runs)],
          ...Object.entries(gate.codeByStage).slice(0, topN).map(([k, v]) => [`· ${k}`, v, pc(v, gate.runs)]),
          ["(todas)", gate.runs, gate.runs ? "100%" : "–"],
        ],
      );
      P(
        "",
        `- Infraestructura: **${gate.infraPctOfRed ?? "–"}%** de las rojas (${gate.infraPctOfRuns ?? "–"}% de todas las corridas). Las filas sin \`infra\` se clasifican por código de salida (75 = sin turno, 124 = plazo).`,
        `- Verdes solas: p50 **${sec(gate.greenAloneMs.p50)} s**, p90 ${sec(gate.greenAloneMs.p90)} s (n = ${gate.greenAloneMs.n}) · verdes con otro gate en curso: p50 **${sec(gate.greenSharedMs.p50)} s**, p90 ${sec(gate.greenSharedMs.p90)} s (n = ${gate.greenSharedMs.n}). «Con otro gate»: \`holders_at_start\` > 0 (${gate.sharedSource.holdersAtStart} filas) o, sin ese campo, solapamiento con otra corrida (${gate.sharedSource.overlap} filas).`,
      );
    }
    if (!ship) {
      P("", "_(sin `ship-runs.jsonl`: no se pueden contar las invocaciones de ship por resultado ni los intentos por issue)_");
    } else {
      P("", `Invocaciones de ship: **${ship.invocations}** · intentos por issue: p50 **${r1(ship.attemptsPerIssue.p50)}**, máx ${ship.attemptsPerIssue.max ?? "–"} (${ship.attemptsPerIssue.issues} issues).`, "");
      T(["outcome", "invocaciones", "%"], Object.entries(ship.byOutcome).map(([k, v]) => [k, v, pc(v, ship.invocations)]));
    }
  });

  // 22. Señales de fricción
  sub("señales de fricción", () => {
    H("22. Señales de fricción");
    const by = new Map();
    const seen = new Set();
    let withField = 0;
    // GOZS-1834 (O3): the same detector as the recorder; a stored `orch.*` label without a CLI run is not counted.
    const signalExtensions = loadTelemetryExtensions("");
    for (const s of S) {
      for (const { e, i } of s.win) {
        if (!Array.isArray(e.signals)) continue;
        withField++;
        // GOZS-1834: sin `orch` guardado, se deriva del comando con el detector vigente (eventos anteriores al fix).
        const orchView = e.kind === "shell" && !(Array.isArray(e.orch) && e.orch.length) ? { ...e, orch: detectOrch(e.cmd) } : e;
        for (const sig of new Set(countableSignals(e.signals.filter(Boolean).map(String), orchView, signalExtensions, e.cmd))) {
          // El pre y el post de una misma llamada no cuentan dos veces la misma señal.
          const key = `${s.id}\u0000${e.id != null && e.id !== "" ? e.id : `#${i}`}\u0000${sig}`;
          if (seen.has(key)) continue;
          seen.add(key);
          let r = by.get(sig);
          if (!r) by.set(sig, (r = { count: 0, sessions: new Set() }));
          r.count++;
          r.sessions.add(s.id);
        }
      }
    }
    const rows = [...by].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]));
    json.signals = {
      eventsWithField: withField,
      total: rows.reduce((a, [, r]) => a + r.count, 0),
      bySignal: Object.fromEntries(rows.map(([k, r]) => [k, { count: r.count, sessions: r.sessions.size }])),
    };
    if (!withField) {
      P("_(ningún evento de la ventana trae `signals`: campo v5)_");
      return;
    }
    T(["señal", "ocurrencias", "sesiones"], rows.map(([k, r]) => [k, r.count, r.sessions.size]));
  });

  // 23. Orquestación
  sub("orquestación", () => {
    H("23. Orquestación: wakeups y subcomandos");
    const byMode = new Map();
    const byScope = new Map();
    const subs = new Map();
    const src = { wakeField: 0, wakeDerived: 0, orchField: 0, orchDerived: 0 };
    for (const s of S) {
      for (const { e } of s.win) {
        if (!isAction(e)) continue;
        if (e.wake && typeof e.wake === "object") {
          src.wakeField++;
          inc(byMode, WAKE_MODES.includes(e.wake.mode) ? e.wake.mode : "(otro)");
          if (e.wake.scope) inc(byScope, String(e.wake.scope));
        } else if (e.kind === "shell") {
          for (const mode of wakeModesFromCmd(e.cmd)) {
            src.wakeDerived++;
            inc(byMode, mode);
          }
        }
        let list = null;
        if (Array.isArray(e.orch)) {
          list = e.orch.filter(Boolean).map(String);
          if (list.length) src.orchField++;
        } else if (e.kind === "shell" && /multica/i.test(String(e.cmd || ""))) {
          // Misma resolución que la sección 12: `comment <acción>` y `wakeup <acción>` salen del texto del comando.
          list = mainOf(String(e.cmd || ""))
            .sigs.filter((x) => x.startsWith("multica "))
            .map((x) => classifyMulticaCall(x, e.cmd).subcommand.slice("multica ".length));
          if (list.length) src.orchDerived++;
        }
        for (const name of list || []) {
          let r = subs.get(name);
          if (!r) subs.set(name, (r = { calls: 0, sessions: new Set() }));
          r.calls++;
          r.sessions.add(s.id);
        }
      }
    }
    const wakeTotal = [...byMode.values()].reduce((a, b) => a + b, 0);
    const subRows = [...subs].sort((a, b) => b[1].calls - a[1].calls || a[0].localeCompare(b[0]));
    json.orchestration = {
      source: src,
      wakeups: {
        total: wakeTotal,
        byMode: Object.fromEntries([...WAKE_MODES, "(otro)"].map((m) => [m, byMode.get(m) || 0])),
        byScope: Object.fromEntries(top(byScope, Infinity)),
      },
      orch: {
        total: subRows.reduce((a, [, r]) => a + r.calls, 0),
        subcommands: Object.fromEntries(subRows.slice(0, JSON_TOP).map(([k, r]) => [k, { calls: r.calls, sessions: r.sessions.size }])),
      },
    };
    P(`Wakeups creados: **${wakeTotal}** (campo \`wake\`: ${src.wakeField} · derivados del texto del comando: ${src.wakeDerived}).`, "");
    T(["modo", "wakeups", "%"], [...WAKE_MODES, "(otro)"].filter((m) => byMode.get(m)).map((m) => [m, byMode.get(m), pc(byMode.get(m), wakeTotal)]));
    P("", `Subcomandos del orquestador más frecuentes (campo \`orch\`: ${src.orchField} comandos · derivados de la firma: ${src.orchDerived}):`, "");
    T(["subcomando", "llamadas", "sesiones"], subRows.slice(0, topN).map(([k, r]) => [k, r.calls, r.sessions.size]));
  });

  // 24. Cobertura v5
  sub("cobertura v5", () => {
    H("24. Cobertura de la telemetría");
    const byKind = new Map();
    const bySchema = new Map();
    const phases = { turn: 0, prompt: 0, compact: 0 };
    let shellCmds = 0;
    let truncated = 0;
    for (const e of winEvents) {
      inc(byKind, e.kind || "(sin kind)");
      inc(bySchema, typeof e.v === "number" ? String(e.v) : "(sin v)");
      if (e.kind === "session" && Object.hasOwn(phases, e.phase)) phases[e.phase]++;
      if (e.kind === "shell" && isAction(e)) {
        shellCmds++;
        const cmd = String(e.cmd || "");
        const limit = typeof e.v === "number" && e.v >= 3 ? CMD_MAX : isV2Event(e) ? V2_CMD_MAX : LEGACY_CMD_MAX;
        if (typeof e.cmdLen === "number" ? e.cmdLen > cmd.length : cmd.length >= limit) truncated++;
      }
    }
    const withoutAgent = S.filter((s) => !s.agent).length;
    const withoutTok = S.filter((s) => !s.hasTok).length;
    json.coverageV5 = {
      events: winEvents.length,
      byKind: Object.fromEntries(top(byKind, Infinity)),
      bySchema: Object.fromEntries(top(bySchema, Infinity)),
      sessions: S.length,
      sessionsWithoutAgent: withoutAgent,
      sessionsWithoutTok: withoutTok,
      sessionEvents: phases,
      truncated: { shell: shellCmds, truncated, pct: pctNum(truncated, shellCmds) },
    };
    P(`Eventos en la ventana (todas las fases, también las que no son acciones): **${winEvents.length}** · sesiones: **${S.length}**.`, "");
    T(["kind", "eventos", "%"], top(byKind, Infinity).map(([k, v]) => [k, v, pc(v, winEvents.length)]));
    P(
      "",
      `- Sesiones sin \`agent\`: **${withoutAgent}** de ${S.length} (${pc(withoutAgent, S.length)}) · sesiones sin ningún \`tok\`: **${withoutTok}** (${pc(withoutTok, S.length)}).`,
      `- Eventos de sesión: \`turn\` ${phases.turn} · \`prompt\` ${phases.prompt} · \`compact\` ${phases.compact}.`,
      `- Comandos de shell truncados: ${truncated} de ${shellCmds} (${pc(truncated, shellCmds)}).`,
      `- Eventos por versión de esquema: ${top(bySchema, Infinity).map(([k, v]) => `v${k} ×${v}`).join(", ") || "–"}.`,
    );
  });

  // 25. Reglas en observe: decisión de cierre de ciclo
  sub("reglas en observe (decisión)", () => {
    H("25. Reglas en `observe` e inyecciones: decisión de cierre de ciclo");
    const by = new Map();
    const get = (rule) => {
      let r = by.get(rule);
      if (!r) by.set(rule, (r = { hits: 0, perSession: new Map(), injections: 0, injectionSessions: new Set() }));
      return r;
    };
    for (const h of observeHits(winEvents)) {
      const r = get(h.rule);
      r.hits++;
      inc(r.perSession, h.session);
    }
    for (const e of winEvents) {
      if (e.inject !== true || !e.rule) continue;
      const r = get(e.rule);
      r.injections++;
      r.injectionSessions.add(e.session || "unknown");
    }
    const rows = [...by].sort((a, b) => b[1].hits - a[1].hits || b[1].injections - a[1].injections || a[0].localeCompare(b[0]));
    const toJson = (r) => {
      const st = stats([...r.perSession.values()]);
      return {
        observeHits: r.hits,
        observeSessions: r.perSession.size,
        hitsPerSession: { p50: st.p50, p90: st.p90, max: st.max },
        topSessions: top(r.perSession, 5).map(([session, hits]) => ({ session, hits })),
        injections: r.injections,
        injectionSessions: r.injectionSessions.size,
      };
    };
    json.observeRules = { sessions: S.length, byRule: Object.fromEntries(rows.map(([k, r]) => [k, toJson(r)])) };
    if (!rows.length) {
      P("_(sin disparos en `observe` ni inyecciones en la ventana)_");
      return;
    }
    T(
      ["regla", "disparos en observe", "sesiones", "% de sesiones", "por sesión p50", "máx", "inyecciones", "sesiones con inyección"],
      rows.map(([k, r]) => {
        const j = toJson(r);
        return [k, j.observeHits, j.observeSessions, pc(j.observeSessions, S.length), r1(j.hitsPerSession.p50), j.hitsPerSession.max ?? "–", j.injections, j.injectionSessions];
      }),
    );
    P("", "_Al cierre de cada ciclo, una regla en `observe` pasa a `enforce` o se elimina: disparos concentrados en pocas sesiones o sin efecto en las inyecciones son candidatas a eliminar._");
  });

  return { json, md, errors };
}

// ───────────────────────────── comparación entre ventanas (C8) ─────────────────────────────

/**
 * Resolve a dot/bracket path inside a deep-dive JSON report (e.g. `sessions.(todas).calls.p50`,
 * `blocks["read.oversize"].blocks`, or `["blocks", "read.oversize", "blocks"]`).
 */
function lookupPath(obj, spec) {
  if (obj == null || spec == null) return null;
  let segments;
  if (Array.isArray(spec)) {
    segments = spec;
  } else {
    segments = [];
    const s = String(spec);
    let cur = "";
    let inBracket = false;
    let quote = null;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inBracket) {
        if (quote) {
          if (ch === quote) quote = null;
          else cur += ch;
        } else if (ch === '"' || ch === "'") {
          quote = ch;
        } else if (ch === "]") {
          segments.push(cur);
          cur = "";
          inBracket = false;
        } else {
          cur += ch;
        }
      } else if (ch === "[") {
        if (cur) {
          segments.push(cur);
          cur = "";
        }
        inBracket = true;
      } else if (ch === ".") {
        if (cur) {
          segments.push(cur);
          cur = "";
        }
      } else {
        cur += ch;
      }
    }
    if (cur) segments.push(cur);
  }
  let cur = obj;
  for (const key of segments) {
    if (cur == null || typeof cur !== "object") return null;
    cur = cur[key];
  }
  return typeof cur === "number" && Number.isFinite(cur) ? cur : null;
}

/** Resolve a numeric metric value from a deep-dive JSON using path, ratio, or sumPaths. */
export function resolveMetricValue(reportJson, metricDef) {
  if (!reportJson || !metricDef) return null;
  if (metricDef.numeratorPath && metricDef.denominatorPath) {
    const num = lookupPath(reportJson, metricDef.numeratorPath) ?? 0;
    const den = lookupPath(reportJson, metricDef.denominatorPath);
    if (den == null || den === 0) return null;
    const scale = metricDef.scale ?? 100;
    return Math.round((num / den) * scale * 100) / 100;
  }
  if (Array.isArray(metricDef.sumPaths)) {
    let total = 0;
    let found = false;
    for (const p of metricDef.sumPaths) {
      const v = lookupPath(reportJson, p);
      if (v != null) {
        total += v;
        found = true;
      }
    }
    return found ? total : metricDef.defaultIfMissing ?? null;
  }
  const v = lookupPath(reportJson, metricDef.path);
  if (v != null) return v;
  return metricDef.defaultIfMissing ?? null;
}

const DEFAULT_COMPARE_METRICS = [
  { id: "calls_p50_total", label: "Llamadas por sesión (p50)", runtime: "(todas)", path: "sessions.(todas).calls.p50", target: { type: "observe" } },
  { id: "cbfe_p50_total", label: "Llamadas antes de 1ª edición (p50)", runtime: "(todas)", path: "sessions.(todas).callsBeforeFirstEdit.p50", target: { type: "observe" } },
  { id: "ttfe_p50_total", label: "TTFE (p50, ms)", runtime: "(todas)", path: "sessions.(todas).ttfeMs.p50", target: { type: "observe" } },
  { id: "blocks_comparable", label: "Bloqueos comparables por sesión", runtime: "(todas)", path: "comparableBlocks.perSession", target: { type: "observe" } },
];

function evaluateTarget(baseVal, candVal, deltaPct, target) {
  if (!target || target.type === "observe") return "observada";
  if (candVal == null) return "sin datos";
  if (target.type === "rel_pct") {
    if (baseVal == null || baseVal === 0 || deltaPct == null) return "sin base";
    return target.deltaPct < 0
      ? deltaPct <= target.deltaPct ? "cumplida" : "pendiente"
      : deltaPct >= target.deltaPct ? "cumplida" : "pendiente";
  }
  if (target.type === "max") {
    const ok = target.strict ? candVal < target.value : candVal <= target.value;
    return ok ? "cumplida" : "pendiente";
  }
  if (target.type === "min") {
    const ok = target.strict ? candVal > target.value : candVal >= target.value;
    return ok ? "cumplida" : "pendiente";
  }
  if (target.type === "exact") {
    return candVal === target.value ? "cumplida" : "pendiente";
  }
  return "observada";
}

function formatTargetLabel(target, unit = "") {
  if (!target || target.type === "observe") return "observada";
  const u = unit === "%" ? "%" : "";
  if (target.type === "rel_pct") return `${target.deltaPct > 0 ? "+" : ""}${target.deltaPct}%`;
  if (target.type === "max") return `${target.strict ? "<" : "≤"} ${target.value}${u}`;
  if (target.type === "min") return `${target.strict ? ">" : "≥"} ${target.value}${u}`;
  if (target.type === "exact") return `= ${target.value}${u}`;
  return "observada";
}

/**
 * Compare a candidate deep-dive JSON report against a baseline deep-dive JSON report
 * using declarative metrics/targets (project-agnostic; targets live outside core).
 */
export function compareDeepReports(baselineJson, candidateJson, targetsConfig = null) {
  const baselineLabel = targetsConfig?.baselineLabel || "baseline";
  const candidateLabel = targetsConfig?.candidateLabel || "candidato";
  const metricDefs = Array.isArray(targetsConfig?.metrics) && targetsConfig.metrics.length > 0
    ? targetsConfig.metrics
    : DEFAULT_COMPARE_METRICS;

  const rows = metricDefs.map((m) => {
    const baseVal = resolveMetricValue(baselineJson, m);
    const candVal = resolveMetricValue(candidateJson, m);
    let deltaPct = null;
    if (baseVal != null && candVal != null && baseVal !== 0) {
      deltaPct = Math.round(((candVal - baseVal) / baseVal) * 1000) / 10;
    }
    const status = evaluateTarget(baseVal, candVal, deltaPct, m.target);
    return {
      id: m.id,
      label: m.label,
      runtime: m.runtime || "(todas)",
      unit: m.unit || "",
      baseline: baseVal,
      candidate: candVal,
      deltaPct,
      targetLabel: formatTargetLabel(m.target, m.unit || ""),
      status,
      note: m.note || "",
    };
  });

  return { baselineLabel, candidateLabel, rows };
}

function fmtCompVal(v, unit) {
  if (v == null) return "–";
  if (unit === "%") return `${v.toFixed(1)}%`;
  if (unit === "ms") return `${Math.round(v)} ms`;
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
}

/** Format the comparison result as a Markdown table. */
export function formatComparisonMarkdown(comparison) {
  const lines = [
    `## Comparación ${comparison.baselineLabel} vs. ${comparison.candidateLabel}`,
    "",
    `| métrica | runtime | ${comparison.baselineLabel} | ${comparison.candidateLabel} | delta % | meta | estado |`,
    "|---|---|---|---|---|---|---|",
  ];
  for (const r of comparison.rows) {
    const deltaStr = r.deltaPct == null ? "–" : `${r.deltaPct > 0 ? "+" : ""}${r.deltaPct.toFixed(1)}%`;
    lines.push(
      `| ${r.label} | ${r.runtime} | ${fmtCompVal(r.baseline, r.unit)} | ${fmtCompVal(r.candidate, r.unit)} | ${deltaStr} | ${r.targetLabel} | ${r.status} |`,
    );
  }
  return lines.join("\n");
}

/**
 * Ejecuta el análisis profundo desde un archivo JSONL y escribe `deep-dive.md` y `deep-dive.json`
 * en `outDir` (por defecto `<git common dir>/harness/telemetry/deep-dive/`, no versionada).
 *
 * @param {{
 *   file?: string | null,
 *   since?: string | null,
 *   until?: string | null,
 *   idleMin?: number,
 *   minSchema?: number | null,
 *   gateMinSec?: number,
 *   compare?: string | null,
 *   targets?: string | null,
 *   gateRunsFile?: string | null,
 *   shipRunsFile?: string | null,
 *   gateRuns?: object[] | null,
 *   shipRuns?: object[] | null,
 *   excludeKinds?: string[],
 *   excludeRules?: string[],
 *   top?: number,
 *   out?: string | null,
 *   examples?: boolean,
 *   repoRoot?: string | null,
 * }} [options]
 */
/** Rows of a `*-runs.jsonl` file: the explicit path, or the file next to the events file; null when it is not there. */
function readRunsFile(explicit, eventsFile, name) {
  const p = explicit ? path.resolve(explicit) : path.join(path.dirname(eventsFile), name);
  try {
    return existsSync(p) ? parseJsonl(readFileSync(p, "utf8")) : null;
  } catch {
    return null;
  }
}

export function runDeepDive(options = {}) {
  const repoCwd = path.resolve(options.repoRoot || process.cwd());
  const telemetryDir = resolveTelemetryDir(repoCwd);
  const file = options.file ? path.resolve(options.file) : path.join(telemetryDir, "events.jsonl");

  const rawText = readFileSync(file, "utf8");
  let invalidLines = 0;
  for (const line of String(rawText).split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      JSON.parse(trimmed);
    } catch {
      invalidLines++;
    }
  }
  const rawEvents = parseJsonl(rawText);

  const result = analyzeDeep(rawEvents, {
    since: options.since ?? null,
    until: options.until ?? null,
    idleMin: options.idleMin ?? 15,
    minSchema: options.minSchema ?? null,
    gateMinSec: options.gateMinSec ?? DEFAULT_GATE_MIN_SEC,
    excludeKinds: options.excludeKinds ?? [],
    excludeRules: options.excludeRules ?? [],
    top: options.top ?? 20,
    examples: options.examples !== false,
    repoRoot: repoCwd,
    file,
    invalidLines,
    seals: options.seals ?? collectWorktreeSeals(repoCwd),
    gateRuns: options.gateRuns ?? readRunsFile(options.gateRunsFile, file, "gate-runs.jsonl"),
    shipRuns: options.shipRuns ?? readRunsFile(options.shipRunsFile, file, "ship-runs.jsonl"),
  });

  let comparison = null;
  let comparisonMarkdown = "";
  if (options.compare) {
    const baselineJson = JSON.parse(readFileSync(path.resolve(options.compare), "utf8"));
    const targetsConfig = options.targets ? JSON.parse(readFileSync(path.resolve(options.targets), "utf8")) : null;
    comparison = compareDeepReports(baselineJson, result.json, targetsConfig);
    comparisonMarkdown = formatComparisonMarkdown(comparison);
    result.json.comparison = comparison;
    result.markdown = `${result.markdown}\n${comparisonMarkdown}\n`;
  }

  const outDir = path.resolve(options.out || path.join(telemetryDir, "deep-dive"));
  mkdirSync(outDir, { recursive: true });
  const mdPath = path.join(outDir, "deep-dive.md");
  const jsonPath = path.join(outDir, "deep-dive.json");
  writeFileSync(mdPath, result.markdown, "utf8");
  writeFileSync(jsonPath, `${JSON.stringify(result.json, null, 2)}\n`, "utf8");
  const samplePath = path.join(outDir, "observe-sample.jsonl");
  const sample = result.json.observe?.sample || [];
  writeFileSync(samplePath, sample.map((h) => JSON.stringify(h)).join("\n") + (sample.length ? "\n" : ""), "utf8");

  return {
    ...result,
    comparison,
    comparisonMarkdown,
    file,
    outDir,
    mdPath,
    jsonPath,
  };
}
