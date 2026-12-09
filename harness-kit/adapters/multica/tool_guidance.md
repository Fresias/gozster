# Multica CLI Guidance

- **CLI:** direct `multica` is fine; `multica-ctx.mjs`/`multica-post.mjs` optional; `--limit <=15`, `--project` on search, no `2>&1` with JSON.
- **multi-stage:** `sub-issue.md.tmpl` (escenario trampa) + `--pr-auto-complete off`.
- **Native queue:** Hand off once (native queue); no repeated mentions, sleeps, or polls; condition wakeups only.
- **Terminal states:** Max 2 retries → `blocked`; no-action wakeups end without comment.
