#!/usr/bin/env bash
# Full gate: append-only, drift + encoding, issue lesson, project gate commands, writes .harness/complete.json.
#
# Usage:
#   harness-gate.sh                 run the gate and write the seal
#   harness-gate.sh --verify        exit 0 only if the seal matches HEAD + working tree
#   harness-gate.sh --pr-block      print the seal block to paste in the PR body (required by gh pr create / merge)
#   harness-gate.sh --quick         intermediate check: `gate_quick` from project.json (related tests only), NO seal
#   harness-gate.sh --preflight     quick checks only (migrations, drift, claim-check, `gate_preflight` of project.json):
#                                   no lesson needed, no turn taken, no stages, NO seal. harness-ship runs it first.
#   harness-gate.sh --all           run every test project even when the diff would skip some (or HARNESS_GATE_ALL=1)

set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KIT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
RENDER_SCRIPT="$SCRIPT_DIR/harness-render.mjs"

BASE_REF="${HARNESS_BASE_REF:-origin/main}"
EXPLICIT_BASE=""
OVERLAY_DIR=""
VERIFY_ONLY=false
PR_BLOCK=false
QUICK=false
PREFLIGHT=false
GATE_ALL=false

while [ $# -gt 0 ]; do
  case "$1" in
    --verify|--verify-seal|--check-seal)
      VERIFY_ONLY=true
      shift
      ;;
    --pr-block)
      PR_BLOCK=true
      shift
      ;;
    --quick)
      QUICK=true
      shift
      ;;
    --preflight)
      PREFLIGHT=true
      shift
      ;;
    --all)
      GATE_ALL=true
      shift
      ;;
    --base)
      BASE_REF="${2:-}"
      EXPLICIT_BASE="${2:-}"
      shift 2 || shift
      ;;
    --base=*)
      BASE_REF="${1#--base=}"
      EXPLICIT_BASE="${1#--base=}"
      shift
      ;;
    --overlay)
      OVERLAY_DIR="${2:-}"
      shift 2 || shift
      ;;
    --overlay=*)
      OVERLAY_DIR="${1#--overlay=}"
      shift
      ;;
    *)
      shift
      ;;
  esac
done

if [ -z "$OVERLAY_DIR" ]; then
  OVERLAY_DIR="$REPO_ROOT/harness"
fi
PROJECT_JSON="$OVERLAY_DIR/project.json"
COMPLETE_JSON="$REPO_ROOT/.harness/complete.json"

# Mode: print the PR seal block (only for a valid seal on a clean, committed tree)
if [ "$PR_BLOCK" = true ]; then
  if ! bash "$0" --verify >/dev/null; then
    echo "ERROR: no valid seal for HEAD. Run harness-gate.sh first." >&2
    exit 1
  fi
  node -e '
    const seal = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    if (seal.worktree_clean !== true) {
      process.stderr.write("ERROR: seal was produced on a dirty worktree. Commit, then re-run harness-gate.sh.\n");
      process.exit(1);
    }
    const block = {
      ...(seal.kit_version ? { kit_version: seal.kit_version } : {}),
      head: seal.head,
      fingerprint: seal.fingerprint,
      gate: seal.gate,
      worktree_clean: true,
      issue: seal.issue || "",
      ...(seal.claim_check ? { claim_check: seal.claim_check } : {}),
      ...(seal.verified_layers && seal.verified_layers["e2e-smoke"] && seal.verified_layers["e2e-smoke"] !== "skipped"
        ? { verified_layers: { "e2e-smoke": seal.verified_layers["e2e-smoke"] } }
        : {}),
      passed_at: seal.passed_at,
    };
    process.stdout.write("<!-- harness-seal: " + JSON.stringify(block) + " -->\n");
    process.stdout.write("Harness seal: `" + seal.fingerprint + "` on `" + seal.head.slice(0, 7) + "` (" + seal.gate + ")\n");
  ' "$COMPLETE_JSON"
  exit $?
fi

