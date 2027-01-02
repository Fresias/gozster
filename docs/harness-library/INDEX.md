# Harness Experience Library

Fase 4 del harness GOZSter. Esta carpeta es el **Experience Ledger**: un registro
determinista de qué tanto ayuda (o estorba) el harness, medido con telemetría real
del guard en lugar de impresiones.

## Flujo

1. **Emisión** — `guard-cli.mjs` escribe un evento por tool call (fase `pre`, más la fase `post` cuando inyecta contexto) en
   `events.jsonl` vía `harness-kit/core/guard/telemetry.mjs`. Ruta, por prioridad:
   `HARNESS_TELEMETRY_DIR` > `$(git rev-parse --git-common-dir)/harness/telemetry/` (compartida por
   todos los worktrees del clon; sobrevive al borrado del worktree) > `<repoRoot>/.harness/telemetry/`
   (respaldo sin git). `HARNESS_TELEMETRY=0` la desactiva; `vitest.config.ts` lo fija para que los
   tests (y sus procesos hijo, que heredan `process.env`) no contaminen la telemetría real.
   Sin PII ni secretos: `sk-…` y `eyJ…` se redactan y `cmd` se trunca a 1000 caracteres (`CMD_MAX`, esquema v3).
   Nada de esto se commitea.
   **Limitaciones conocidas:** las sesiones cloud no persisten la telemetría (su clon se descarta), y
   si Multica poda su caché de clones se pierde el common dir junto con sus eventos.
2. **Agregación** — `harness-kit/core/scripts/harness-telemetry.mjs` lee el `events.jsonl`
   y produce el resumen.
3. **Ledger** — `LEDGER.json` registra cada experimento (`L-###`) con su hipótesis,
   ventana de medición y métricas antes/después.

## Esquema del evento (`events.jsonl`)

Un objeto JSON por línea:

| Campo | Descripción |
|---|---|
| `ts` | Timestamp ISO-8601. |
| `session` | Id de sesión del runtime (p. ej. `session_id` de Claude Code). |
| `runtime` | `claude-code` \| `gemini-cli` \| `opencode` \| `antigravity`. |
| `phase` | `pre` (un evento por tool call), `post` (resultado de la tool) o `session-start` (entrega de SessionStart; no es una tool call y los agregadores la dejan fuera de las acciones). |
| `kind` | `shell` \| `read` \| `write` \| `read_many` \| `search` \| `skill` \| `session` \| `other`. |
| `tool` | Nombre de la herramienta del runtime. |
| `decision` | `allow` \| `block`. |
| `rule` | `ruleId` que bloqueó/aplicó, o `null`. |
| `inject` | `true` si el guard inyectó contexto (p. ej. GH007) **y el runtime lo entrega**: en `post` de Antigravity siempre `false` (su PostToolUse responde `{}`). |
| `cmd` | Comando o ruta, redactado y truncado a 1000 caracteres. |
| `model` | Opcional. Modelo de la sesión: payload del runtime (`modelName` en Antigravity), env (`ANTHROPIC_MODEL`/`HARNESS_MODEL`) o, en Claude Code, el transcript (primer `assistant` en los primeros 64 KB o el último en los 64 KB finales). |
| `outBytes` | Opcional, solo `post`: bytes UTF-8 de la salida de la tool que recibe el modelo. |
| `calib` | Opcional: `true` en corridas de calibración (`HARNESS_CALIB=1`, o sesión `calib-…`); los agregadores las excluyen como a los canarios. |
| `repoResolved` / `deferred` / `chars` | Solo `session-start`: SessionStart encontró el repo / el contexto llegó más tarde, en la primera tool call (Claude Code: `PostToolUse.additionalContext`) o invocación (Antigravity: `PostInvocation.injectSteps`) dentro del repo / largo inyectado (0 = nada). |
| `v` | Versión del esquema del evento. Desde L-004 es `4`; los campos de abajo marcados v4 no existen en eventos anteriores. |
| `branch` / `issue` | v4, opcionales: rama del worktree en el momento del evento (hasta 120 caracteres) y el issue que se deduce de ella (`<prefijo del proyecto>-<n>`). Permiten filtrar por rama (p. ej. `eval/*`) y agrupar por issue sin cruzar con otra fuente. |
| `reason` | v4, opcional, solo bloqueos: el mensaje que recibió el agente, redactado y recortado a 300 caracteres. |
| `match` | v4, opcional: el fragmento del comando que disparó la regla (bloqueo, `observe` o inyección), redactado y recortado a 200 caracteres. |
| `tok` | v4, opcional, solo `post` de Claude Code: tokens acumulados de la sesión hasta ese momento, leídos del transcript: `in`, `out`, `cr` (cache read), `cw` (cache write), `api` (respuestas del modelo) y `tools` (tool calls). Es una foto acumulada, no un delta: el consumo de un tramo es la resta entre dos eventos de la misma sesión. Los demás runtimes no lo emiten. |

