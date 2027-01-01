#!/usr/bin/env node
// Merge gate: PR seal == PR head, issue lesson in the PR, PPC + label for harness changes.
//
// Usage:
//   node harness-kit/core/scripts/harness-merge-check.mjs <pr-number|url|branch> [--json] [--post-status]
//   --post-status is for CI only: branch protection requires the status from the GitHub Actions app.
//   node harness-kit/core/scripts/harness-merge-check.mjs --pr-json <file> [--lesson-file <file>] [--base-lesson-file <file>] [--json]
//
// The guard runs this before `gh pr merge`. Exit 0 = mergeable, exit 1 = blocked.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateCandidates, hashReport } from "./harness-contrast.mjs";
import { evaluateProbes } from "./harness-compose.mjs";

/** Paths whose change is a harness mutation (needs PPC + authorization). */
export function isHarnessPath(rel) {
  const p = String(rel).replace(/\\/g, "/");
  if (p.startsWith("harness/experience/")) return false;
  return /^(harness|harness-kit|\.github|\.claude|\.agents|\.gemini|\.opencode)\//.test(p) || /^(AGENTS|CLAUDE)\.md$/.test(p);
}

/**
 * L-006 (orch.plain-mention): how the owner is named in texts agents paste into Multica comments. A bare
 * `@<github-user>` there is plain text that notifies nobody, so it is never printed: `<owner_name> (<owner> en GitHub)`.
 */
export function ownerLabel(authorizers) {
  const owner = authorizers && typeof authorizers.owner === "string" ? authorizers.owner.trim() : "";
  const name = authorizers && typeof authorizers.owner_name === "string" ? authorizers.owner_name.trim() : "";
  if (!owner) return name || "el dueño del repo";
  return name ? `${name} (${owner} en GitHub)` : `${owner} en GitHub`;
}

/** GOZS-1165: approvals per risk level. owner = GitHub review APPROVED by authorizers.owner; agents = reviews whose body starts with APPROVED. GOZS-1373: high = @qa-eng + owner (qa-eng-claude archivado). */
export const RISK_APPROVALS = { low: { owner: false, agents: 1 }, medium: { owner: true, agents: 1 }, high: { owner: true, agents: 1 } };
const RISK_ORDER = ["low", "medium", "high"];

/** Risk level from changed paths (highest wins); a `risk:<level>` label can raise it, never lower it. */
export function classifyRisk(files, labels, risk) {
  const re = (list) => (list || []).map((s) => new RegExp(s));
  const [ignore, low, high] = [re(risk.ignore), re(risk.low), re(risk.high)];
  const paths = files.map((f) => String(f).replace(/\\/g, "/")).filter((p) => !ignore.some((r) => r.test(p)));
  let level = paths.some((p) => high.some((r) => r.test(p))) ? "high" : paths.every((p) => low.some((r) => r.test(p))) ? "low" : "medium";
  for (const l of labels || []) {
    const m = /^risk:(low|medium|high)$/.exec(l);
    if (m && RISK_ORDER.indexOf(m[1]) > RISK_ORDER.indexOf(level)) level = m[1];
  }
  return level;
}

/**
 * Approvals from PR reviews in order; a later CHANGES_REQUESTED resets them (owner by state, agents by body).
 * Only reviews on `head` count (a push revokes them, like harness-authorized); dismissed/pending agent reviews never count.
 * `head` may be a list (GOZS-1271): the head plus the commits whose approvals survive base merges (see approvalHeads).
 */
export function countApprovals(reviews, owner, head = null) {
  let ownerApproved = false;
  let agents = 0;
  const ownerLc = String(owner || "").toLowerCase();
  const heads = head == null ? null : new Set([head].flat().filter(Boolean));
  for (const r of reviews || []) {
    const commit = r.commit_id ?? r.commit?.oid ?? null;
    if (heads && !heads.has(commit)) continue;
    const login = String(r.user?.login ?? r.author?.login ?? "").toLowerCase();
    const body = String(r.body || "").trimStart();
    if (ownerLc && login === ownerLc) {
      if (r.state === "APPROVED") ownerApproved = true;
      else if (r.state === "CHANGES_REQUESTED" || r.state === "DISMISSED") ownerApproved = false;
    } else if (r.state === "DISMISSED" || r.state === "PENDING") continue;
    else if (/^APPROVED\b/.test(body)) agents++;
    else if (/^CHANGES_REQUESTED\b/.test(body)) agents = 0;
  }
  return { ownerApproved, agents };
}

/**
 * GOZS-1271: commits whose reviews still count on `head`. Walks back by first parent while every step is a
 * merge of the base branch (two parents, the second reachable from the base); a non-merge stops the walk.
 * A commit A on that chain keeps its reviews only if the PR's net patch did not change since A: every file in
 * patch(head) (head vs its merge-base with the base) is in `allowed`, or was in patch(A) with the same blob and
 * the base did not touch it between both merge-bases. So a merge can neither add code nor revert base fixes
 * (`-s ours`, merging an old base commit) without a new review; dropping a PR change back to base content is allowed.
 * `git` answers the facts: parents(sha) → [sha], isBaseAncestor(sha) → bool,
 * patch(sha) → { mergeBase, files: { path: blob | "removed" } } | null, changed(from, to) → [path] | null.
 * null = unknown (e.g. truncated). Any doubt or error drops the commit (fail-closed: `head` always counts).
 */
export function approvalHeads(head, git, allowed = []) {
  const heads = [head];
  if (!head || !git) return heads;
  const norm = (p) => String(p).replace(/\\/g, "/");
  const ok = new Set(allowed.map(norm));
  try {
    const chain = [];
    let sha = head;
    for (let i = 0; i < 50; i++) {
      const parents = git.parents(sha) || [];
      if (parents.length !== 2 || !git.isBaseAncestor(parents[1])) break;
      chain.push((sha = parents[0]));
    }
    if (chain.length === 0) return heads;
    const ph = git.patch(head);
    if (!ph) return heads;
    for (const a of chain) {
      const pa = git.patch(a);
      if (!pa) continue;
      const baseMoved = pa.mergeBase === ph.mergeBase ? [] : git.changed(pa.mergeBase, ph.mergeBase);
      if (!Array.isArray(baseMoved)) continue;
      const moved = new Set(baseMoved.map(norm));
      const approved = new Map(Object.entries(pa.files).map(([f, b]) => [norm(f), b]));
      const same = Object.entries(ph.files).every(([f, b]) => ok.has(norm(f)) || (approved.get(norm(f)) === b && !moved.has(norm(f))));
      if (same) heads.push(a);
    }
  } catch {}
  return heads;
}

