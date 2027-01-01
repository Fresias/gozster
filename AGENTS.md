# GOZSter — Agentes

**Coach Studio** (web) y **Athlete App** (PWA offline-first) sobre Next.js 16.5, Zustand y Supabase.

## Comandos y gate
- `npm ci`, `npm run dev`.
- Gate: `npm run typecheck && npm run build && npm test`.

## Squad y flujo
- Squad: @fullstack-eng (implementa cada issue completo), @qa-eng (revisa) y @UI/UX & Art Director (diseño; no toca producción).
- Ramas `<tipo>/<n>-<slug>` con el ID de Multica (`GOZS-<n>`); el issue de GitHub va como `Refs #<gh>`. Commits convencionales.
- Flujo `develop` → `main`: los PR de producto van a `develop` (`gozster-dev`); a `main` solo promociones y arnés (`--base main`).
- Orden: PR de AgentsMultica → @qa-eng (`review-selection.md`) → aprobación de Gabriel (`Fresias` en GitHub) → merge del PM con CI en verde.

# Límites

## Siempre
- Leé el archivo antes de editarlo, para no romper lo que no se ve en el diff.
- Cambios mínimos y acotados a la tarea (Karpathy): un diff chico se revisa y se revierte fácil.
- El gate sellado corre una vez (`harness-ship`, o `harness-gate.sh` sin PR); correrlo antes en crudo duplica minutos sin sumar evidencia.
- Un test inestable no se tapa con `sleep`/`waitForTimeout`/`retries` ni `.skip`/`.only`/`.todo`: esconde el bug (excepción: `// harness-allow: <motivo>`).

## Consultar antes
- Agregar una dependencia externa al manifiesto (Ponytail).
- Cambiar APIs públicas o esquemas fuera del alcance.
- En corridas desatendidas, preguntá al PM en un comentario y seguí con lo que no dependa de la respuesta.

## Lo hace cumplir el guard
- El guard bloquea comandos destructivos, secretos, bloatware, lecturas sin cota, cambios al arnés y PRs sin sello, con `ruleId` y acción sugerida (reglas: `git.force-push`, `fs.env-leak`, `fs.bloatware`, `read.oversize`, `fs.protected`, `pr.requires-seal`).

# Multica

- Comentá con `multica-post` (harness-tools); el brief cubre issues, primer plano y daemon (`multica.daemon-protect`).

# GOZSter

## Contratos
- Cero "Mynter" (ADR-005) y cero datos demo en modo real (`assertNoDemoLiteralsInLiveMode`); los `data-testid` existentes se mantienen (los usan los E2E).
- RPC: `DEFAULT NULL` en SQL es un parámetro opcional en TS. Modales: `isSaving` atómico y submit deshabilitado al guardar (evita envíos dobles).
- Specs SSR (React 19): mockeá los hooks de Zustand con `getState()`; sin `typeof window` en componentes.
- Reglas por ruta en `.claude/rules/` (fuente: `harness/rules/`): migraciones (`db.append-only`), E2E, PWA, hojas y ADR-007.

## Revisión de QA
- `CHANGES_REQUESTED` ronda 1/2: `in_progress` y comentario del bloqueo (ronda N/2) al asignado; QA en `todo` hasta `in_review`. Ronda 2/2: `blocked` y resumen para Gabriel.

## Flujo del arnés
- PR: `node harness-kit/core/scripts/harness-ship.mjs` (lección, gate, sello y PR); rama con ID de Multica (`Refs #<gh>`).
- Arnés: rama `chore/<n>-harness-<slug>` (PM), por PPC (`harness-probe` → `harness-compose --task GOZS-<n>`), sin editar a mano los generados; etiqueta `harness-authorized` de Gabriel (`Fresias`; un push la revoca).
- UTF-8 sin BOM; en PowerShell, Write/Edit en vez de backticks o `Set-Content`, que cambian el encoding.

## Skills

- Cuando el repo no tiene harness/project.json o te piden armar el arnés, cargá la skill harness-bootstrap.
- Cuando vas a cerrar un cambio y necesitás evidencia antes del PR, cargá la skill verify.
- Cuando la tarea toca términos del dominio de entrenamiento (planes, días de rutina, ejercicios en rutina, superseries, sesiones, series, 1RM, RPE) o reglas de negocio, cargá la skill gozster-domain.
- Cuando necesitás los scripts del arnés o guías de CLI, cargá la skill harness-tools.

# Memoria

- [verified 2026-11-08 | src: GOZS-428] Lecciones en `harness/experience/<ISSUE>.jsonl`: buscá ahí antes de empezar.

- [verified 2026-11-09 | src: PPC] Las rutas de memoria son escribibles y rechazan `..` y `%2e`.

# Herramientas

- **Buscar antes de leer:** `Grep`/`Glob` y después `Read` (en otros runtimes, `rg -n`).
- **Lectura acotada:** más de 500 líneas, con `offset`+`limit` (≤ 200) o `StartLine`+`EndLine` (≤ 300) (`read.oversize`).
- **Al empezar (si no llegó `[harness SessionStart]`):** `node harness-kit/core/scripts/harness-context.mjs` (una vez).
- **Git en silencio:** `git diff --stat`, `git status -s`.
- **Tests mientras iterás:** solo el spec afectado (`npx vitest run <ruta>`); la suite completa la corre el gate.
- **Sin trampas en tests:** no saltees tests ni aflojes aserciones; lo que falla se arregla o se reporta.

## CLI de Multica

- **Cotas:** `--limit` ≤ 15, `--project` en las búsquedas y sin `2>&1` cuando la salida es JSON (mezclarlo hace parecer fallida una escritura exitosa).
- **Varias etapas:** `sub-issue.md.tmpl` (escenario trampa) y `--pr-auto-complete off`.
- **Cola nativa:** una sola asignación o mención (cada mención extra es una corrida paga); sin sleeps ni polling, solo wakeups por condición.
- **Estados terminales:** máximo 2 reintentos y después `blocked`; un wakeup sin acción termina sin comentario.

# Subagentes

- `schema-inspector`: antes de una migración, RLS o RPC, para ver el esquema vigente sin leer todas las migraciones.
- `trace-auditor`: cuando un test falla con un log largo, para obtener archivo:línea sin volcar el log.
