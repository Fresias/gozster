# L-003B — Unhobbling del arnés (GOZS-1300 / GOZS-1302)

- **Estado:** `completed` (cerrada en `GOZS-1556` al terminar los 7 días; hipótesis refutada, con mejora en 3 de 4 metas). Ventana abierta en `GOZS-1304`; cambios del arnés en `GOZS-1302`; cierre anticipado de L-003 en `GOZS-1301`.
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

Fuente: el campo `error` de las corridas en `multica agent tasks` (PM, qa-eng y fullstack-eng), `multica runtime usage` y, para el 11/12, lo que confirmó Gabriel (GOZS-1556, 2026-12-16).

| Fecha y hora (UTC) | Modelo | Qué se cortó |
|---|---|---|
| 2026-12-09T12:18Z | Claude Max (Opus 5.5) | `You've hit your 5-hour limit · resets 11:30am` (14:30Z) en 2 corridas de fullstack-eng. Es antes del plegado F7, así que los cortes post-F7 lo excluyen. |
| 2026-12-11T01:22Z → 23:02Z | Claude Max | Claude sin cuota por límite de uso, según Gabriel. Las corridas de Claude no lo registran como error: los agentes pasan a Antigravity y Claude registra solo 213 k tokens de output ese día. |
| 2026-12-13T01:34Z → 03:15Z (sábado 12/12 22:34 ART → domingo 13/12 00:15 ART) | Claude Max (Opus 5.5) | `You've hit your weekly limit · resets Dec 15, 9pm` en 8 corridas de fullstack-eng y qa-eng. Pese al aviso, Claude siguió corriendo: Opus 5.5 registra 1,79 M tokens de output el 12-13 y 1,84 M el 12-14. |
| 2026-12-14T18:40Z | Claude Max (Opus 5.5) | `You've hit your 5-hour limit` en una corrida del PM. Desde 18:54Z todas las corridas van a Antigravity, hasta las 00:45–00:51Z del 2026-12-16, cuando vence el reset anunciado del límite semanal (2026-12-15 21:00 ART = 2026-12-16 00:00Z). El 2026-12-15 no hay tokens de Claude. |
| 2026-12-16T00:43Z | Gemini (Antigravity, cuota individual) | `Individual quota reached … Resets in 138h` en qa-eng. Ya había avisos de cuota de Gemini con reset de 2 a 4 h el 11/12 y el 15/12. |

El corte limpio usa `2026-12-14T18:54Z` porque es cuando cambia el runtime. El aviso semanal del sábado 12/12 no cortó Claude: hubo dos días más de corridas en Opus 5.5.

El tramo en Antigravity de 2026-12-11T01:22Z a 23:02Z también fue por falta de cuota de Claude (lo confirmó Gabriel). Ninguna corrida de Claude de esos agentes falla por límite ese día, porque el cambio a Antigravity se hizo antes de que fallaran (la primera corrida en Antigravity es de qa-eng, a las 01:22Z). Durante ese tramo, Gemini avisa cuota a las 04:14Z y a las 21:34Z.

## Resultados

Cierre en `GOZS-1556` con la ventana completa (`2026-12-09T03:55:47Z` → `2026-12-16T03:55:47Z`). Comando de la sección anterior, `--compare` contra el deep-dive de L-003 regenerado (14.453 eventos y 131 sesiones, igual que en `GOZS-1301`). Los números de cada corte están en `LEDGER.json` (`metrics.after.cuts`).

### Veredicto

**Hipótesis refutada: 0 de 4 metas cumplidas.** Tres de las cuatro mejoran mucho respecto de L-003 y quedan cerca de la meta. La cuarta (llamadas por sesión) empeora, pero el plegado F7 la vuelve no comparable: medida por PR queda casi igual.

| Meta | L-003 | Completa | Post-F7 | Limpia | Limpia post-F7 | Limpia post-GOZS-1366 | Meta | Estado |
|---|---|---|---|---|---|---|---|---|
| harness-ship p90 | 529 s | 351 s | 351 s | 348 s | 350 s | 346 s | < 300 s | no cumplida (−34 %) |
| C4 claude-code | 2,00 | 1,09 | 1,25 | 1,08 | 1,25 | 1,23 | ≤ 1,0 | no cumplida (−46 %) |
| Sesiones con 3 o más verificaciones completas | 30,7 % | 19,8 % | 19,6 % | 20,5 % | 20,5 % | 18,8 % | ≤ 10 % | no cumplida (−36 %) |
| Llamadas por sesión p50, claude-code | 28 | 44 | 45,5 | 45 | 47 | 46 | ≤ 24 | no cumplida (+57 %) |

