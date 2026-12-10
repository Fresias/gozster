# L-003B — Unhobbling del arnés (GOZS-1300 / GOZS-1302)

- **Estado:** `blocked` (ventana abierta en `GOZS-1304`; medición y cierre al terminar la ventana). Cambios del arnés en `GOZS-1302`; cierre anticipado de L-003 en `GOZS-1301`.
- **Ventana:** `2026-12-09T03:55:47Z` → `2026-12-16T03:55:47Z` (7 días corridos). PR de `GOZS-1302` mergeado en `main` (`88e2addc`) e instalador de claude-code reinstalado desde ese commit con `--check` en código 0 en `DESKTOP-S4P202B`.
- **Hipótesis:** con las reglas de direccionamiento en `observe` y el gate sellado corriendo una sola vez, claude-code baja a ship p90 < 300 s, C4 ≤ 1,0, sesiones con 3 o más verificaciones completas ≤ 10 % y llamadas por sesión p50 ≤ 24, sin aflojar los límites de seguridad.
- **Línea base (L-003, 2,02 días):** ship p90 529 s · C4 claude-code 2,00 · sesiones con 3 o más verificaciones completas 30,7 % (claude-code 35,1 %) · llamadas p50 claude-code 28.
- **Metas:** [`L-003B-targets.json`](./L-003B-targets.json), registradas en `LEDGER.json` antes de `after.start`. Antigravity queda como observada.
- **Condición de inicio:** merge del PR de `GOZS-1302` en `main` y reinstalación del instalador de claude-code desde `main` con `--check` en código 0. La ventana dura 7 días desde ese momento; `after.start` se registra en un PR posterior de solo docs.
- **Congelamiento:** con `after.start` registrado, `harness-merge-check` congela `harness/`, `harness-kit/`, hooks y briefs hasta el cierre (excepciones de seguridad con `harness-exception`).

## Qué cambió (GOZS-1302)

| Id | Cambio |
|---|---|
| F10 | `shell.native-read`, `gh.prefer-pr-status` y `multica.agent-list` pasan a `mode: "observe"`: registran, no bloquean. |
| F3 | `guardrails.md` y la skill `verify`: el gate sellado corre una sola vez (`harness-ship`, o `harness-gate.sh` sin PR), no en crudo antes. |
| F5 | El CLI directo de `multica` es el camino normal; `multica-ctx`/`multica-post` quedan opcionales. Las cotas (`--limit`, `--project`, scan-then-expand) se mantienen. |
| F6 | `sub-issue.md.tmpl` sin el bloque "Contrato Harness" duplicado ni la rama `feature/<#>`. |
| F4 | `review-selection.md`: QA juzga los niveles 2 a 4; 1, 5 y 6 salen de `harness-merge-check` y CI. QA no vuelve a correr el gate si el sello vale para el head y CI está en verde. |
| F12 | "Ask First" en corridas desatendidas: comentario al PM y seguir con lo que no dependa de la respuesta. |
| Audit | `/claude-api prompt-audit`: el gate y la revisión en riesgo alto quedan consistentes en `systemprompt.md` y `verify`. |
| Métrica | `telemetry-deep`: `gate.fullVerifications` (sesiones con 3 o más gates o suites completas, por runtime). |

Ya aplicado fuera del repo antes de la ventana: `thinking_level: medium` en los 7 agentes Claude, tope de 3 corridas en paralelo en el runtime Claude y agente piloto `fullstack-eng`.

**Caveat (GOZS-1366, dentro de la ventana):** desde el commit de merge en `main` (fija la hora), `AGENTS.md` queda en español y más corto (87 → 83 líneas), con `fullstack-eng` en el roster, sin `multica-ctx`/`multica-post`, con `verify` en la lista de skills y con las reglas de migraciones, E2E, PWA y hojas en `.claude/rules/` (se cargan solo al tocar esos archivos). Las reglas del guard y sus modos no cambian. Al medir, separar las sesiones de antes y después de ese commit.

