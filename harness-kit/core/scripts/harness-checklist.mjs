#!/usr/bin/env node
// Prints a phase-scoped checklist (start|pre-pr|merge) extracted from tagged sections in harness/*.md.
//
// Usage:
//   node harness-kit/core/scripts/harness-checklist.mjs --phase start|pre-pr|merge [--json] [--help]

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VALID_PHASES = Object.freeze(["start", "pre-pr", "merge"]);

const USAGE = `harness-checklist — Checklist acotado por fase desde harness/*.md

Uso:
  node harness-kit/core/scripts/harness-checklist.mjs --phase start|pre-pr|merge [--json] [--help]

Opciones:
  --phase <fase>    Fase objetivo: start | pre-pr | merge (obligatorio)
  --overlay <dir>   Directorio overlay de harness (por defecto: <repo>/harness)
  --workdir <dir>   Raíz del repositorio (por defecto: git rev-parse o cwd)
  --json            Salida estructurada en JSON
  --help, -h        Muestra esta ayuda
`;

const PHASE_HEADING_PATTERNS = Object.freeze({
  start: /\b(start|inicio|vision|architecture|governance|roles|contracts|memory|exploration|context|scope|onboarding)\b/i,
  "pre-pr": /\b(pre-pr|gate|verified commands|test|qa|review|flow|encoding|ship|checklist|pr)\b/i,
  merge: /\b(merge|governance|roles|flow|authorization|authorized|release|promo|qa|review)\b/i,
});

function resolveRepoRoot(workdir) {
  if (workdir) return path.resolve(workdir);
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return process.cwd();
  }
}

export function parseArgs(argv) {
  const opts = {
    phase: "",
    overlay: "",
    workdir: "",
    json: false,
    help: false,
    error: "",
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      opts.help = true;
    } else if (a === "--json") {
      opts.json = true;
    } else if (a === "--phase" && i + 1 < argv.length) {
      opts.phase = argv[++i];
    } else if (a.startsWith("--phase=")) {
      opts.phase = a.slice("--phase=".length);
    } else if (a === "--overlay" && i + 1 < argv.length) {
      opts.overlay = argv[++i];
    } else if (a.startsWith("--overlay=")) {
      opts.overlay = a.slice("--overlay=".length);
    } else if ((a === "--workdir" || a === "-w") && i + 1 < argv.length) {
      opts.workdir = argv[++i];
    } else if (a.startsWith("--workdir=")) {
      opts.workdir = a.slice("--workdir=".length);
    } else {
      opts.error = `Argumento desconocido: ${a}`;
      return opts;
    }
  }

  if (!opts.help) {
    if (!opts.phase) {
      opts.error = `Falta --phase (${VALID_PHASES.join("|")}).`;
    } else if (!VALID_PHASES.includes(opts.phase)) {
      opts.error = `Fase inválida "${opts.phase}". Valores permitidos: ${VALID_PHASES.join(", ")}.`;
    }
  }

  return opts;
}