/** GitHub facts for approvalHeads: PR commits (parents) + compare API (300-file cap → null). */
export function githubApprovalGit(runGh, pr) {
  const commits = parseJsonArrays(runGh(["api", "--paginate", `repos/{owner}/{repo}/pulls/${pr.number}/commits?per_page=100`]));
  const parents = new Map(commits.map((c) => [c.sha, (c.parents || []).map((p) => p.sha)]));
  const compare = (a, b) => JSON.parse(runGh(["api", `repos/{owner}/{repo}/compare/${a}...${b}`]));
  const files = (c) => (Array.isArray(c.files) && c.files.length < 300 ? c.files : null);
  return {
    parents: (sha) => parents.get(sha) || [],
    isBaseAncestor: (sha) => ["identical", "ahead"].includes(compare(sha, pr.baseRefName).status),
    patch: (sha) => {
      const c = compare(pr.baseRefName, sha);
      const list = files(c);
      const mergeBase = c.merge_base_commit?.sha;
      if (!list || !mergeBase) return null;
      const out = {};
      for (const f of list) {
        out[f.filename] = f.status === "removed" ? "removed" : f.sha;
        if (f.previous_filename) out[f.previous_filename] = "removed";
      }
      return { mergeBase, files: out };
    },
    changed: (a, b) => {
      const c = compare(a, b);
      const list = files(c);
      return list && ["identical", "ahead"].includes(c.status) ? list.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)) : null;
    },
  };
}

/** Issue id from a branch `<type>/<n>-slug` and the project prefix. */
export function issueFromBranch(branch, prefix) {
  const m = String(branch || "").match(/^[a-z]+\/(\d+)-/);
  return m && prefix ? `${prefix}-${m[1]}` : "";
}

/** Seal block written by `harness-gate.sh --pr-block`. */
export function parseSealBlock(body) {
  const m = String(body || "").match(/<!--\s*harness-seal:\s*(\{[\s\S]*?\})\s*-->/);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function parseLessons(text) {
  return String(text || "")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    });
}

function parseJsonArrays(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    // gh api --paginate concatenates JSON arrays across pages: [...][...]
    const items = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let start = -1;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === "\"") inString = false;
        continue;
      }
      if (ch === "\"") {
        inString = true;
      } else if (ch === "[") {
        if (depth === 0) start = i;
        depth++;
      } else if (ch === "]") {
        depth--;
        if (depth === 0 && start >= 0) {
          const chunk = JSON.parse(trimmed.slice(start, i + 1));
          if (Array.isArray(chunk)) items.push(...chunk);
          start = -1;
        }
      }
    }
    if (depth !== 0 || start >= 0) throw new SyntaxError("Malformed paginated JSON array");
    return items;
  }
}

/** Parse NDJSON or GitHub issue events JSON into sorted { event, label, actor, created_at } entries (authz labels + head force-pushes). */
export function parseEventsText(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [];
  const rawEvents = trimmed.startsWith("[")
    ? parseJsonArrays(trimmed)
    : trimmed
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => JSON.parse(l));

  return rawEvents
    .map((e) => ({
      event: e?.event || "",
      label: typeof e?.label === "string" ? e.label : e?.label?.name || "",
      actor: typeof e?.actor === "string" ? e.actor : e?.actor?.login || "",
      created_at: e?.created_at || "",
    }))
    .filter((e) => ((e.event === "labeled" || e.event === "unlabeled") && (e.label === "harness-authorized" || e.label === "harness-exception")) || e.event === "head_ref_force_pushed")
    .sort((a, b) => {
      const ta = Date.parse(a.created_at);
      const tb = Date.parse(b.created_at);
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
      return String(a.created_at).localeCompare(String(b.created_at));
    });
}

/**
 * Verify that `harness-authorized` was applied by `authorizers.owner` (fail-closed).
 * Only the owner may authorize; agent accounts (e.g. AgentsMultica) are rejected.
 */
export function evaluateAuthorization({ events, labels, authorizers, headAt = null, label = "harness-authorized" }) {
  const warnings = [];
  const owner = authorizers && typeof authorizers.owner === "string" ? authorizers.owner.trim() : "";
  if (!owner) {
    return {
      authorized: false,
      by: null,
      delegated_by: null,
      error: "authz: project.json has no authorizers.owner",
      warnings,
    };
  }

  const normalizedLabels = (labels || [])
    .map((l) => (typeof l === "string" ? l : l?.name))
    .filter(Boolean);
  if (!normalizedLabels.includes(label)) {
    return {
      authorized: false,
      by: null,
      delegated_by: null,
      error: `authz: missing label ${label} (only @${owner} can authorize)`,
      warnings,
    };
  }

  const relevant = [...(events || [])]
    .filter((e) => e && e.label === label && (e.event === "labeled" || e.event === "unlabeled"))
    .sort((a, b) => {
      const ta = Date.parse(a.created_at);
      const tb = Date.parse(b.created_at);
      if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return ta - tb;
      return String(a.created_at || "").localeCompare(String(b.created_at || ""));
    });

  let activeActor = null;
  let labeledAt = NaN;
  for (const ev of relevant) {
    if (ev.event === "labeled") {
      activeActor = ev.actor ? String(ev.actor).trim() : null;
      labeledAt = Date.parse(ev.created_at);
    } else if (ev.event === "unlabeled") {
      activeActor = null;
    }
  }

  // GOZS-1137: a label older than the PR head is stale on every event (a cancelled `synchronize` run must not keep it).
  const headTimes = [Date.parse(headAt), ...(events || []).filter((e) => e?.event === "head_ref_force_pushed").map((e) => Date.parse(e.created_at))].filter(Number.isFinite);
  if (activeActor && headTimes.length > 0 && !(labeledAt > Math.max(...headTimes))) {
    return { authorized: false, by: null, delegated_by: null, error: "authz: label older than PR head", warnings };
  }

  if (!activeActor) {
    return {
      authorized: false,
      by: null,
      delegated_by: null,
      error: "authz: no labeled event found",
      warnings,
    };
  }

  if (activeActor.toLowerCase() === owner.toLowerCase()) {
    return {
      authorized: true,
      by: activeActor,
      delegated_by: null,
      error: null,
      warnings,
    };
  }

  return {
    authorized: false,
    by: null,
    delegated_by: null,
    error: `authz: harness-authorized added by @${activeActor}, not an authorizer`,
    warnings,
  };
}