**Fases que no son tool calls (v4):** además de `session-start`, `resume` (una corrida de `harness-resume.mjs`; `chars` es el largo del relevo entregado) y `quota-hit` (el hook Stop vio en el transcript un corte por límite de uso; un evento por sesión). Los agregadores las dejan fuera de las acciones. `quota-hit` es pasivo y no está validado contra un corte real: la fuente confiable del corte sigue siendo el motivo de fallo que registra Multica.

**Cobertura de herramientas (verificada 2026-12-05):** Claude Code registra `Bash`, `PowerShell`, `Read`, `Grep`, `Glob`,
`Write`, `Edit`, `NotebookEdit` y `Skill` (matcher del instalador; `Skill` → `kind: "skill"` con el nombre en `cmd`).
`Agent` (subagentes) no está en el matcher: el lanzamiento no se registra. Las tool calls de un subagente pasan por los
mismos hooks, pero no se distinguen de las de la sesión principal. En la telemetría local no hay ningún evento `skill` hasta esta fecha.
Antigravity registra solo `run_command`, lecturas y escrituras (ver `core/runtimes/antigravity.json`).

## Otros archivos de telemetría (L-004)

En el mismo directorio que `events.jsonl` (nada de esto se commitea):

- **`gate-runs.jsonl`** — una línea por corrida del gate (`harness-gate-runner.mjs`, que es lo que ejecuta `harness-gate.sh`): `run_id`, `ts`, `session`, `model`, `runtime`, `branch`, `issue` (desde GOZS-1628 los cinco salen del entorno de la corrida y valen `unknown` cuando no se pueden determinar; las filas anteriores traen `session`/`model` en `null`), `head`, `trigger` (`gate` o `ship`), `ok`, `failed_stage` (`lock` cuando no hubo turno en la cola), `exit_code`, `slots`, `lock_wait_ms`, `queue_depth`, `cores`, `total_ms`, `stages_ms` (tiempo por etapa del gate: `typecheck`, `build`, `test`), `vitest` (tramo y suma por proyecto: `unit`, `db`, `harness`) y `log_path`. Resumen: `node harness-kit/core/scripts/harness-gate-runner.mjs --summary [--since <ISO>] [--until <ISO>] [--json]`.
- **`gate-logs/<run_id>.log`** — la salida completa de cada corrida. El agente recibe un extracto y la ruta; el log se lee por rangos.
- **`quota-hit-<sesión>.json`** — marcador para registrar `quota-hit` una sola vez por sesión.

En el worktree, dentro de `.harness/` (ignorado por git; es el rastro local para el relevo entre sesiones o runtimes):

- **`.harness/last-gate.json`** — resultado de la última corrida del gate en ese worktree (`ok`, `head`, `failed_stage`, `log_path`, tiempos y, si falló, `error_excerpt` con el final de la salida).
- **`.harness/last-actions.jsonl`** — las últimas 20 escrituras y comandos de shell ya ejecutados (`ts`, `runtime`, `tool`, `cmd_short`, `ok`). Solo lo escriben sesiones reales, no los tests.
- **`.harness/progress.md`** — notas de avance que deja el agente antes de cerrar con trabajo a medias. `harness-resume.mjs` arma el relevo con estos tres archivos y el estado de git.

## Métricas del resumen

El resumen de texto ocupa ≤ 40 líneas (listas recortadas a 5 entradas) y usa cuatro secciones:

