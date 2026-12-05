# Tool Guidance & Execution Rules

## File Exploration & Editing
- **Scan-before-read:** Claude Code: `Grep`/`Read`; else `rg -n`.
- **Bounded reading:** Files >300 lines require `offset`+`limit` (≤200) or `StartLine`+`EndLine` (≤300).
- **Al empezar:** solo si no recibiste `[harness SessionStart]`, `node harness-kit/core/scripts/harness-context.mjs` (una llamada antes de explorar).
- **Quiet git:** `git diff --stat`, `git status -s`.

## Test & Gate Workflow
- **Iterative development:** Run ONLY affected test file (`npx vitest run <path/to/spec.ts>`).
- **Zero stale claims:** Never skip tests, mark `.skip`/`.todo`, or relax assertions.