Cortes: **completa** = toda la ventana; **post-F7** = desde `2026-12-09T17:19Z`; **limpia** = hasta `2026-12-14T18:54Z` (antes del segundo tramo en Antigravity); **limpia post-F7** = `17:19Z` → `2026-12-14T18:54Z`; **limpia post-GOZS-1366** = desde el merge de `GOZS-1366` (`2026-12-09T21:18:44Z`) → `2026-12-14T18:54Z`. Los cinco cortes dan el mismo veredicto, así que ni el eval F7, ni `GOZS-1366`, ni los tramos en Antigravity lo explican.

### Observadas

| Métrica | L-003 | Completa | Limpia post-F7 |
|---|---|---|---|
| harness-ship p50 | 204 s | 114 s | 25 s |
| Verificaciones completas ≥ 3, claude-code | 35,1 % | 21,3 % | 21,5 % |
| C4 total (todas) | 2,41 | 1,67 | 1,55 |
| C4 antigravity | 4,45 | 4,41 | 4,14 |
| Llamadas por PR (todas las sesiones / sesiones que crean PR) | 153 | 189 | 162 |
| Sesiones que crean PR | 48 | 112 | 89 |
| Tokens de output por sesión, Claude Max | 30.994 | 39.389 | 44.704 |
| Participación de Claude Max en los tokens de output | 69,4 % | 67,8 % | 74,3 % |
| Tokens de output por sesión, Gemini | 67.713 | 89.383 | 133.016 |
| `shell.rm-rf` (bloqueos) | 19 | 139 | 114 |
| `git.repo-rewire` (bloqueos) | 7 | 27 | 19 |

### Lectura

- **Gate una sola vez (F3/F4):** funcionó a medias. La mediana de `harness-ship` cae de 204 s a 114 s (25 s en el corte limpio, porque el sello se reutiliza) y el p90 de veces que se corre el gate por sesión con PR baja de 5 a 3. El p90 de `harness-ship` sigue en ~350 s: es el costo de un gate completo en este host, no gates apilados. Bajar de 300 s pide acelerar el gate en sí, no más reglas.
- **Reglas de direccionamiento en observe (F10):** C4 de claude-code cae a la mitad. `shell.native-read` registró 3.291 hits en observe (10,2 por sesión): en `enforce` habría sido la mayor fuente de fricción de la ventana. Se queda en observe.
- **Llamadas por sesión:** suben de 28 a 44, pero el dato no se compara 1 a 1. Con F7, `fullstack-eng` hace en una sesión lo que en L-003 eran dos (backend y frontend), y la mezcla de modelos cambió: 249 sesiones de Opus 5.5 (60 acciones por sesión) contra 19 de Sonnet 5.5 (37). Por PR, en los cortes post-F7, pasa de 153 a 162-165 llamadas (+6 %). La telemetría no registra issue ni rama, así que este proxy es lo más cercano a "por issue".
- **Antigravity** sigue en C4 ~4,4. Su instalador no se reinstaló para L-003B: los 108 bloqueos de `multica.prefer-ctx`, todos de antigravity, son del arnés anterior.
- **Límites de seguridad:** ninguno se aflojó, pero dos subieron. `shell.rm-rf` pasa de 19 a 139, en buena parte por borrar temporales fuera del repo (`rm reply.md` o `Remove-Item` de carpetas scratch después de publicar el comentario, que el brief de Multica pide). `git.repo-rewire` pasa de 7 a 27: 11 por renombrar la rama `agent/*` y 5 por crear worktrees. Las dos merecen revisar falsos positivos, con medición propia, igual que F8 en `GOZS-1305`.
- **Consumo:** los tokens de output por sesión de Claude suben un 27 % (44 % en el corte limpio post-F7), lo que coincide con sesiones más largas de `fullstack-eng` en Opus 5.5.

### Caveats

- **Antigravity durante la ventana:** de 2026-12-11T01:22Z a 23:02Z (Claude sin cuota, confirmado por Gabriel) y de 2026-12-14T18:54Z a 2026-12-16T00:51Z (límites del plan Max: semanal avisado el 12/12 y de 5 h el 14/12, ver tabla). Los cortes limpios excluyen el segundo tramo. El primero queda dentro, pero solo mueve las métricas de antigravity y de "(todas)"; las de claude-code no cambian de estado en ningún corte.
- **Eval F7:** sus corridas (sin PR) inflan las llamadas por PR del corte completo (189). Los cortes post-F7 las excluyen.
- **`window.durationDays = 2`** en `LEDGER.json` es la ventana before (L-003, 2,02 días; invariante de `GOZS-767`). La after duró los 7 días planeados (`window.after.durationDays`).

### Siguiente

Las medidas de `GOZS-1305` (F8, F9, F11) quedan habilitadas, una variable por vez. Candidatas nuevas: los falsos positivos de `shell.rm-rf` (temporales fuera del repo) y de `git.repo-rewire`, la velocidad del gate en sí para el p90 de `harness-ship` y la reinstalación del instalador de antigravity si se sigue usando.