const VALID_CONTRAST_V2_VERDICTS = new Set(["behavioral", "duration", "tie"]);
const VALID_CLAIM_CHECK_STATES = new Set(["passed", "warn"]);

/** Compare two semantic versions `major.minor.patch`. Returns -1, 0, or 1 (-1 if malformed). */
export function compareSemver(a, b) {
  const parse = (v) => {
    const m = String(v || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const pa = parse(a);
  const pb = parse(b);
  if (!pa || !pb) return -1;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

// Corte histórico inmutable cubierto por R11 (PRs mergeados con contraste 1.0.0 antes de contrast_version 2.0.0).
// No determinar legacy por ausencia de `verdict` ni confiando en `timestamp` auto-declarado en el JSONL.
const LEGACY_R11_V1_RECORDS = Object.freeze({
  "GOZS-521": Object.freeze({
    id: "exp-mwfxvwtq",
    reports_sha256: Object.freeze({
      baseline: "283e94732d5c3b8e2ad438a06e36227d1f2d7da0a936f0783364fd1d689e691f",
      "c1-ppc-verifiable": "87b1689b268cb4ac4ba270267e5363e893e8df86e113d6323dfc93d0984f528b",
    }),
  }),
  "GOZS-522": Object.freeze({
    id: "exp-mwg1b2o1",
    reports_sha256: Object.freeze({
      baseline: "d79aa4ad24cd312bc4b9c47183a14f977f83ae9cbd00c5159dd19d5c1419999e",
      "c1-guard-bot-noreply": "3c66c7113afe011f9c140077b2fa5a1f41943ba6ce2adb88c14a80e536c5fb65",
    }),
  }),
  "GOZS-524": Object.freeze({
    id: "exp-mwgaqzey",
    reports_sha256: Object.freeze({
      baseline: "ebbbc91744994b51c4fd6af9a72e25e54a1d305093c25a375540de8b2fe7ed2e",
      "c1-guard-git-protection": "4a447821d9f6158f75aedc1aeedf47ed8a6d35b0953e9eef4d0e1a213213b676",
    }),
  }),
  "GOZS-525": Object.freeze({
    id: "exp-mwgeg5od",
    reports_sha256: Object.freeze({
      baseline: "0499ff3ce0c2b0df0c2139a898c2c6b6b8743bf4946230566e1cf84093cb8e11",
      "c1-exp-lib-filter": "878d83e9144900c4751de97600f5ed11803b52ebc652a3aaccb3ff24651a1404",
    }),
  }),
  "GOZS-529": Object.freeze({
    id: "exp-mwgnyg8x",
    reports_sha256: Object.freeze({
      baseline: "068208b47e043da61fc7a1fef03cf15b3b6374a99240f02949088c87cbc2080f",
      "c1-harness-ci-debt": "83d7dea81643f0dfe35f42dfcdd112413a205b2a2b6611263a14399caf80e03a",
    }),
  }),
});

function isLegacyR11Record(issue, ppcEntry, pr) {
  if (pr?.state !== "MERGED" || typeof pr?.mergedAt !== "string" || !pr.mergedAt.trim()) return false;
  if (!issue || !Object.prototype.hasOwnProperty.call(LEGACY_R11_V1_RECORDS, issue)) return false;
  const spec = LEGACY_R11_V1_RECORDS[issue];
  const ppc = ppcEntry?.ppc;
  if (!ppc || ppcEntry.id !== spec.id) return false;
  if (ppc.contrast_version !== "1.0.0" || ppc.verdict) return false;
  const hashes = ppc.reports_sha256;
  if (!hashes || typeof hashes !== "object") return false;
  const expectedKeys = Object.keys(spec.reports_sha256);
  const actualKeys = Object.keys(hashes);
  if (actualKeys.length !== expectedKeys.length) return false;
  return expectedKeys.every((k) => hashes[k] === spec.reports_sha256[k]);
}

/**
 * Pure evaluation. pr: { headRefName, headRefOid, body, files:[{path}], labels:[{name}], state?, mergedAt? }.
 * lessonText: content of harness/experience/<ISSUE>.jsonl at the PR head (or null).
 * baseLessonText: content of harness/experience/<ISSUE>.jsonl at the base branch (or null if absent).
 * probeReports: optional array of probe report objects.
 * events: optional sorted array of label events for `harness-authorized`.
 * headGate: `gate` of harness/project.json at the PR head, read as data (or null).
 */
export function evaluateMerge({ pr, project, lessonText, baseLessonText = null, probeReports, events, headGate = null }) {
  const errors = [];
  const warnings = [];
  let gateChange = null;
  const files = (pr.files || []).map((f) => f.path);
  const labels = (pr.labels || []).map((l) => (typeof l === "string" ? l : l.name));
  const issue = issueFromBranch(pr.headRefName, project.issue_prefix);
  let authorized_by = null;
  let delegated_by = null;

  const isCrossRepo = pr.isCrossRepository === true;
  // Sync main → develop: protected main already passed seal, lesson, CI and harness authorization on merge.
  const isSync = !isCrossRepo && pr.headRefName === "main" && pr.baseRefName === "develop";
  // Promoción develop → main: sin issue propio; las lecciones ya viajaron en cada PR a develop.
  const isPromotion = !isCrossRepo && pr.headRefName === "develop" && pr.baseRefName === "main";

  // 1. Seal: produced by harness-gate.sh on exactly the PR head commit.
  if (!isSync) {
    const seal = parseSealBlock(pr.body);
    if (!seal) errors.push("seal: PR body has no `<!-- harness-seal: {...} -->` block (paste `harness-gate.sh --pr-block`).");
    else {
      if (seal.head !== pr.headRefOid) errors.push(`seal: head ${String(seal.head).slice(0, 7)} != PR head ${String(pr.headRefOid).slice(0, 7)} (re-run harness-gate.sh on the final commit).`);
      if (seal.worktree_clean !== true) errors.push("seal: gate ran on a dirty worktree.");
      if (project.gate && seal.gate !== project.gate) {
        // GOZS-1136: the base cannot know a new gate; accept it only if the PR changes it in project.json (+ authz below).
        if (files.includes("harness/project.json") && typeof headGate === "string" && headGate === seal.gate) gateChange = { from: project.gate, to: headGate };
        else errors.push("seal: gate command differs from harness/project.json.");
      }
      if (seal.kit_version && compareSemver(seal.kit_version, "2.1.0") >= 0) {
        if (typeof seal.claim_check !== "string" || !seal.claim_check.trim()) {
          errors.push("seal: missing claim_check (required for kit_version >= 2.1.0; re-run harness-gate.sh).");
        } else if (!VALID_CLAIM_CHECK_STATES.has(seal.claim_check)) {
          errors.push(`seal: invalid claim_check "${seal.claim_check}" (expected "passed" or "warn").`);
        }
      } else if (seal.claim_check !== undefined) {
        if (typeof seal.claim_check !== "string" || !VALID_CLAIM_CHECK_STATES.has(seal.claim_check)) {
          errors.push(`seal: invalid claim_check "${String(seal.claim_check)}" (expected "passed" or "warn").`);
        }
      }
    }
  }

  // 2. Learner: the lesson travels inside the PR (merge == learned).
  const lessonPath = issue ? `harness/experience/${issue}.jsonl` : "";
  let lessons = [];
  if (isPromotion || isSync) {
    // Promoción (develop → main) mantiene sello (1) y harness (3); sync (main → develop) proviene de main protegido.
  } else if (!issue) errors.push(`learn: branch "${pr.headRefName}" has no <type>/<issue-#>-slug (or project.json has no issue_prefix).`);
  else if (!files.includes(lessonPath)) errors.push(`learn: PR does not add/update ${lessonPath} (run harness-learn.sh --lesson "...").`);
  else {
    lessons = parseLessons(lessonText).filter(Boolean).filter((e) => e.task === issue && e.lesson && e.outcome !== "rejected");
    if (lessons.length === 0) errors.push(`learn: ${lessonPath} has no valid lesson for ${issue}.`);
  }

  // 3. Harness mutations: explicit authorization + Propose-Probe-Compose evidence.
  const harnessFiles = files.filter(isHarnessPath);
  if (harnessFiles.length > 0 && !isSync) {
    if (!/^[a-z]+\/\d+-harness-/.test(pr.headRefName || "")) errors.push(`harness: ${harnessFiles.length} protected file(s) changed on a non-harness branch (${harnessFiles.slice(0, 3).join(", ")}).`);
    const authz = evaluateAuthorization({
      events: events || [],
      labels,
      authorizers: project?.authorizers,
      headAt: (pr.commits || []).at(-1)?.committedDate ?? null,
    });
    if (!authz.authorized) {
      errors.push(authz.error);
    } else {
      authorized_by = authz.by;
      delegated_by = authz.delegated_by;
    }
    if (gateChange && authz.authorized) warnings.push(`seal: gate change accepted (base "${gateChange.from}" → head "${gateChange.to}")`);
    else if (gateChange) errors.push("seal: gate command differs from harness/project.json.");
    // harness-compose.mjs añade entradas nuevas al final; el registro PPC vigente es el último.
    const ppcEntry = lessons.findLast((e) => e.outcome !== "rejected" && e.ppc && e.ppc.winner_id && e.ppc.probe_passed === true && e.ppc.promoted !== false);
    const reports = Array.isArray(probeReports) ? probeReports : [];
    for (const r of reports) {
      if (r && r.ablation === true) {
        errors.push(`ppc: probe report ${r.candidate_id || "unknown"} has ablation: true (ablation reports cannot be promoted or merged).`);
      }
    }
    if (!ppcEntry) {
      errors.push("ppc: no Propose-Probe-Compose record (harness-compose.mjs --task <ISSUE> after harness-probe.mjs).");
    } else {
      const ppc = ppcEntry.ppc;
      if (ppcEntry.ablation === true || ppc.ablation === true) {
        errors.push("ppc: ablation: true — ablation PPC records cannot be promoted or merged.");
      }
      if (Number(ppc.candidates ?? 0) < 2) {
        errors.push(`ppc: candidates count must be >= 2 for contrast evaluation (found ${ppc.candidates ?? 1}).`);
      }
      const recordedMatrix = ppc.contrast_matrix || ppc.contrast;
      if (!recordedMatrix || (Array.isArray(recordedMatrix) && recordedMatrix.length === 0)) {
        errors.push("ppc: missing contrast matrix (must include contrast verification from harness-contrast).");
      } else if (Array.isArray(recordedMatrix) && recordedMatrix.some((m) => m && m.ablation === true)) {
        errors.push("ppc: contrast_matrix contains an ablation: true entry (ablation reports cannot be promoted or merged).");
      }

      const reportsSha256 = ppc.reports_sha256;
      if (!reportsSha256 || typeof reportsSha256 !== "object" || Object.keys(reportsSha256).length === 0) {
        errors.push(`ppc: missing reports_sha256 in PPC record for ${issue}.`);
      }

      if (pr?.state !== "MERGED") {
        const baseEntries = baseLessonText ? parseLessons(baseLessonText).filter(Boolean) : [];
        const entryId = typeof ppcEntry.id === "string" ? ppcEntry.id.trim() : "";
        if (!entryId) {
          errors.push("ppc: el registro PPC evaluado no tiene id; ejecuta harness-probe + harness-compose en este PR.");
        } else if (baseEntries.some((e) => e && e.id === entryId)) {
          errors.push(`ppc: el registro ${entryId} ya existe en la base; ejecuta harness-probe + harness-compose en este PR.`);
        }

        if (reportsSha256 && typeof reportsSha256 === "object") {
          const changedFiles = new Set(files.map((f) => String(f || "").replace(/\\/g, "/")));
          for (const candId of Object.keys(reportsSha256)) {
            const expectedReportPath = `harness/experience/probes/${issue}/${candId}.json`;
            if (!changedFiles.has(expectedReportPath)) {
              errors.push(`ppc: el reporte ${candId} no se modificó en este PR (esperado ${expectedReportPath}).`);
            }
          }
        }
      }

      if (reports.length === 0) {
        errors.push(`ppc: missing probe reports in harness/experience/probes/${issue}/ (found 0 reports).`);
      } else {
        if (reportsSha256 && typeof reportsSha256 === "object") {
          for (const r of reports) {
            const candId = r.candidate_id || "unknown";
            const expectedHash = reportsSha256[candId];
            if (!expectedHash) {
              errors.push(`ppc: report ${candId} not found in reports_sha256.`);
            } else {
              const actualHash = hashReport(r);
              if (actualHash !== expectedHash) {
                errors.push(`ppc: sha256 mismatch for report ${candId}: expected ${expectedHash}, got ${actualHash}`);
              }
            }
          }
          for (const candId of Object.keys(reportsSha256)) {
            if (!reports.some((r) => r.candidate_id === candId)) {
              errors.push(`ppc: missing probe report for candidate ${candId} listed in reports_sha256.`);
            }
          }
        }

        const isLegacyRecord = isLegacyR11Record(issue, ppcEntry, pr);
        const rawContrastVersion = ppc.contrast_version;
        const contrastVersion =
          rawContrastVersion === "1.0.0" || rawContrastVersion === "2.0.0"
            ? rawContrastVersion
            : "2.0.0";

        if (rawContrastVersion && rawContrastVersion !== "2.0.0" && rawContrastVersion !== "1.0.0") {
          errors.push(`ppc: contrast_version desconocido: ${rawContrastVersion}`);
        }

        if (!isLegacyRecord) {
          if (!rawContrastVersion) {
            errors.push("ppc: PRs nuevos deben usar contrast_version 2.0.0 (encontrado ausente).");
          } else if (rawContrastVersion === "1.0.0") {
            errors.push(`ppc: PRs nuevos deben usar contrast_version 2.0.0 (encontrado ${rawContrastVersion}).`);
          }
          const verdict = typeof ppc.verdict === "string" ? ppc.verdict.trim() : "";
          if (!verdict) {
            errors.push("ppc: PRs nuevos requieren verdict (contrast_version 2.0.0).");
          } else if (!VALID_CONTRAST_V2_VERDICTS.has(verdict)) {
            errors.push(`ppc: verdict inválido "${verdict}" (esperado behavioral, duration o tie).`);
          }
        }

        // Recalcular evaluateCandidates con la versión correspondiente
        const recalculated = evaluateCandidates(reports, { version: contrastVersion });
        if (recalculated.winner_id !== ppc.winner_id) {
          errors.push(`ppc: winner_id mismatch: expected ${recalculated.winner_id}, got ${ppc.winner_id}`);
        }
        if (
          !isLegacyRecord &&
          contrastVersion === "2.0.0" &&
          typeof ppc.verdict === "string" &&
          ppc.verdict.trim() &&
          recalculated.verdict &&
          ppc.verdict.trim() !== recalculated.verdict
        ) {
          errors.push(`ppc: verdict mismatch: expected ${recalculated.verdict}, got ${ppc.verdict.trim()}`);
        }
        if (!isLegacyRecord && contrastVersion !== "2.0.0") {
          const v2Check = evaluateCandidates(reports, { version: "2.0.0" });
          if (v2Check.winner_id !== ppc.winner_id) {
            errors.push(`ppc: bajo reglas v2 el ganador esperado es ${v2Check.winner_id}, pero se registró ${ppc.winner_id}`);
          }
        }

        // Exigir que la matriz (candidate_id, score, passed, fixed) coincida exactamente con el registro
        if (Array.isArray(recordedMatrix)) {
          for (const item of recalculated.contrast_matrix) {
            const recorded = recordedMatrix.find((m) => m.candidate_id === item.candidate_id);
            if (!recorded) {
              errors.push(`ppc: contrast_matrix missing candidate ${item.candidate_id}`);
            } else {
              if (recorded.score !== item.score) {
                errors.push(`ppc: contrast score mismatch for ${item.candidate_id}: expected ${item.score}, got ${recorded.score}`);
              }
              if (Boolean(recorded.passed) !== Boolean(item.passed)) {
                errors.push(`ppc: contrast passed mismatch for ${item.candidate_id}: expected ${item.passed}, got ${recorded.passed}`);
              }
              if (contrastVersion === "2.0.0" && item.fixed !== undefined) {
                if (recorded.fixed !== item.fixed) {
                  errors.push(`ppc: contrast fixed mismatch for ${item.candidate_id}: expected ${item.fixed}, got ${recorded.fixed}`);
                }
              }
            }
          }
        }

        // Exigir que la lesson del registro sea idéntica a la que produce evaluateProbes para esos reportes
        const evaluatedProbes = evaluateProbes(reports, null, { version: contrastVersion });
        if (ppcEntry.lesson !== evaluatedProbes.lesson) {
          errors.push(`ppc: lesson mismatch: expected "${evaluatedProbes.lesson}", got "${ppcEntry.lesson}"`);
        }
      }
    }
  }

  // 4. GOZS-1165: review según riesgo. Promoción y sync se rigen por el pase develop → main.
  let risk = null;
  if (project.risk && !isSync && !isPromotion) {
    risk = classifyRisk(files, labels, project.risk);
    const need = RISK_APPROVALS[risk];
    const got = countApprovals(pr.reviews, project.authorizers?.owner, pr.approvalHeads || pr.headRefOid || null);
    if (got.agents < need.agents) errors.push(`risk: nivel ${risk} requiere ${need.agents} review(s) APPROVED de agentes (@qa-eng); hay ${got.agents}.`);
    if (need.owner && !got.ownerApproved) errors.push(`risk: nivel ${risk} requiere la aprobación de ${ownerLabel(project.authorizers)}.`);
  }

  return { mergeable: errors.length === 0, issue, harness_files: harnessFiles, authorized_by, delegated_by, risk, errors, warnings };
}

/** GOZS-1138: open measurement window = after.start <= now < start + durationDays, no closed_at. */
export function openLedgerWindow(ledger, now = Date.now()) {
  for (const e of ledger?.entries || []) {
    const start = Date.parse(e?.window?.after?.start);
    const days = Number(e?.window?.durationDays);
    if (e?.closed_at || !Number.isFinite(start) || !(days > 0)) continue;
    const end = start + days * 86400000;
    if (start <= now && now < end) return { id: e.id, until: new Date(end).toISOString() };
  }
  return null;
}

/** GOZS-1138: harness changes are frozen during an open window unless the owner labels `harness-exception` after the head. */
export function evaluateFreeze({ pr, project, ledger, events, now = Date.now() }) {
  const win = openLedgerWindow(ledger, now);
  const isSync = pr.isCrossRepository !== true && pr.headRefName === "main" && pr.baseRefName === "develop";
  if (!win || isSync || !(pr.files || []).some((f) => isHarnessPath(f.path))) return { errors: [], warnings: [] };
  const frozen = `freeze: ${win.id} window open until ${win.until}`;
  const exc = evaluateAuthorization({
    events: events || [],
    labels: pr.labels,
    authorizers: project?.authorizers,
    headAt: (pr.commits || []).at(-1)?.committedDate ?? null,
    label: "harness-exception",
  });
  if (!exc.authorized) return { errors: [`${frozen} (${exc.error.replace(/^authz: /, "")})`], warnings: [] };
  if (!/^exception:\s*\S/im.test(String(pr.body || ""))) return { errors: [`${frozen} (harness-exception needs an \`exception:\` line in the PR body)`], warnings: [] };
  return { errors: [], warnings: [`${frozen}: harness-exception by @${exc.by}; copy the exception: line to LEDGER caveat at close`] };
}

// /pulls/:n/files on large PRs exceeds Node's 1 MB default maxBuffer (spawnSync gh ENOBUFS).
export const GH_MAX_BUFFER = 64 * 1024 * 1024;

export function gh(args, exec = execFileSync, platform = process.platform) {
  const opts = { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: GH_MAX_BUFFER };
  // Windows: gh may be a .cmd/.bat shim that execFile cannot spawn without a shell.
  if (platform === "win32") return exec(`gh ${args.map((a) => `"${a}"`).join(" ")}`, { ...opts, shell: true });
  return exec("gh", args, opts);
}

/**
 * PR files via the paginated REST API: `gh pr view --json files` caps at 100 entries.
 * Fails closed when the count does not match the PR's changedFiles.
 */
export function fetchPrFiles(runGh, prNumber, changedFiles) {
  if (!prNumber) throw new Error("files: missing PR number");
  // GOZS-1143: only `filename` per page (`--jq` runs per page → `[...][...]`); patches made the payload > 1 MB.
  const raw = runGh(["api", "--paginate", `repos/{owner}/{repo}/pulls/${prNumber}/files?per_page=100`, "--jq", "map({filename})"]);
  const files = parseJsonArrays(raw).map((f) => ({ path: f.filename }));
  if (!Number.isInteger(changedFiles) || files.length !== changedFiles) {
    throw new Error(`files: paginated API returned ${files.length} file(s) but the PR reports changedFiles=${changedFiles}; refusing to evaluate an incomplete list.`);
  }
  return files;
}

const VALUE_FLAGS = new Set(["--pr-json", "--lesson-file", "--base-lesson-file", "--events-file", "--event-action", "--probes-dir", "--probes-file", "--base"]);

function readFlagValue(argv, flag) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === flag) return argv[i + 1] ?? "";
    if (argv[i].startsWith(`${flag}=`)) return argv[i].slice(flag.length + 1);
  }
  return "";
}