- **`[RUNTIME]` Desglose por runtime** — por cada `runtime`: eventos, sesiones distintas y bloqueos
  por regla (`byRuntime` en `--json`).
- **`[ACTION]` Tool calls por kind** — eventos `pre` agrupados por `kind`.
- **`[OBSERVATION]` Bloqueos por regla** — conteo de `decision="block"` agrupado por `rule`.
- **`[OBSERVATION]` Inyecciones por regla** — conteo de `inject=true` agrupado por `rule`.
- **`[OBSERVATION]` Time-to-first-edit (TTFE)** — por sesión, ms entre el primer evento y el primer
  `kind="write"`; se reporta **mediana** y **p90** (interpolación lineal).
- **`[ERROR]` Sesiones con >= 3 bloqueos repetidos** — sesiones donde una misma `rule` bloqueó
  3 veces o más (señal de fricción recurrente).

## Uso

```bash
# Resumen legible (lee <git common dir>/harness/telemetry/events.jsonl por defecto)
node harness-kit/core/scripts/harness-telemetry.mjs

# Un archivo específico, salida JSON
node harness-kit/core/scripts/harness-telemetry.mjs ruta/al/events.jsonl --json
```

## Entradas

- [`LEDGER.json`](./LEDGER.json) — el ledger versionado.
- [`EXPERIENCE-L-000.md`](./EXPERIENCE-L-000.md) — línea base del harness (`completed`).
- [`EXPERIENCE-L-001.md`](./EXPERIENCE-L-001.md) — línea base real de 7 días del harness endurecido (`completed`).
- [`EXPERIENCE-L-002.md`](./EXPERIENCE-L-002.md) — menos llamadas y menos fricción en el arnés (`blocked`, apertura en `GOZS-791`).
- [`EXPERIENCE-L-003.md`](./EXPERIENCE-L-003.md) y [`L-003-targets.json`](./L-003-targets.json) — eficiencia, verificación mecánica y memoria del arnés (`completed`, ventana 2026-12-07T00:00Z → 2026-12-09T00:24Z con cierre anticipado en `GOZS-1301`; hipótesis refutada).
- [`EXPERIENCE-L-003B.md`](./EXPERIENCE-L-003B.md) y [`L-003B-targets.json`](./L-003B-targets.json) — unhobbling del arnés (`completed`, ventana 2026-12-09T03:55Z → 2026-12-16T03:55Z, cerrada en `GOZS-1556`; hipótesis refutada, 0 de 4 metas con mejora en 3).
- [`EXPERIENCE-L-004.md`](./EXPERIENCE-L-004.md) y [`L-004-targets.json`](./L-004-targets.json) — menos tokens desperdiciados: gate medido y en cola, guard calibrado y relevo entre sesiones (`completed`, ventana 2026-12-18T15:56Z → 2026-12-25T14:42Z, cierre anticipado en `GOZS-1728`; C4 claude-code 1,09 → 0,41 cumplida, verificaciones completas ≥ 3 19,8 % → 43,3 % no cumplida).
- [`EXPERIENCE-L-005.md`](./EXPERIENCE-L-005.md) y [`L-005-targets.json`](./L-005-targets.json) — gate a la mitad, encadenamiento por wakeups de condición, menciones canónicas y contexto acotado (`completed`, ventana 2026-12-29T14:31:58Z → 2027-01-01T17:56:06Z, cierre anticipado por decisión de Gabriel en `GOZS-1894`; resultado **parcial**: 3 de 5 metas de la hipótesis y 0 bloqueos perdidos; gate verde p50 403,6 → 387,8 s no cumplida; insumos de L-006 en `GOZS-1891` y `GOZS-1893`).
- [`EXPERIENCE-L-006.md`](./EXPERIENCE-L-006.md) y [`L-006-targets.json`](./L-006-targets.json) — gate con todos los proyectos medido por tipo, menos ruido de orquestación y contexto acotado (`blocked` → abierta desde `t0` = 2027-01-02T01:47:22Z, cierre previsto 2027-01-09T01:47:22Z, tope 2027-01-16T01:47:22Z; `GOZS-1904`; gate verde p50 ≤ 529,8 s calibrado con las smoke del gate completo).