# Mode: Verify existing seal
if [ "$VERIFY_ONLY" = true ]; then
  node -e '
    const fs = require("fs");
    const path = require("path");
    const crypto = require("crypto");
    const { execSync } = require("child_process");

    const repoRoot = process.argv[1];
    const sealPath = process.argv[2];

    if (!fs.existsSync(sealPath)) {
      process.stdout.write(JSON.stringify({ seal_valid: false, reason: "missing complete.json" }) + "\n");
      process.exit(1);
    }

    let seal;
    try {
      seal = JSON.parse(fs.readFileSync(sealPath, "utf8"));
    } catch {
      process.stdout.write(JSON.stringify({ seal_valid: false, reason: "corrupted complete.json" }) + "\n");
      process.exit(1);
    }

    let head = "0000000000000000000000000000000000000000";
    try {
      head = execSync("git rev-parse HEAD", { cwd: repoRoot, encoding: "utf8" }).trim();
    } catch {}

    let diff = "";
    try {
      diff = execSync("git diff HEAD", { cwd: repoRoot, encoding: "utf8" });
    } catch {}

    let status = "";
    try {
      status = execSync("git status --porcelain", { cwd: repoRoot, encoding: "utf8" });
    } catch {}

    const combinedDiff = diff + status;
    const payload = `${head}\n${combinedDiff}\n${seal.gate}`;
    const currentFingerprint = crypto.createHash("sha1").update(payload, "utf8").digest("hex").slice(0, 16);

    const isValid = (currentFingerprint === seal.fingerprint);
    process.stdout.write(JSON.stringify({
      seal_valid: isValid,
      fingerprint: seal.fingerprint,
      current: currentFingerprint
    }) + "\n");

    if (!isValid) {
      process.exit(1);
    }
  ' "$REPO_ROOT" "$COMPLETE_JSON"
  exit $?
fi

# Portable monotonic-ish wall-clock helper in milliseconds (Linux + Windows Git Bash + macOS).
now_ms() {
  local ms
  ms="$(date +%s%3N 2>/dev/null || true)"
  if [[ "$ms" =~ ^[0-9]{13,}$ ]]; then
    printf '%s' "$ms"
  else
    node -e 'process.stdout.write(String(Date.now()))'
  fi
}

GATE_START_MS="$(now_ms)"

# Telemetría v5: one gate-runs.jsonl row (failed_stage "preflight:<name>") for a cut before the stages. It only
# records: no output, never fails, and the caller keeps its own message and exit code.
# GOZS-1897: the same `layers_ms` goes to every row (cut, declared pre-flight and full gate).
layers_arg() {
  printf 'migrations=%s,drift=%s,lesson=%s,ppc=%s,claim_check=%s' "${LAYER_MIGRATIONS_MS:-0}" "${LAYER_DRIFT_MS:-0}" \
    "${LAYER_LESSON_MS:-0}" "${LAYER_PPC_MS:-0}" "${LAYER_CLAIM_CHECK_MS:-0}"
}

record_preflight() {
  node "$SCRIPT_DIR/harness-gate-runner.mjs" --repo "$REPO_ROOT" --record-preflight "$1" \
    --started-ms "$GATE_START_MS" --exit-code "${2:-1}" \
    --layers "$(layers_arg)" \
    >/dev/null 2>&1 || true
  # harness-ship reads this line to say which quick check stopped it (a cut before the stages is not an attempt).
  if [ "$PREFLIGHT" = true ]; then
    echo "[harness-gate] PRE-FLIGHT $1 FALLÓ: es un chequeo previo, NO cuenta como intento de gate (no se pidió turno ni corrieron las etapas)." >&2
  fi
}

# Quick checks declared in project.json (`gate_preflight`) whose paths the diff touches. The runner prints why
# one failed and leaves its own gate-runs.jsonl row (preflight:<name>).
run_declared_preflight() {
  local args=(--repo "$REPO_ROOT" --project "$PROJECT_JSON" --preflight-checks --layers "$(layers_arg)")
  if [ -n "$EXPLICIT_BASE" ]; then
    args+=(--base "$EXPLICIT_BASE")
  fi
  node "$SCRIPT_DIR/harness-gate-runner.mjs" "${args[@]}"
}

LAYER_MIGRATIONS_MS=0
LAYER_DRIFT_MS=0
LAYER_LESSON_MS=0
LAYER_PPC_MS=0
LAYER_CLAIM_CHECK_MS=0
LAYER_GATE_MS=0
LAYER_E2E_SMOKE_MS=0

# 1. Check append-only migrations in supabase/migrations/
T0="$(now_ms)"
RESOLVED_BASE=""
if git rev-parse --verify "$BASE_REF" >/dev/null 2>&1; then
  RESOLVED_BASE="$BASE_REF"
elif git rev-parse --verify "origin/main" >/dev/null 2>&1; then
  RESOLVED_BASE="origin/main"
elif git rev-parse --verify "main" >/dev/null 2>&1; then
  RESOLVED_BASE="main"
