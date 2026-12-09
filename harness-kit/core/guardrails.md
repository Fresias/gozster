# Core Guardrails (Invariants)

## Always
- Read file before editing; understand context first.
- Surgical, minimal changes strictly scoped to task (Karpathy).
- Gate once, sealed (`harness-ship`), before done/PR; never raw first.
- Never mask flakes with `sleep`/`waitForTimeout`/`retries` or `.skip`/`.only`/`.todo` (use `// harness-allow: <reason>`).

## Ask First
- Adding external dependency to manifest (Ponytail).
- Modifying public APIs or schemas outside stated scope.
- Unattended: ask the PM in a comment; continue independent work.

## Never (Enforced by Guard)
- Guard blocks destructive commands, secrets, bloatware, unbounded reads, harness tampering, and unsealed PRs — returning `ruleId` and recommended action (rules: `git.force-push`, `fs.env-leak`, `fs.bloatware`, `read.oversize`, `fs.protected`, `pr.requires-seal`).
