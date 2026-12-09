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