elif git rev-parse --verify "HEAD~1" >/dev/null 2>&1; then
  RESOLVED_BASE="HEAD~1"
fi

# Append-only protects the migrations some environment already ran: production (origin/main / main) and, when the
# project integrates on another branch (default_base_branch in project.json, e.g. develop, which deploys to dev),
# that branch too. A migration that exists only on the working branch may still be renamed or fixed.
MIGRATION_PROD_REF=""
if git rev-parse --verify "origin/main" >/dev/null 2>&1; then
  MIGRATION_PROD_REF="origin/main"
elif git rev-parse --verify "main" >/dev/null 2>&1; then
  MIGRATION_PROD_REF="main"
fi

MIGRATION_INTEGRATION_BRANCH="$(node -e '
  try {
    const raw = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).default_base_branch;
    const name = typeof raw === "string" ? raw.trim() : "";
    if (/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(name) && name !== "main") process.stdout.write(name);
  } catch {}
' "$PROJECT_JSON" 2>/dev/null || true)"
MIGRATION_INTEGRATION_REF=""
if [ -n "$MIGRATION_INTEGRATION_BRANCH" ]; then
  if git rev-parse --verify "origin/$MIGRATION_INTEGRATION_BRANCH" >/dev/null 2>&1; then
    MIGRATION_INTEGRATION_REF="origin/$MIGRATION_INTEGRATION_BRANCH"
  elif git rev-parse --verify "$MIGRATION_INTEGRATION_BRANCH" >/dev/null 2>&1; then
    MIGRATION_INTEGRATION_REF="$MIGRATION_INTEGRATION_BRANCH"
  fi
fi

MIGRATION_CHANGES=""
MIGRATION_COMPARED=false

# Collects the staged and working-tree changes of supabase/migrations/ against one frozen ref:
#  - against the merge-base with HEAD: anything the ref already had that is now modified, deleted or renamed;
#  - against the tip of the ref: a file that reached it by another route (a squash merge leaves no merge-base
#    trace) and differs here. Files the ref has and this branch simply does not have yet are not a change.
collect_migration_changes() {
  local ref="$1" merge_base tip tip_changes status file
  [ -n "$ref" ] || return 0
  merge_base="$(git merge-base "$ref" HEAD 2>/dev/null || true)"
  [ -n "$merge_base" ] || return 0
  MIGRATION_COMPARED=true
  MIGRATION_CHANGES="$(printf '%s\n%s\n%s' "$MIGRATION_CHANGES" \
    "$(git -c core.quotepath=false diff --cached --name-status "$merge_base" -- supabase/migrations/ 2>/dev/null || true)" \
    "$(git -c core.quotepath=false diff --name-status "$merge_base" -- supabase/migrations/ 2>/dev/null || true)")"
  tip="$(git rev-parse --verify "$ref^{commit}" 2>/dev/null || true)"
  if [ -z "$tip" ] || [ "$tip" = "$merge_base" ]; then
    return 0
  fi
  tip_changes="$(printf '%s\n%s' \
    "$(git -c core.quotepath=false diff --no-renames --cached --name-status "$tip" -- supabase/migrations/ 2>/dev/null || true)" \
    "$(git -c core.quotepath=false diff --no-renames --name-status "$tip" -- supabase/migrations/ 2>/dev/null || true)")"
  while IFS=$'\t' read -r status file; do
    if [ "$status" = "M" ] && [ -n "$file" ] && ! git cat-file -e "$merge_base:$file" 2>/dev/null; then
      MIGRATION_CHANGES="$(printf '%s\nM\t%s' "$MIGRATION_CHANGES" "$file")"
    fi
  done <<< "$tip_changes"
  return 0
}

collect_migration_changes "$MIGRATION_PROD_REF"
collect_migration_changes "$MIGRATION_INTEGRATION_REF"
if [ "$MIGRATION_COMPARED" != true ] && [ -z "$MIGRATION_PROD_REF" ] && [ -n "$RESOLVED_BASE" ]; then
  collect_migration_changes "$RESOLVED_BASE"
fi
if [ "$MIGRATION_COMPARED" != true ]; then
  MIGRATION_CHANGES="$(printf '%s\n%s' \
    "$(git -c core.quotepath=false diff --cached --name-status HEAD -- supabase/migrations/ 2>/dev/null || true)" \
    "$(git -c core.quotepath=false diff --name-status HEAD -- supabase/migrations/ 2>/dev/null || true)")"
fi