/** Allowed base refs for `--local` diff evaluation (defense in depth against arbitrary `--base HEAD`). */
export function allowedLocalBaseRefs(project) {
  const names = new Set(["main", "develop"]);
  const cfg = typeof project?.default_base_branch === "string" ? project.default_base_branch.trim() : "";
  if (/^[A-Za-z0-9._/-]+$/.test(cfg) && !cfg.includes("..") && !cfg.startsWith("/") && !cfg.endsWith("/") && cfg !== "HEAD") {
    names.add(cfg);
  }
  const refs = new Set();
  for (const name of names) {
    refs.add(`origin/${name}`);
    refs.add(name);
  }
  return refs;
}

/** Resolves and validates the base ref for `--local` checks. Fails closed on disallowed or missing explicit `--base`. */
export function resolveLocalBaseRef(root, project, requestedBase = "", hasExplicitBase = Boolean(requestedBase)) {
  const allowed = allowedLocalBaseRefs(project);
  const verifyRef = (ref) => {
    try {
      execFileSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: root, stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  if (hasExplicitBase) {
    const ref = String(requestedBase || "").trim();
    if (!ref || !allowed.has(ref)) {
      return { ok: false, error: `invalid --base ref "${ref}": allowed base refs are ${[...allowed].join(", ")}` };
    }
    if (!verifyRef(ref)) {
      return { ok: false, error: `base ref "${ref}" does not exist in git repository` };
    }
    return { ok: true, baseRef: ref };
  }
  const defaultBranch = typeof project?.default_base_branch === "string" ? project.default_base_branch.trim() : "";
  const candidates = [];
  if (defaultBranch && allowed.has(defaultBranch)) {
    candidates.push(`origin/${defaultBranch}`, defaultBranch);
  }
  candidates.push("origin/main", "main");
  for (const candidate of new Set(candidates)) {
    if (verifyRef(candidate)) return { ok: true, baseRef: candidate };
  }
  return { ok: true, baseRef: "main" };
}

function readBaseLessonFromGit(root, baseRef, issue) {
  if (!issue) return null;
  try {
    const mergeBase = execFileSync("git", ["merge-base", baseRef, "HEAD"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!mergeBase) return null;
    return execFileSync("git", ["show", `${mergeBase}:harness/experience/${issue}.jsonl`], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return null;
  }
}

function resolveBaseLessonForPr(root, pr, issue, baseLessonFile) {
  if (baseLessonFile) {
    return existsSync(baseLessonFile) ? readFileSync(baseLessonFile, "utf8") : null;
  }
  if (!issue || pr?.state === "MERGED") return null;
  const baseName = pr?.baseRefName || "main";
  for (const ref of [`origin/${baseName}`, baseName]) {
    try {
      const refOid = execFileSync("git", ["rev-parse", "--verify", ref], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      const headOid = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (refOid && headOid && refOid !== headOid) {
        try {
          return execFileSync("git", ["show", `${ref}:harness/experience/${issue}.jsonl`], {
            cwd: root,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          });
        } catch {
          return null;
        }
      }
      break;
    } catch {}
  }
  const localBasePath = path.join(root, "harness", "experience", `${issue}.jsonl`);
  return existsSync(localBasePath) ? readFileSync(localBasePath, "utf8") : null;
}

function findSelector(argv) {
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE_FLAGS.has(a)) {
      i++;
      continue;
    }
    if (!a.startsWith("--")) return a;
  }
  return undefined;
}

export function main(argv, deps = {}) {
  const runGh = deps.runGh || gh;
  const json = argv.includes("--json");
  const val = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : "";
  };
  let root;
  try {
    root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    root = process.cwd();
  }
  const project = JSON.parse(readFileSync(path.join(root, "harness", "project.json"), "utf8"));

  if (argv.includes("--local")) {
    let branch = "";
    try {
      branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    } catch {}
    const issue = issueFromBranch(branch, project.issue_prefix);

    const hasExplicitBase = argv.some((a) => a === "--base" || a.startsWith("--base="));
    const requestedBase = readFlagValue(argv, "--base");
    const resolvedBase = resolveLocalBaseRef(root, project, requestedBase, hasExplicitBase);
    if (!resolvedBase.ok) {
      process.stderr.write(`[harness-gate error] ${resolvedBase.error}\n`);
      process.exit(1);
    }
    const baseRef = resolvedBase.baseRef;

    let diffFiles = [];
    try {
      const diff1 = execFileSync("git", ["diff", "--name-only", `${baseRef}...HEAD`], { cwd: root, encoding: "utf8" });
      const diff2 = execFileSync("git", ["diff", "--name-only", "HEAD"], { cwd: root, encoding: "utf8" });
      const diff3 = execFileSync("git", ["ls-files", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" });
      diffFiles = [...new Set((diff1 + "\n" + diff2 + "\n" + diff3).split("\n").map((f) => f.trim()).filter(Boolean))];
    } catch {
      diffFiles = [];
    }

    const harnessFiles = diffFiles.filter(isHarnessPath);
    if (harnessFiles.length === 0 || !issue) {
      process.exit(0);
    }

    if (!/^[a-z]+\/\d+-harness-/.test(branch)) {
      process.stderr.write(`[harness-gate error] ${harnessFiles.length} protected harness file(s) changed on a non-harness branch: ${branch}\n`);
      process.exit(1);
    }

    const lessonPath = path.join(root, "harness", "experience", `${issue}.jsonl`);
    if (!existsSync(lessonPath)) {
      process.stderr.write(`[harness-gate error] Missing lesson file: ${lessonPath}\n`);
      process.exit(1);
    }
    const localLessonText = readFileSync(lessonPath, "utf8");

    const probesDir = path.join(root, "harness", "experience", "probes", issue);
    let localProbeReports = [];
    if (existsSync(probesDir)) {
      localProbeReports = readdirSync(probesDir).filter((f) => f.endsWith(".json")).map((f) => {
        try { return JSON.parse(readFileSync(path.join(probesDir, f), "utf8")); } catch { return null; }
      }).filter(Boolean);
    }

    const mockPr = {
      headRefName: branch,
      headRefOid: "HEAD",
      body: "<!-- harness-seal: {} -->",
      files: diffFiles.map((p) => ({ path: p })),
      labels: [{ name: "harness-authorized" }],
    };

    const baseLessonText = readBaseLessonFromGit(root, baseRef, issue);
    const evalResult = evaluateMerge({ pr: mockPr, project, lessonText: localLessonText, baseLessonText, probeReports: localProbeReports });
    // risk: los reviews llegan después de abrir el PR (GOZS-1165).
    const ppcErrors = evalResult.errors.filter(
      (e) => !e.startsWith("seal:") && !e.startsWith("harness: missing label") && !e.startsWith("authz:") && !e.startsWith("risk:")
    );
    if (ppcErrors.length > 0) {
      process.stderr.write(`[harness-gate error] Harness PPC verification failed:\n- ${ppcErrors.join("\n- ")}\n`);
      process.exit(1);
    }

    process.stdout.write(`[harness-gate] Harness PPC verified for ${issue} (${localProbeReports.length} probes recalculated).\n`);
    process.exit(0);
  }

  let pr;
  let lessonText = null;
  let baseLessonText = null;
  const selector = findSelector(argv);
  const prJsonPath = val("--pr-json");
  const baseLessonFile = val("--base-lesson-file");
  if (prJsonPath) {
    // En modo --pr-json el estado de merge (state, mergedAt) sale del archivo; en CI la fuente de verdad es la API de GitHub.
    pr = JSON.parse(readFileSync(prJsonPath, "utf8"));
    if (val("--lesson-file") && existsSync(val("--lesson-file"))) lessonText = readFileSync(val("--lesson-file"), "utf8");
    if (baseLessonFile && existsSync(baseLessonFile)) baseLessonText = readFileSync(baseLessonFile, "utf8");
  } else {
    if (!selector) {
      process.stderr.write("usage: harness-merge-check.mjs <pr> [--json]\n");
      process.exit(2);
    }
    pr = JSON.parse(runGh(["pr", "view", selector, "--json", "number,headRefName,headRefOid,baseRefName,isCrossRepository,body,changedFiles,labels,state,mergedAt,commits"]));
    try {
      pr.files = fetchPrFiles(runGh, pr.number, pr.changedFiles);
    } catch (err) {
      process.stderr.write(`[harness-merge-check BLOCKED]\n- ${String(err.message || err).split("\n")[0]}\n`);
      process.exit(1);
    }
    if (project.risk) {
      try {
        pr.reviews = parseJsonArrays(runGh(["api", "--paginate", `repos/{owner}/{repo}/pulls/${pr.number}/reviews?per_page=100`]));
      } catch (err) {
        process.stderr.write(`[harness-merge-check BLOCKED]\n- risk: could not fetch PR reviews: ${String(err.message || err).split("\n")[0]}\n`);
        process.exit(1);
      }
      // GOZS-1271: las aprobaciones sobreviven a merges de la base; ante cualquier error, solo cuenta el head.
      try {
        pr.approvalHeads = approvalHeads(pr.headRefOid, githubApprovalGit(runGh, pr), project.risk.base_merge_files || []);
      } catch {}
    }
    const issue = issueFromBranch(pr.headRefName, project.issue_prefix);
    if (issue) {
      try {
        lessonText = runGh(["api", "-H", "Accept: application/vnd.github.raw", `repos/{owner}/{repo}/contents/harness/experience/${issue}.jsonl?ref=${pr.headRefOid}`]);
      } catch {
        lessonText = null;
      }
      baseLessonText = resolveBaseLessonForPr(root, pr, issue, baseLessonFile);
    }
  }

  let probeReports = [];
  if (val("--probes-dir")) {
    const dir = path.resolve(val("--probes-dir"));
    if (existsSync(dir)) {
      probeReports = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => {
        try { return JSON.parse(readFileSync(path.join(dir, f), "utf8")); } catch { return null; }
      }).filter(Boolean);
    }
  } else if (val("--probes-file")) {
    const file = path.resolve(val("--probes-file"));
    if (existsSync(file)) {
      try {
        const parsed = JSON.parse(readFileSync(file, "utf8"));
        probeReports = Array.isArray(parsed) ? parsed : [parsed];
      } catch {}
    }
  } else {
    const issue = issueFromBranch(pr.headRefName, project.issue_prefix);
    if (issue) {
      // En PRs no mergeados evaluados vía <pr>/CI, el checkout local es la base: leer probes solo del head del PR.
      const readFromLocalProbesDir = pr?.state === "MERGED" || Boolean(prJsonPath);
      if (readFromLocalProbesDir) {
        const localProbesDir = path.join(root, "harness", "experience", "probes", issue);
        if (existsSync(localProbesDir)) {
          probeReports = readdirSync(localProbesDir).filter((f) => f.endsWith(".json")).map((f) => {
            try { return JSON.parse(readFileSync(path.join(localProbesDir, f), "utf8")); } catch { return null; }
          }).filter(Boolean);
        }
      }
      if (probeReports.length === 0 && pr && pr.files) {
        const probeFiles = (pr.files || []).filter((f) => {
          const p = String(f.path || "").replace(/\\/g, "/");
          return p.startsWith(`harness/experience/probes/${issue}/`) && p.endsWith(".json");
        });
        for (const pf of probeFiles) {
          const relPath = String(pf.path || "").replace(/\\/g, "/");
          let content = null;
          if (pr.headRefOid) {
            try {
              content = execFileSync("git", ["show", `${pr.headRefOid}:${relPath}`], {
                cwd: root,
                encoding: "utf8",
                stdio: ["ignore", "pipe", "ignore"],
              });
            } catch {}
          }
          if (!content && pr.headRefOid) {
            try {
              content = runGh(["api", "-H", "Accept: application/vnd.github.raw", `repos/{owner}/{repo}/contents/${relPath}?ref=${pr.headRefOid}`]);
            } catch {}
          }
          if (content) {
            try {
              probeReports.push(JSON.parse(content));
            } catch {}
          }
        }
      }
    }
  }

  const isSyncPr = pr.isCrossRepository !== true && pr.headRefName === "main" && pr.baseRefName === "develop";
  const harnessFiles = (pr.files || []).map((f) => f.path).filter(isHarnessPath);
  const hasAuthorizedLabel = (pr.labels || []).some((l) => (typeof l === "string" ? l : l?.name) === "harness-authorized");
  const eventAction = val("--event-action");
  const prNumber = pr.number || (/^\d+$/.test(String(selector || "")) ? Number(selector) : null);

  let revokeError = null;
  let revokedOnSync = false;
  if (eventAction === "synchronize" && harnessFiles.length > 0 && !isSyncPr && hasAuthorizedLabel) {
    try {
      if (!prNumber) throw new Error("missing PR number");
      runGh(["api", "-X", "DELETE", `repos/{owner}/{repo}/issues/${prNumber}/labels/harness-authorized`]);
      process.stdout.write("[harness-merge-check] harness-authorized revoked: new commits require re-authorization\n");
      pr = {
        ...pr,
        labels: (pr.labels || []).filter((l) => (typeof l === "string" ? l : l?.name) !== "harness-authorized"),
      };
      revokedOnSync = true;
    } catch {
      revokeError = "authz: could not revoke stale authorization";
    }
  }

  let events = [];
  const eventsFile = val("--events-file");
  if (eventsFile) {
    try {
      events = parseEventsText(readFileSync(eventsFile, "utf8"));
    } catch (err) {
      process.stderr.write(`[harness-merge-check] could not read events file: ${String(err.message || err).split("\n")[0]}\n`);
      process.exit(1);
    }
  } else if (!prJsonPath && harnessFiles.length > 0 && !isSyncPr && !revokeError && !revokedOnSync) {
    try {
      if (!prNumber) throw new Error("missing PR number");
      const rawEvents = runGh(["api", "--paginate", `repos/{owner}/{repo}/issues/${prNumber}/events?per_page=100`]);
      events = parseEventsText(rawEvents);
    } catch (err) {
      process.stderr.write(`[harness-merge-check] could not fetch PR events: ${String(err.message || err).split("\n")[0]}\n`);
      process.exit(1);
    }
  }

  // GOZS-1136: a PR that changes the gate seals with the new one; read the head's gate as data (fail-closed on error).
  let headGate = null;
  const prSeal = parseSealBlock(pr.body);
  if (!prJsonPath && prSeal && project.gate && prSeal.gate !== project.gate && (pr.files || []).some((f) => f.path === "harness/project.json")) {
    try {
      headGate = JSON.parse(runGh(["api", "-H", "Accept: application/vnd.github.raw", `repos/{owner}/{repo}/contents/harness/project.json?ref=${pr.headRefOid}`])).gate ?? null;
    } catch {}
  }

  const result = evaluateMerge({ pr, project, lessonText, baseLessonText, probeReports, events, headGate });
  const ledgerPath = path.join(root, "docs", "harness-library", "LEDGER.json");
  if (existsSync(ledgerPath)) {
    let ledger = null;
    try {
      ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
    } catch {
      result.errors.push("freeze: could not parse docs/harness-library/LEDGER.json");
    }
    const freeze = evaluateFreeze({ pr, project, ledger, events });
    result.errors.push(...freeze.errors);
    result.warnings.push(...freeze.warnings);
    result.mergeable = result.errors.length === 0;
  }
  for (const w of result.warnings) process.stderr.write(`[harness-merge-check warn] ${w}
`);
  if (revokeError) {
    result.mergeable = false;
    result.authorized_by = null;
    result.delegated_by = null;
    result.errors = [revokeError, ...result.errors.filter((e) => !e.startsWith("authz:"))];
  }

  // Commit status on the PR head: visible evidence, and a required check once branch protection exists.
  if (argv.includes("--post-status") && pr.headRefOid) {
    const state = result.mergeable ? "success" : "failure";
    const okMsg = isSyncPr
      ? "sync main → develop verified"
      : result.authorized_by
        ? `seal, lesson, PPC verified; authorized by @${result.authorized_by}`
        : "seal, lesson and PPC verified";
    const riskTag = result.risk ? `[riesgo ${result.risk}] ` : "";
    const description = (riskTag + (result.mergeable ? okMsg : result.errors[0] || "blocked")).slice(0, 140);
    try {
      runGh(["api", "-X", "POST", `repos/{owner}/{repo}/statuses/${pr.headRefOid}`, "-f", `state=${state}`, "-f", "context=harness/merge-check", "-f", `description=${description}`]);
    } catch (err) {
      process.stderr.write(`[harness-merge-check] could not post status: ${String(err.message || err).split("\n")[0]}\n`);
    }
  }
  if (json) process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  else if (result.mergeable) {
    process.stdout.write(
      isSyncPr
        ? `[harness-merge-check OK] sync main → develop verified.\n`
        : `[harness-merge-check OK] ${result.issue}: seal, lesson${result.harness_files.length ? `, PPC and authorization (authorized by @${result.authorized_by})` : ""} verified.\n`
    );
  }
  else process.stderr.write(`[harness-merge-check BLOCKED]\n- ${result.errors.join("\n- ")}\n`);
  process.exit(result.mergeable ? 0 : 1);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2));
}
