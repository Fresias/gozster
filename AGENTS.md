# GOZSter — System Prompt & Guidelines

## Product Vision & Architecture
GOZSter: **Coach Studio** (Desktop/Web) y **Athlete App** (PWA/Offline-First) con Supabase, Zustand y Next.js 15.

## Verified Commands & Gate
- `npm ci`, `npm run dev`, `npm run build`, `npm run typecheck`, `npm test`, `npx vitest run`.
- Gate (lo corre `harness-ship`/`harness-gate.sh`, una vez): `npm run typecheck && npm run build && npm test`.

## Governance & Roles
- Squad: @backend-eng, @frontend-eng, @qa-eng, @UI/UX & Art Director (diseño). Ramas `<tipo>/<n>-<slug>`: `<n>` = ID de Multica (`GOZS-<n>`, no `#` GH; `Refs #<gh>`). Commits convencionales.
- Flujo `develop` → `main`: PRs a `develop` (`gozster-dev`); `main` solo promociones y harness (`--base main`, `@Fresias`).
- PR/commits: AgentsMultica (no persona) → review @qa-eng (+ qa-eng-claude en riesgo alto; `review-selection.md`) → approve @Fresias → merge del PM (verde).

# Core Guardrails (Invariants)

## Always
- Read file before editing; understand context first.
- Surgical, minimal changes strictly scoped to task (Karpathy).
- Gate runs once, sealed, before declaring done or opening PR (zero stale claims): via `harness-ship` (or `harness-gate.sh` without PR), never raw first; while iterating run only affected specs.
- Never mask flakes with `sleep`/`waitForTimeout`/`retries` or `.skip`/`.only`/`.todo` (use `// harness-allow: <reason>`).

## Ask First
- Adding external dependency to manifest (Ponytail).
- Modifying public APIs or schemas outside stated scope.
- Unattended run (nobody answers live): comment the question to the PM and continue with work that does not depend on the answer.

## Never (Enforced by Guard)
- Guard blocks destructive commands, secrets, bloatware, unbounded reads, harness tampering, and unsealed PRs — returning `ruleId` and recommended action (rules: `git.force-push`, `fs.env-leak`, `fs.bloatware`, `read.oversize`, `fs.protected`, `pr.requires-seal`).

# Multica Guardrails

## Invariants
- **Daemon protection:** Never kill `multica` by name. Check `multica daemon status --output json`; kill child PID only (`multica.daemon-protect`).
- **Foreground blocking:** Never exit turn "standing by"; run work synchronously in blocking calls.
- **Windows comment encoding:** Comments go to UTF-8 file in workdir, post via `--content-file`, delete on success.

# GOZSter Local Guardrails

## Database & UI Contracts
- supabase/migrations/: append-only (`db.append-only`), idempotent, RLS, version > main/PRs; new tables: backup-restore-gozs.mjs + restaurar_filas_respaldo.
- Zero "Mynter" (ADR-005); zero demo data (`assertNoDemoLiteralsInLiveMode`); keep old `data-testid`.
- Sheets (`useAtraparFocoEnHoja`): `Shift+Tab` first/title→last; capture trigger if `!sheet.contains(activeElement)` (StrictMode).
- E2E: `E2E_STUB_URL` alt port if Windows blocks 54321; `page.screenshot({ scale: "css" })` on high-DPI.
- PWA: SW prod-only; `sw.js` skips `/api/`, `/auth/`, `/rest/`, Supabase/cross-origin; iOS: `other` `apple-mobile-web-app-capable`.

## QA & Review Rounds
- **QA CHANGES_REQUESTED:** r1/2 → `in_progress` + blocker comment (round N/2) @assignee, QA `todo` until `in_review`; r2/2 → `blocked` + @Gabriel summary.
- SSR specs (React 19): mock Zustand hooks to `getState()` in the spec; no `typeof window` in components.

## Harness² Flow (guard + merge check)
- PR: `node harness-kit/core/scripts/harness-ship.mjs` (lesson+gate+seal+PR); rama con ID de Multica (`Refs #<gh>`).
- Harness: `chore/<n>-harness-<slug>` (PM), PPC (`harness-probe`→`harness-compose --task <ISSUE>`; no hand-edit), `harness-authorized` (`Fresias`; push revokes).
- UTF-8 no BOM; PS: no backticks/`Set-Content` (Write/Edit).

## Skills

- When the repository has no harness/project.json or the user asks to set up the harness, load the harness-bootstrap skill.
- When a task touches training domain terms (planes, días de rutina, ejercicios en rutina, superseries, sesiones, series, 1RM, RPE) or business rules, load the gozster-domain skill.
- When you need harness helper scripts or CLI tool guides, load the harness-tools skill.

# LongTermMEMORY

- [verified 2026-11-08 | src: GOZS-428] Lessons: `harness/experience/<ISSUE>.jsonl`; search first: `rg -n <term> harness/experience`.

- [verified 2026-11-09 | src: PPC] Rutas de memoria son escribibles y rechazan .. y %2e.

# Tool Guidance & Execution Rules

## File Exploration & Editing
- **Scan-before-read:** Claude Code: `Grep`/`Read`; else `rg -n`.
- **Bounded reading:** Files >300 lines require `offset`+`limit` (≤200) or `StartLine`+`EndLine` (≤300).
- **Al empezar (si no llegó `[harness SessionStart]`):** `node harness-kit/core/scripts/harness-context.mjs` (una vez).
- **Quiet git:** `git diff --stat`, `git status -s`.

## Test & Gate Workflow
- **Iterative development:** Run ONLY affected test file (`npx vitest run <path/to/spec.ts>`).
- **Zero stale claims:** Never skip tests, mark `.skip`/`.todo`, or relax assertions.

# Multica CLI Guidance

- **CLI:** the direct `multica` CLI is fine (`multica-ctx.mjs` / `multica-post.mjs` in `harness-tools` are optional); bounds stay: `--limit <=15`, `--project` on search, scan roots then expand one thread, no `2>&1` with JSON.
- **multi-stage:** `sub-issue.md.tmpl` (escenario trampa) + `--pr-auto-complete off`.
- **Native queue:** Hand off once (native queue); no repeated mentions, sleeps, or polls; condition wakeups only.
- **Terminal states:** Max 2 retries → `blocked`; no-action wakeups end without comment.

- **RPCs:** SQL `DEFAULT NULL` = TS opcional. **Modales:** isSaving atómico + submit deshabilitado.
