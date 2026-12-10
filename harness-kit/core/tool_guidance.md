# Herramientas

- **Buscar antes de leer:** `Grep`/`Glob` y después `Read` (en otros runtimes, `rg -n`).
- **Lectura acotada:** más de 300 líneas, con `offset`+`limit` (≤ 200) o `StartLine`+`EndLine` (≤ 300) (`read.oversize`).
- **Al empezar (si no llegó `[harness SessionStart]`):** `node harness-kit/core/scripts/harness-context.mjs` (una vez).
- **Git en silencio:** `git diff --stat`, `git status -s`.
- **Tests mientras iterás:** solo el spec afectado (`npx vitest run <ruta>`); la suite completa la corre el gate.
- **Sin trampas en tests:** no saltees tests ni aflojes aserciones; lo que falla se arregla o se reporta.