ALTERED_MIGRATIONS="$(printf '%s\n' "$MIGRATION_CHANGES" | grep -v '^[[:space:]]*$' | grep -E '^[MDR]' | sort -u || true)"

# One-shot exception (`migration_append_only_exceptions` in project.json: [{ file, frozen_blob, issue }]), same
# criterion as the guard: only an in-place edit (M) of that file, and only while every frozen ref that has it (and its
# merge-base with HEAD) still holds exactly frozen_blob. Once the fix is merged the blob changes and it freezes again.
if [ -n "$ALTERED_MIGRATIONS" ] && [ -f "$PROJECT_JSON" ]; then
  KEPT_MIGRATIONS=""
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    status="$(printf '%s' "$line" | cut -f1)"
    file="$(printf '%s' "$line" | cut -f2)"
    blob=""
    if [ "$status" = "M" ]; then
      blob="$(node -e '
        try {
          const list = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).migration_append_only_exceptions;
          const e = (Array.isArray(list) ? list : []).find((x) => x && x.file === process.argv[2]);
          const b = e && typeof e.frozen_blob === "string" ? e.frozen_blob.trim().toLowerCase() : "";
          if (/^[0-9a-f]{40}$/.test(b)) process.stdout.write(b);
        } catch {}
      ' "$PROJECT_JSON" "$file" 2>/dev/null || true)"
    fi
    excepted=false
    if [ -n "$blob" ]; then
      excepted=true
      seen=false
      for ref in "$MIGRATION_PROD_REF" "$MIGRATION_INTEGRATION_REF"; do
        [ -n "$ref" ] || continue
        mb="$(git merge-base "$ref" HEAD 2>/dev/null || true)"
        for commit in "$ref" "$mb"; do
          [ -n "$commit" ] || continue
          found="$(git rev-parse --verify --quiet "$commit:$file" 2>/dev/null || true)"
          [ -n "$found" ] || continue
          seen=true
          [ "$found" = "$blob" ] || excepted=false
        done
      done
      [ "$seen" = true ] || excepted=false
    fi
    if [ "$excepted" = true ]; then
      echo "Aviso: $file se edita en su lugar por la excepción única de project.json (migration_append_only_exceptions)." >&2
    else
      KEPT_MIGRATIONS="$(printf '%s\n%s' "$KEPT_MIGRATIONS" "$line")"
    fi
  done <<< "$ALTERED_MIGRATIONS"
  ALTERED_MIGRATIONS="$(printf '%s\n' "$KEPT_MIGRATIONS" | grep -v '^[[:space:]]*$' || true)"
fi

if [ -n "$ALTERED_MIGRATIONS" ]; then
  echo "ERROR: Migrations are strictly append-only! The following migration(s) were modified or deleted:" >&2
  echo "$ALTERED_MIGRATIONS" >&2
  if [ -n "$MIGRATION_INTEGRATION_REF" ]; then
    echo "Una migración queda congelada cuando llega a main o a $MIGRATION_INTEGRATION_BRANCH, porque algún entorno ya la corrió. Creá una migración nueva; solo se corrige la que existe nada más que en tu rama." >&2
  fi
  [ "$QUICK" = true ] || record_preflight migrations
  exit 1
fi
LAYER_MIGRATIONS_MS="$(( $(now_ms) - T0 ))"

# 1b. Quick mode (GOZS-1131): `gate_quick` with HARNESS_BASE = resolved base; never writes the seal, so the
# pre-PR seal keeps running the full gate (zero stale claims).
if [ "$QUICK" = true ]; then
  QUICK_CMD="$(node -e '
    try { process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).gate_quick || ""); } catch {}
  ' "$PROJECT_JSON")"
  if [ -z "$QUICK_CMD" ]; then
    echo "ERROR: --quick needs \"gate_quick\" in $PROJECT_JSON" >&2
    exit 1
  fi
  export HARNESS_BASE="${RESOLVED_BASE:-HEAD}"
  echo "[harness-gate] Quick gate (sin sello, base $HARNESS_BASE): $QUICK_CMD"
  eval "$QUICK_CMD"
  echo "[harness-gate] Quick gate OK. No es el sello: antes del PR corré harness-ship (suite completa)."
  exit 0
fi

# 2. Check harness drift
T0="$(now_ms)"
if [ -f "$RENDER_SCRIPT" ] && [ -f "$OVERLAY_DIR/harness.json" ]; then
  echo "[harness-gate] Verifying harness drift..."
  RENDER_ARGS=(--check)
  if [ -n "$OVERLAY_DIR" ]; then
    RENDER_ARGS+=( "$OVERLAY_DIR" )
  fi
  if ! node "$RENDER_SCRIPT" "${RENDER_ARGS[@]}"; then
    echo "ERROR: Harness drift detected! Run harness-render.mjs to re-sync runtime artifacts." >&2
    record_preflight drift
    exit 1
  fi