function parseTagPhases(raw) {
  return String(raw || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function extractBullets(body) {
  const items = [];
  for (const rawLine of String(body || "").split("\n")) {
    const line = rawLine.trim();
    if (!line || /^<!--.*-->$/.test(line) || /^#{1,6}\s/.test(line)) continue;
    const bullet = line.replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, "").trim();
    if (bullet) items.push(bullet);
  }
  return items;
}

/**
 * Extracts explicit phase-tagged blocks from a markdown file:
 *   <!-- phase:pre-pr --> ... <!-- /phase -->
 *   <!-- phase:start,pre-pr --> ... <!-- /phase:start,pre-pr -->
 *   ## Heading <!-- phase:pre-pr -->
 */
export function extractTaggedSections(content, phase, relFile) {
  const text = String(content || "").replace(/\r\n/g, "\n");
  const sections = [];

  // 1. Block tags: <!-- phase:a,b --> ... <!-- /phase -->
  const blockRe = /<!--\s*(?:phase|checklist)\s*:\s*([a-z0-9_,-]+)\s*-->([\s\S]*?)<!--\s*\/(?:phase|checklist)(?:\s*:\s*[a-z0-9_,-]+)?\s*-->/gi;
  let match;
  while ((match = blockRe.exec(text)) !== null) {
    const phases = parseTagPhases(match[1]);
    if (!phases.includes(phase)) continue;
    const blockBody = match[2];
    const headingMatch = blockBody.match(/^#{1,6}\s+(.+)$/m);
    const heading = headingMatch ? headingMatch[1].trim() : path.basename(relFile, ".md");
    const items = extractBullets(blockBody);
    if (items.length > 0) {
      sections.push({ file: relFile, heading, items });
    }
  }

  // 2. Heading inline tags: ## Title <!-- phase:pre-pr -->
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(/^(#{1,4})\s+(.+?)\s*<!--\s*(?:phase|checklist)\s*:\s*([a-z0-9_,-]+)\s*-->\s*$/i);
    if (!hm) continue;
    const level = hm[1].length;
    const heading = hm[2].trim();
    const phases = parseTagPhases(hm[3]);
    if (!phases.includes(phase)) continue;

    const bodyLines = [];
    for (let j = i + 1; j < lines.length; j++) {
      const nextH = lines[j].match(/^(#{1,4})\s+/);
      if (nextH && nextH[1].length <= level) break;
      bodyLines.push(lines[j]);
    }
    const items = extractBullets(bodyLines.join("\n"));
    if (items.length > 0) {
      sections.push({ file: relFile, heading, items });
    }
  }

  return sections;
}

/**
 * Fallback section extractor when harness/*.md has no explicit phase tags yet:
 * selects markdown sections whose heading (or filename for heading-less docs) matches the phase.
 */
export function extractHeadingSections(content, phase, relFile) {
  const text = String(content || "").replace(/\r\n/g, "\n");
  const pattern = PHASE_HEADING_PATTERNS[phase];
  if (!pattern) return [];

  const lines = text.split("\n");
  const parsed = [];
  let current = { heading: path.basename(relFile, ".md"), lines: [] };

  for (const line of lines) {
    const hm = line.match(/^(#{1,3})\s+(.+)$/);
    if (hm) {
      if (current.lines.length > 0) parsed.push(current);
      current = { heading: hm[2].replace(/\s*<!--.*?-->\s*/g, "").trim(), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.length > 0) parsed.push(current);

  const sections = [];
  for (const sec of parsed) {
    if (!pattern.test(sec.heading)) continue;
    const items = extractBullets(sec.lines.join("\n"));
    if (items.length > 0) {
      sections.push({ file: relFile, heading: sec.heading, items });
    }
  }
  return sections;
}

/**
 * Loads harness/*.md files from `overlayDir` and builds the phase-scoped checklist.
 * Prefers explicit `<!-- phase:... -->` tagged sections; falls back to matching markdown headings
 * so AGENTS.md requires zero modifications.
 */
export function extractChecklist({ phase, overlayDir, repoRoot = "" }) {
  if (!VALID_PHASES.includes(phase)) {
    throw new Error(`Invalid phase "${phase}". Expected one of: ${VALID_PHASES.join(", ")}`);
  }

  const resolvedOverlay = path.resolve(overlayDir);
  if (!existsSync(resolvedOverlay)) {
    return {
      phase,
      source: "headings",
      overlay_dir: repoRoot ? path.relative(repoRoot, resolvedOverlay).replace(/\\/g, "/") : resolvedOverlay,
      sections: [],
      items: [],
    };
  }

  const mdFiles = readdirSync(resolvedOverlay)
    .filter((f) => f.endsWith(".md"))
    .sort();

  const taggedSections = [];
  const headingSections = [];

  for (const f of mdFiles) {
    const abs = path.join(resolvedOverlay, f);
    const rel = repoRoot ? path.relative(repoRoot, abs).replace(/\\/g, "/") : `harness/${f}`;
    const content = readFileSync(abs, "utf8");
    taggedSections.push(...extractTaggedSections(content, phase, rel));
    headingSections.push(...extractHeadingSections(content, phase, rel));
  }

  const useTagged = taggedSections.length > 0;
  const sections = useTagged ? taggedSections : headingSections;
  const items = sections.flatMap((sec) =>
    sec.items.map((text) => ({ file: sec.file, section: sec.heading, text })),
  );

  return {
    phase,
    source: useTagged ? "tagged" : "headings",
    overlay_dir: repoRoot ? path.relative(repoRoot, resolvedOverlay).replace(/\\/g, "/") : resolvedOverlay,
    sections,
    items,
  };
}

export function formatChecklist(checklist) {
  const out = [`## Harness Checklist — phase: ${checklist.phase} (${checklist.items.length} items)`];
  if (checklist.sections.length === 0) {
    out.push("- (sin ítems declarados para esta fase en harness/*.md)");
    return out.join("\n") + "\n";
  }
  for (const sec of checklist.sections) {
    out.push("", `### ${sec.heading} (${sec.file})`);
    for (const item of sec.items) {
      out.push(`- [ ] ${item}`);
    }
  }
  return out.join("\n") + "\n";
}

export function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (opts.error) {
    process.stderr.write(`[harness-checklist error] ${opts.error}\n\n${USAGE}`);
    return 1;
  }

  const root = resolveRepoRoot(opts.workdir);
  const overlayDir = opts.overlay ? path.resolve(opts.overlay) : path.join(root, "harness");
  const checklist = extractChecklist({ phase: opts.phase, overlayDir, repoRoot: root });

  if (opts.json) {
    process.stdout.write(JSON.stringify(checklist, null, 2) + "\n");
  } else {
    process.stdout.write(formatChecklist(checklist));
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}