**Caveat (GOZS-1304/GOZS-1305, plegado F7 dentro de la ventana):** desde `2026-12-09T17:19Z` backend-eng (default del runtime) y frontend-eng (Sonnet 5.5) pasan a `fullstack-eng` (Opus 5.5). `fullstack-eng` hace el trabajo de los dos: una issue que en L-003 eran 2 sesiones (backend y luego frontend) ahora es 1. Por eso las métricas por sesión (llamadas p50, verificaciones completas) no se comparan 1 a 1 con L-003; al cierre se reportan también por issue (sesiones de backend + frontend de la misma issue en L-003 contra la sesión de `fullstack-eng`). Las metas declaradas no cambian. Además, las corridas del eval F7 (ramas `eval/*`) cayeron entre `03:55:47Z` y `17:19Z` del 2026-12-09, y la telemetría no registra rama ni agente para filtrarlas.

Los límites de seguridad siguen en `enforce` (`rm -rf`, `reset --hard`, `force-push`, `worktree`, `.env`, polling).

## Comandos de medición

```bash
node harness-kit/core/scripts/harness-telemetry.mjs --deep --since <inicio> --until <fin> --idle-min 15 --min-schema 3 \
  --compare <deep-dive de L-003> --targets docs/harness-library/L-003B-targets.json
```

El deep-dive de L-003 se regenera con `--since 2026-12-07T00:00:00Z --until 2026-12-09T00:24:41Z`.

Al cierre se reportan tres cortes con el mismo comando: la ventana completa, `--since 2026-12-09T17:19:00Z` (después del eval y del plegado F7) y, si GOZS-1366 se mergea, desde su commit de merge. La tabla del reporte "Por runtime y modelo" separa Opus 5.5 de Sonnet 5.5.

**Consumo de los planes (Claude Max y Gemini), una métrica más en `L-003B-targets.json`:** la telemetría del arnés no registra tokens, así que se toman de Multica (por día y por modelo) y se cargan en el `deep-dive.json` de cada ventana. Se espera ~90 % Claude y Gemini en casos puntuales; las dos se miden igual.

`harness-telemetry --compare` rearma el reporte desde la telemetría y no ve `planUsage`, así que la tabla de cierre la arma `plan-usage.mjs --compare`, siempre después de generar los dos deep-dives:

```bash
# 1. Un deep-dive por ventana (L-003 con --since 2026-12-07T00:00:00Z --until 2026-12-09T00:24:41Z), cada uno en su --out.
# 2. Un archivo de usage por runtime; --days tiene que cubrir desde el 2026-12-07.
multica runtime usage 7391cca5-8f89-45b3-9596-d55979d6ea75 --days 12 --output json > usage-claude.json   # Claude (DESKTOP-S4P202B)
multica runtime usage 20efa088-82d0-44d9-81b6-4247ba7cebbf --days 12 --output json > usage-gemini.json   # Antigravity (DESKTOP-S4P202B)
# 3. planUsage en la línea base.
node docs/harness-library/scripts/plan-usage.mjs <deep-dive de L-003> --since 2026-12-07T00:00:00Z --until 2026-12-09T00:24:41Z usage-claude.json usage-gemini.json
# 4. planUsage en L-003B y tabla de cierre (deep-dive-comparison.md al lado del json), con todas las metas.
node docs/harness-library/scripts/plan-usage.mjs <deep-dive de L-003B> --since <inicio> --until <fin> \
  --compare <deep-dive de L-003> --targets docs/harness-library/L-003B-targets.json usage-claude.json usage-gemini.json
```

Un archivo por runtime: si se pasan dos del mismo runtime, se suman. Los días que la ventana cubre en parte se prorratean por horas. El costo sale en 0 porque son suscripciones. Las veces que se llegó al límite del plan no quedan registradas: se anotan a mano en este archivo, con fecha y hora, cuando pasan.

### Límites alcanzados del plan Max

| Fecha y hora (UTC) | Modelo | Qué se cortó |
|---|---|---|
| — | — | — |

## Resultados

Pendiente hasta el cierre de la ventana.