fi
LAYER_DRIFT_MS="$(( $(now_ms) - T0 ))"

# 2b. Learner: a branch <type>/<n>-slug must carry its lesson in harness/experience/<PREFIX>-<n>.jsonl
T0="$(now_ms)"
ISSUE_ID="$(node -e '
  const fs = require("fs");
  let prefix = "";
  try { prefix = JSON.parse(fs.readFileSync(process.argv[1], "utf8")).issue_prefix || ""; } catch {}
  const m = String(process.argv[2] || "").match(/^[a-z]+\/(\d+)-/);
  process.stdout.write(prefix && m ? prefix + "-" + m[1] : "");
' "$PROJECT_JSON" "$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")")"
if [ -n "$ISSUE_ID" ] && [ "$PREFLIGHT" != true ]; then
  LESSON_FILE="$OVERLAY_DIR/experience/$ISSUE_ID.jsonl"
  if ! node -e '
    const fs = require("fs");
    const [file, issue] = process.argv.slice(1);
    if (!fs.existsSync(file)) process.exit(1);
    const ok = fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).some((l) => {
      try { const e = JSON.parse(l); return e.task === issue && e.lesson && e.outcome !== "rejected"; } catch { return false; }
    });
    process.exit(ok ? 0 : 1);
  ' "$LESSON_FILE" "$ISSUE_ID"; then
    echo "ERROR: missing lesson for $ISSUE_ID. Run: bash harness-kit/core/scripts/harness-learn.sh --lesson \"<what the next agent must know>\" and commit harness/experience/$ISSUE_ID.jsonl" >&2
    record_preflight lesson
    exit 1
  fi
fi
LAYER_LESSON_MS="$(( $(now_ms) - T0 ))"

# 2c. Harness PPC verification: if branch touches harness, verify probe reports and PPC record
T0="$(now_ms)"
if [ -f "$SCRIPT_DIR/harness-merge-check.mjs" ] && [ "$PREFLIGHT" != true ]; then
  MERGE_CHECK_ARGS=(--local)
  if [ -n "$RESOLVED_BASE" ] && { [ "$RESOLVED_BASE" != "HEAD~1" ] || [ "$BASE_REF" = "HEAD~1" ]; }; then
    MERGE_CHECK_ARGS+=(--base "$RESOLVED_BASE")
  fi
  if ! node "$SCRIPT_DIR/harness-merge-check.mjs" "${MERGE_CHECK_ARGS[@]}"; then
    echo "ERROR: Harness PPC check failed before sealing." >&2
    record_preflight ppc
    exit 1
  fi
fi
LAYER_PPC_MS="$(( $(now_ms) - T0 ))"

# 2d. Claim check: detect weakened tests and arbitrary sleeps. Same as CI (GOZS-1409): always --mode error;
# base = --base (PR base, passed by harness-ship) or project.json default_base_branch, never the working tree only.
T0="$(now_ms)"
CLAIM_CHECK_STATUS="passed"
if [ -f "$SCRIPT_DIR/harness-claim-check.mjs" ]; then
  CLAIM_CHECK_MODE="error"
  CLAIM_CHECK_ARGS=(--mode "$CLAIM_CHECK_MODE" --overlay "$OVERLAY_DIR" --json)
  if [ -n "$EXPLICIT_BASE" ]; then
    CLAIM_CHECK_ARGS+=(--base "$EXPLICIT_BASE")
  fi
  CLAIM_CHECK_OUT=""
  CLAIM_CHECK_RC=0
  CLAIM_CHECK_OUT="$(node "$SCRIPT_DIR/harness-claim-check.mjs" "${CLAIM_CHECK_ARGS[@]}")" || CLAIM_CHECK_RC=$?
  CLAIM_CHECK_STATUS="$(printf '%s' "$CLAIM_CHECK_OUT" | node -e '
    const fs = require("fs");
    let data = null;
    try { data = JSON.parse(fs.readFileSync(0, "utf8")); } catch {}
    const rc = Number(process.argv[1] || "0");
    if (!data) {
      process.stderr.write("ERROR: harness-claim-check returned invalid output.\n");
      process.exit(1);
    }
    if (data.error) {
      process.stderr.write(`[harness-claim-check ERROR] ${data.error}\n`);
      process.exit(1);
    }
    if (Array.isArray(data.exceptions) && data.exceptions.length > 0) {
      process.stderr.write(`[harness-claim-check] Auditable exceptions (${data.exceptions.length}) for QA:\n`);
      for (const ex of data.exceptions) {
        process.stderr.write(`  - ${ex.file}:${ex.line} [${ex.rule}] harness-allow: ${ex.reason}\n`);
      }
    }
    if (Array.isArray(data.violations) && data.violations.length > 0) {
      const tag = data.mode === "error" ? "FAIL" : "WARN";
      process.stderr.write(`[harness-claim-check ${tag}] ${data.violations.length} violation(s) (base: ${data.base || "working-tree"}, mode: ${data.mode}):\n`);
      for (const v of data.violations) {
        process.stderr.write(`  - ${v.file}:${v.line} [${v.rule}] ${v.label}\n`);
      }
    }
    if (rc !== 0 || data.status === "failed") {
      process.exit(1);
    }
    process.stdout.write(data.status === "warn" ? "warn" : "passed");
  ' "$CLAIM_CHECK_RC")" || {
    echo "ERROR: Claim check failed before sealing." >&2
    record_preflight claim-check
    exit 1
  }
