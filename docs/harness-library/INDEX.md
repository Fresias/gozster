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

**Cobertura de herramientas (verificada 2026-12-05):** Claude Code registra `Bash`, `PowerShell`, `Read`, `Grep`, `Glob`,
`Write`, `Edit`, `NotebookEdit` y `Skill` (matcher del instalador; `Skill` → `kind: "skill"` con el nombre en `cmd`).
`Agent` (subagentes) no está en el matcher: el lanzamiento no se registra. Las tool calls de un subagente pasan por los
mismos hooks, pero no se distinguen de las de la sesión principal. En la telemetría local no hay ningún evento `skill` hasta esta fecha.
Antigravity registra solo `run_command`, lecturas y escrituras (ver `core/runtimes/antigravity.json`).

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
