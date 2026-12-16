# L-003B — Unhobbling del arnés (GOZS-1300 / GOZS-1302)

- **Estado:** `completed` (cerrada en `GOZS-1556` con la ventana completa de 7 días; veredicto en [Resultados](#resultados)). Cambios del arnés en `GOZS-1302`; cierre anticipado de L-003 en `GOZS-1301`.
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
| 2026-12-14 ~18:54 (primera corrida en Antigravity; Gabriel ubica el límite semanal el sábado 2026-12-12) | Opus 5.5 | Corridas de PM, qa-eng y fullstack-eng: pasaron a Antigravity hasta 2026-12-16 00:51Z |
| 2026-12-16 00:40 | Gemini (Antigravity, cuota individual) | `Individual quota reached` en dogfood-user, qa-eng y fullstack-eng (reset en ~138 h); los agentes volvieron a Claude a las 00:45–00:51Z |

## Resultados

Cierre en `GOZS-1556`. Medición con el comando de arriba (`--idle-min 15 --min-schema 3`) contra el deep-dive de L-003 regenerado (`2026-12-07T00:00:00Z` → `2026-12-09T00:24:41Z`: 131 sesiones). Ventana completa: **324 sesiones** (claude-code 268, antigravity 56), 21.186 acciones y 42.033 eventos, cruce con `summarize` coincidente.

**Veredicto: hipótesis refutada.** Ninguna de las 4 metas se cumple. Las tres de fricción mejoran entre 34 % y 46 % frente a L-003, pero no llegan al umbral. Llamadas p50 empeora, aunque esa comparación queda confundida por el plegado F7.

### Caveat: corridas en Antigravity (dato de `multica agent tasks`, `runtime_id` por corrida)

| Tramo (UTC) | Agentes | Motivo |
|---|---|---|
| 2026-12-11 01:22 → 23:02 | qa-eng, fullstack-eng | Cambio de runtime manual |
| 2026-12-14 18:54 → 2026-12-16 00:51 | PM, qa-eng, fullstack-eng | Límite semanal del plan Max (ver tabla de arriba) |

Las sesiones de esos tramos quedan como `antigravity` en la telemetría, así que no ensucian las métricas por runtime de claude-code, pero sí las de "(todas)". Por eso se agrega el corte **limpio** (`--until 2026-12-14T18:54:00Z`). La excepción de arnés `#1084` (GOZS-1546, `harness-exception`, mergeada en `main` el 2026-12-16 00:19Z) agrega una regla por ruta y el budget de CI, y no cambia reglas ni modos del guard.

### Metas

| métrica | L-003 | completa (7 d) | limpio (→ 14/12 18:54Z) | post-F7 limpio (17:19Z → 14/12) | meta | estado |
|---|---|---|---|---|---|---|
| `harness-ship` p90 | 529 s | 351 s (−34 %) | 348 s | 350 s | < 300 s | no cumplida |
| C4 claude-code (bloqueos comparables / sesión) | 2,00 | 1,09 (−46 %) | 1,08 | 1,25 | ≤ 1,0 | no cumplida (cerca) |
| Sesiones con ≥ 3 verificaciones completas | 30,7 % | 19,8 % (−36 %) | 20,5 % | 20,5 % | ≤ 10 % | no cumplida |
| Llamadas por sesión p50, claude-code | 28 | 44 (+57 %) | 45 | 47 | ≤ 24 | no cumplida (confundida por F7) |

Sesiones por corte: completa 324 (claude-code 268), limpio 275 (253), post-F7 limpio 211 (189).

### Observadas

| métrica | L-003 | completa | limpio |
|---|---|---|---|
| C4 total | 2,41 | 1,67 | 1,33 |
| C4 antigravity | 4,45 | 4,41 | 4,14 |
| ≥ 3 verificaciones completas, claude-code | 35,1 % | 21,3 % | 21,2 % |
| `git.repo-rewire` | 7 | 27 | 22 |
| `shell.rm-rf` | 19 (0,15/sesión) | 139 (0,43/sesión) | 120 (claude-code 112) |
| Tokens de output por sesión (todos los planes) | 37.161 | 48.030 | 47.128 |
| Tokens de output por sesión, Claude Max | 30.994 | 39.389 | 39.660 |
| Participación de Claude Max en el output | 69,4 % | 67,8 % | 77,4 % |
| Tokens de output por sesión, Gemini | 67.713 | 89.383 | 133.016 |

### Lectura

- **F10 funcionó como se esperaba.** `shell.native-read` y `gh.prefer-pr-status` dejaron de bloquear, y C4 de claude-code bajó de 2,00 a ~1,1. Lo que queda de C4 lo explican sobre todo `shell.rm-rf`, `read.oversize`, `shell.polling` y `multica.prefer-ctx`. Este último aparece solo en antigravity, cuyo brief todavía lo pide.
- **F3/F4 bajaron el gate apilado pero no lo eliminaron.** Ship p90 pasa de 529 s a ~350 s y las sesiones con ≥ 3 verificaciones completas de 31 % a ~20 %. El piso del gate sellado (243 s en L-003) deja poco margen para llegar a < 300 s en p90 si una sesión vuelve a sellar después de un rebase o de una ronda de QA.
- **Llamadas p50 no se puede comparar 1 a 1.** Desde el plegado F7, una issue de producto es una sola sesión de fullstack-eng (antes eran backend y frontend), y el corte post-F7 da 47. La telemetría no registra agente ni issue, así que la comparación por issue que pedía el caveat de F7 **no se puede calcular** con estos datos. Queda como deuda de instrumentación.
- **`shell.rm-rf` se triplicó por sesión, y buena parte parecen falsos positivos.** Entre los disparadores del corte limpio hay `multica issue comment` (19), `mkdir` (8) y `git checkout` (8), además de `rm`/`Remove-Item` reales (54). Pasa a `GOZS-1305` junto con F8/F9/F11.
- **Tokens por sesión subieron ~27 %**, en línea con sesiones más largas de fullstack-eng (Opus 5.5) que hacen el trabajo de dos.