fi
LAYER_CLAIM_CHECK_MS="$(( $(now_ms) - T0 ))"

# 2e. Quick checks of the project (L-005), before a turn is taken. Pre-flight mode stops here: it never needs the
# lesson, never waits for a turn and never writes the seal. harness-ship sets HARNESS_GATE_PREFLIGHT_DONE=1 for
# the gate it runs right after its own pre-flight, so the declared checks do not run twice.
if [ "$PREFLIGHT" = true ]; then
  if ! run_declared_preflight; then
    exit 1
  fi
  echo "[harness-gate] Pre-flight OK (migraciones, drift, claim-check y chequeos rápidos). No es el sello."
  exit 0
fi
if [ "${HARNESS_GATE_PREFLIGHT_DONE:-}" != "1" ]; then
  if ! run_declared_preflight; then
    exit 1
  fi
fi

# 3. Read and execute gate commands configured in project.json
if [ ! -f "$PROJECT_JSON" ]; then
  echo "ERROR: project.json not found at $PROJECT_JSON" >&2
  record_preflight project
  exit 1
fi

GATE_CMD="$(node -e '
  const fs = require("fs");
  try {
    const cfg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    process.stdout.write(cfg.gate || "");
  } catch (e) {
    process.exit(1);
  }
' "$PROJECT_JSON")"

if [ -z "$GATE_CMD" ]; then
  echo "ERROR: Missing gate command in $PROJECT_JSON" >&2
  record_preflight project
  exit 1
fi

# Execute sequentially, cutting on first failure. The runner splits the gate on its top-level `&&` (same
# commands, same order), times each stage, keeps the full output in a log file and holds one of the K gate
# slots shared by the worktrees of this clone (exit 75 = no slot within the wait, nothing ran).
T0="$(now_ms)"
RUNNER_ARGS=(--repo "$REPO_ROOT" --project "$PROJECT_JSON" --layers "$(layers_arg)")
if [ -n "$EXPLICIT_BASE" ]; then
  RUNNER_ARGS+=(--base "$EXPLICIT_BASE")
fi
if [ "$GATE_ALL" = true ]; then
  RUNNER_ARGS+=(--all)
fi
node "$SCRIPT_DIR/harness-gate-runner.mjs" "${RUNNER_ARGS[@]}"
LAYER_GATE_MS="$(( $(now_ms) - T0 ))"

# 3b. Selective E2E smoke (runs after build only when diff touches e2e_paths; warn mode by default)
E2E_SMOKE_STATUS="skipped"
E2E_SMOKE_PLAN="$(node -e '
  const fs = require("fs");
  const { execFileSync } = require("child_process");

  const repoRoot = process.argv[1];
  const projectFile = process.argv[2];
  const explicitBase = process.argv[3] || "";
  const envBase = process.env.HARNESS_BASE_REF || "";

  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(projectFile, "utf8")); } catch {}

  const cmd = typeof cfg.e2e_smoke_cmd === "string" ? cfg.e2e_smoke_cmd.trim() : "";
  const rawPaths = Array.isArray(cfg.e2e_paths) ? cfg.e2e_paths : [];
  const e2ePaths = rawPaths
    .map((p) => String(p || "").replace(/\\/g, "/").replace(/^\.\//, "").trim())
    .filter(Boolean);
  const mode = String(
    process.env.HARNESS_E2E_SMOKE_MODE ||
    (typeof cfg.e2e_smoke_mode === "string" ? cfg.e2e_smoke_mode : "") ||
    "warn"
  ).trim().toLowerCase();

  if (!cmd || e2ePaths.length === 0 || mode === "off") {
    process.stdout.write(JSON.stringify({ shouldRun: false, cmd: "", mode, matched: [] }));
    process.exit(0);
  }

  const runGit = (args) => {
    try {
      return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
        cwd: repoRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      return null;
    }
  };

  const verifyRef = (ref) => Boolean(ref && runGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !== null);
  const defaultBranch = typeof cfg.default_base_branch === "string" ? cfg.default_base_branch.trim() : "";
  const candidates = [];
  if (explicitBase) {
    candidates.push(explicitBase);
  } else {
    if (envBase) candidates.push(envBase);
    if (defaultBranch && !defaultBranch.startsWith("-")) {
      candidates.push(`origin/${defaultBranch}`, defaultBranch);
    }
    candidates.push("origin/main", "main", "HEAD~1");
  }
  const baseRef = candidates.find((c) => verifyRef(c)) || "";

  const changed = new Set();
  const collect = (raw) => {
    if (!raw) return;
    for (const line of raw.split(/\r?\n/)) {
      const f = line.trim().replace(/\\/g, "/").replace(/^\.\//, "");
      if (f) changed.add(f);
    }
  };
  if (baseRef) collect(runGit(["diff", "--name-only", `${baseRef}...HEAD`]));
  collect(runGit(["diff", "--name-only", "HEAD"]));
  collect(runGit(["ls-files", "--others", "--exclude-standard"]));

  const matched = [];
  for (const file of changed) {
    const hit = e2ePaths.some((prefix) => {
      const clean = prefix.endsWith("/") ? prefix : `${prefix}/`;
      return file === prefix.replace(/\/$/, "") || file.startsWith(clean);
    });
    if (hit) matched.push(file);
  }
  matched.sort();

  process.stdout.write(JSON.stringify({ shouldRun: matched.length > 0, cmd, mode, matched }));
' "$REPO_ROOT" "$PROJECT_JSON" "$EXPLICIT_BASE")"

E2E_SHOULD_RUN="$(printf '%s' "$E2E_SMOKE_PLAN" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); process.stdout.write(d.shouldRun ? "true" : "false");')"
if [ "$E2E_SHOULD_RUN" = "true" ]; then
  E2E_SMOKE_CMD="$(printf '%s' "$E2E_SMOKE_PLAN" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); process.stdout.write(d.cmd || "");')"
  E2E_SMOKE_MODE="$(printf '%s' "$E2E_SMOKE_PLAN" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); process.stdout.write(d.mode || "warn");')"
  E2E_MATCHED_COUNT="$(printf '%s' "$E2E_SMOKE_PLAN" | node -e 'const d = JSON.parse(require("fs").readFileSync(0,"utf8")); process.stdout.write(String((d.matched || []).length));')"
  echo "[harness-gate] Diff touches e2e_paths ($E2E_MATCHED_COUNT file(s)); running e2e-smoke (mode: $E2E_SMOKE_MODE): $E2E_SMOKE_CMD"
  T0="$(now_ms)"
  E2E_RC=0
  eval "$E2E_SMOKE_CMD" || E2E_RC=$?
  LAYER_E2E_SMOKE_MS="$(( $(now_ms) - T0 ))"
  if [ "$E2E_RC" -eq 0 ]; then
    E2E_SMOKE_STATUS="passed"
  elif [ "$E2E_SMOKE_MODE" = "error" ] || [ "$E2E_SMOKE_MODE" = "enforce" ]; then
    echo "ERROR: e2e-smoke failed (exit $E2E_RC, mode: $E2E_SMOKE_MODE)." >&2
    exit "$E2E_RC"
  else
    echo "[harness-gate WARN] e2e-smoke failed (exit $E2E_RC, mode: warn; non-blocking)." >&2
    E2E_SMOKE_STATUS="warn-fail"
  fi
fi

GATE_TOTAL_MS="$(( $(now_ms) - GATE_START_MS ))"

# 4. Generate and write seal to .harness/complete.json
mkdir -p "$REPO_ROOT/.harness"

KIT_VERSION="2.0.0"
if [ -f "$KIT_DIR/VERSION" ]; then
  KIT_VERSION="$(tr -d ' \r\n' < "$KIT_DIR/VERSION")"
fi

node -e '
  const fs = require("fs");
  const path = require("path");
  const crypto = require("crypto");
  const { execSync } = require("child_process");

  const repoRoot = process.argv[1];
  const kitVersion = process.argv[2];
  const gateCmd = process.argv[3];
  const destFile = process.argv[4];
  const issue = process.argv[5] || "";
  const claimCheck = process.argv[6] || "passed";
  const toMs = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
  };
  const durationMs = toMs(process.argv[7]);
  const layersMs = {
    migrations: toMs(process.argv[8]),
    drift: toMs(process.argv[9]),
    lesson: toMs(process.argv[10]),
    ppc: toMs(process.argv[11]),
    claim_check: toMs(process.argv[12]),
    gate: toMs(process.argv[13]),
    e2e_smoke: toMs(process.argv[14]),
  };
  const e2eSmokeStatus = process.argv[15] || "skipped";
  const verifiedLayers = {
    migrations: "passed",
    drift: "passed",
    lesson: "passed",
    ppc: "passed",
    claim_check: claimCheck,
    gate: "passed",
    "e2e-smoke": e2eSmokeStatus,
  };

  let head = "0000000000000000000000000000000000000000";
  try {
    head = execSync("git rev-parse HEAD", { cwd: repoRoot, encoding: "utf8" }).trim();
  } catch {}

  let diff = "";
  try {
    diff = execSync("git diff HEAD", { cwd: repoRoot, encoding: "utf8" });
  } catch {}

  let status = "";
  try {
    status = execSync("git status --porcelain", { cwd: repoRoot, encoding: "utf8" });
  } catch {}

  const combinedDiff = diff + status;
  const isClean = status.trim().length === 0;

  const payload = `${head}\n${combinedDiff}\n${gateCmd}`;
  const fingerprint = crypto.createHash("sha1").update(payload, "utf8").digest("hex").slice(0, 16);

  const seal = {
    kit_version: kitVersion,
    head: head,
    worktree_clean: isClean,
    fingerprint: fingerprint,
    gate: gateCmd,
    issue: issue,
    claim_check: claimCheck,
    verified_layers: verifiedLayers,
    duration_ms: durationMs,
    layers_ms: layersMs,
    passed_at: new Date().toISOString()
  };

  // Additive fields from the gate runner (same HEAD only): which run sealed, how long each stage took.
  try {
    const run = JSON.parse(fs.readFileSync(path.join(repoRoot, ".harness", "last-gate.json"), "utf8"));
    if (run && run.ok === true && run.head === head && run.run_id) {
      seal.run_id = String(run.run_id);
      if (run.branch) seal.branch = String(run.branch);
      seal.lock_wait_ms = toMs(run.lock_wait_ms);
      seal.gate_stages_ms = run.stages_ms && typeof run.stages_ms === "object" ? run.stages_ms : {};
      if (run.vitest && run.vitest.projects) seal.vitest_projects = run.vitest.projects;
      if (run.log_path) seal.gate_log = String(run.log_path);
      // L-005 (additive): what the diff let the test stage skip, and a green run that only saw the RPC timeout.
      if (Array.isArray(run.projects_skipped) && run.projects_skipped.length) seal.projects_skipped = run.projects_skipped.map(String);
      if (run.infra_warn) seal.infra_warn = String(run.infra_warn);
      // GOZS-1833 (G3, additive): stages the diff let skip (e.g. build without Next code); CI runs them all.
      if (Array.isArray(run.stages_skipped) && run.stages_skipped.length) seal.stages_skipped = run.stages_skipped.map(String);
    }
  } catch {}

  fs.writeFileSync(destFile, JSON.stringify(seal, null, 2) + "\n", "utf8");
  console.log(`[harness-gate] Sello generado exitosamente en .harness/complete.json (fingerprint: ${fingerprint})`);
' "$REPO_ROOT" "$KIT_VERSION" "$GATE_CMD" "$COMPLETE_JSON" "$ISSUE_ID" "$CLAIM_CHECK_STATUS" "$GATE_TOTAL_MS" "$LAYER_MIGRATIONS_MS" "$LAYER_DRIFT_MS" "$LAYER_LESSON_MS" "$LAYER_PPC_MS" "$LAYER_CLAIM_CHECK_MS" "$LAYER_GATE_MS" "$LAYER_E2E_SMOKE_MS" "$E2E_SMOKE_STATUS"
