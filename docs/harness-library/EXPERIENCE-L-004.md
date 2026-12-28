# L-004 — Menos tokens desperdiciados (GOZS-1600)

- **Estado:** `completed` (cierre anticipado en `GOZS-1728`; apertura en `GOZS-1605`). Cambios del arnés en `GOZS-1601`, `GOZS-1602` y `GOZS-1603`.
- **Ventana:** abierta el 2026-12-18T15:56:54Z (OK de Gabriel, `GOZS-1635`); cierre previsto el 2026-12-25T15:56:54Z (7 días, 168 h); **cerrada antes, el 2026-12-25T14:42:01Z**, a pedido de Gabriel para empezar el análisis post mortem (1 h 14 min antes; 166,75 h medidas, 99,3 %). `after.start` registrado en `LEDGER.json` en `GOZS-1635`.
- **Hipótesis:** con el gate por etapas detrás de una cola de 2 corridas, el guard calibrado, el aviso de sesión inflada y el relevo con `harness-resume`, claude-code baja las sesiones con 3 o más verificaciones completas a ≤ 15 % y C4 a ≤ 0,9, sin aflojar los límites de seguridad. Queda observado ship p90. La parte del gasto de `fullstack-eng` que cae en corridas de 10 M o más de cache read tiene meta ≤ 50 %, y la de 20 M o más, ≤ 25 % (decisión de Gabriel, 18 dic).
- **Línea base (L-003B, 7 días, corte completo):** ship p90 351 s · C4 claude-code 1,09 · sesiones con 3 o más verificaciones completas 19,8 % (claude-code 21,3 %) · llamadas p50 claude-code 44 · llamadas por PR 189,2 (163,3 después del plegado F7) · `shell.rm-rf` 139 bloqueos · `git.repo-rewire` 27 bloqueos.
- **Línea base de consumo (datos de Gabriel, L-003B post-F7):** gasto ponderado en Opus 5.5: `fullstack-eng` 60,3 % (145 corridas), `qa-eng` 19,8 %, `PM-GOZster` 19,1 %, `dogfood-user` 0,8 %. En `fullstack-eng`, 44 corridas de 10 M o más de cache read concentran el 65,7 % de su gasto y 16 corridas de 20 M o más, el 36,7 %. El 57,7 % de las corridas de QA son re-revisiones.
  - **Fórmula:** corridas con `started_at` entre 2026-12-09T17:19:00Z y 2026-12-16T03:55:47Z; solo las entradas de uso con `claude-opus-5-5`. Gasto de la corrida = input + 5 × output + 1,25 × cache_write + 0,1 × cache_read; el cache read de la corrida es la suma de esas entradas.
  - **Control:** `fullstack-eng` 145 corridas (44 con 10 M o más = 65,7 %; 16 con 20 M o más = 36,7 %), `qa-eng` 163 y `PM-GOZster` 366.
  - **Metas de cache read (decisión de Gabriel, 18 dic, sin cambio respecto de la apertura):** gasto de `fullstack-eng` en corridas de 10 M o más de cache read ≤ 50 % y en corridas de 20 M o más ≤ 25 %.
  - **Observación después del corte (no es meta nueva):** 63,9 % en corridas de 10 M o más y 46,5 % en corridas de 20 M o más, sobre 52 corridas de dos días.
- **Metas:** [`L-004-targets.json`](./L-004-targets.json), registradas en `LEDGER.json` antes de `after.start`. Aprobadas por Gabriel (@Fresias), 2026-12-17, y recalculadas con las corridas del 15 al 17 dic (`GOZS-1627`, ver [Cómo se calibraron las metas](#cómo-se-calibraron-las-metas)). Antigravity queda como observada.
- **Condición de inicio:**
  - [x] Merge en `main` de los tres PRs del arnés (`GOZS-1601`, `GOZS-1602` y `GOZS-1603`) y de `GOZS-1622`, `GOZS-1623`, `GOZS-1628` y `GOZS-1629` (también entró `GOZS-1624`; `main` en `46e620a1`).
  - [x] `GOZS-1628` (el gate registra `session` y `model` en `gate-runs.jsonl`) entró antes de `after.start`, así que M5 por runtime se puede medir.
  - [x] Reinstalación del instalador de claude-code desde `main` con `--check` en código 0 (18 dic).
  - [x] Cambios de modelo de Multica aplicados y anotados con fecha y hora (ver [Qué cambió](#qué-cambió)).
  - [x] Cierre de ADR-007 (`GOZS-1537`).
  - [x] OK de Gabriel para registrar `after.start`: 2026-12-18 a las 15:56:54 UTC, registrado en el PR de solo docs de `GOZS-1635` (también entraron `GOZS-1632` y `GOZS-1633`; `main` y `develop` sincronizados).
- **Fuera de la medición:** la mejora del build (`next build` sin repetir el chequeo de tipos después de un `typecheck` en verde) no entra en la medición de L-004 y queda para cuando salga `GOZS-1604`, que está en backlog, depende de ADR-007 y no tiene fecha. Costo: durante la ventana el gate sigue chequeando tipos dos veces, así que la etapa `build` y el piso de ship no reflejan ese ahorro.
- **Congelamiento:** rige desde el merge del PR de `GOZS-1635` hasta el 2026-12-25T15:56:54Z: `harness-merge-check` congela toda PR que toque `harness/`, `harness-kit/`, hooks o briefs (excepciones de seguridad con la etiqueta `harness-exception` de @Fresias después del último push). Los issues de arnés en backlog (por ejemplo `GOZS-1626`) esperan al cierre.
- **Medición al cierre:** los dos comandos de [Comandos de medición](#comandos-de-medición) con `--since 2026-12-18T15:56:54Z --until 2026-12-25T15:56:54Z`, contra el deep-dive de L-003B y `L-004-targets.json`; el resultado va en [Resultados](#resultados) y en `metrics.after` del LEDGER.

## Qué cambió

| PR | Cambio |
|---|---|
| `GOZS-1601` | Telemetría v4: `branch`, `issue`, `reason`, `match` y tokens acumulados (`tok`) en `events.jsonl`. El gate corre por etapas (`typecheck`, `build`, `test`) con tiempos en `gate-runs.jsonl` y el log completo en `gate-logs/`. Cola de 2 gates a la vez, con espera acotada y salida limpia (código 75) antes del `timeout 590` de los agentes; desde `GOZS-1624` la espera de turno es de 90 s y los mensajes de salida 75 y 124 dicen qué hacer. |
| `GOZS-1602` | `git.repo-rewire` decide con el matcher anterior a L-004 y levanta el bloqueo solo para la lectura de `core.hooksPath` y para texto que es un dato demostrable (mensaje de commit, cuerpo de comentario, patrón de búsqueda); corregido en `GOZS-1622`. `db.append-only` compara contra `origin/main` y, desde `GOZS-1629`, también contra `develop`: una migración que ya está en `develop` no se corrige (reemplaza la decisión de `GOZS-1533`, que permitía corregir una migración que solo estaba en `develop`). `shell.rm-rf` sigue bloqueado al 100 %: el mensaje apunta a `harness-clean.mjs` y la telemetría guarda qué lo disparó. `harness-clean.mjs` y `harness-base-wt.mjs` nuevos. `remediate.session-bloat` avisa a 10 M de cache read o 90 llamadas a herramientas y avisa fuerte a 20 M. `multica.prefer-ctx` pasa a `observe`. |
| `GOZS-1603` | `harness-ship.mjs` no abre una segunda PR para el mismo issue. `harness-approve.mjs` deja el veredicto de QA atado al commit revisado. `harness-resume.mjs` arma el relevo con `.harness/progress.md`, `.harness/last-gate.json` y `.harness/last-actions.jsonl`. Evento pasivo `quota-hit`. |

**Merges directos:** los PR #1125 (`GOZS-1602`), #1127 (`GOZS-1603`) y #1130 (`GOZS-1605`, apertura de L-004 en el LEDGER) los aprobó y mergeó Gabriel directo en `main` el 2026-12-17. Fue su decisión; queda anotado para quien lea el historial de GitHub.

Fuera del repo, antes de la ventana (anotar fecha y hora de cada cambio): `qa-eng` pasó de Opus 5.5 a Sonnet 5.5 el 2026-12-17 ~08:34 hora local (~11:34 UTC); `qa-eng-high` (nuevo, Opus 5.5) desde esa misma hora; PM-GOZster pasó de Opus 5.5 a Sonnet 5.5 el 2026-12-17 a las 11:31:33 UTC (08:31:33 hora local), cambio hecho por Gabriel (dato de las tareas de PM en el export de Multica del 17 dic: la última corrida con Opus 5.5 fue a las 11:23:43 UTC).

**Caveat:** los cambios de modelo mueven el gasto aunque el arnés no cambie. El cierre reporta el consumo por agente y por modelo, y separa las sesiones de antes y después de cada cambio.

**Caveat:** la línea base no tiene eventos v4. Los tiempos por etapa del gate, los avisos de sesión inflada y los eventos `resume` y `quota-hit` no tienen valor anterior: su referencia son las corridas entre el merge de `GOZS-1601` y `after.start`.

**Caveat:** los tokens por sesión (`tok`) salen del transcript de Claude Code. Antigravity no los emite.

Los límites de seguridad siguen en `enforce` (`rm -rf`, `reset --hard`, `force-push`, `worktree`, `git branch -m`, `.env`, polling).

## Cómo se calibraron las metas

Los valores salen de datos, no de estimaciones.

1. Tiempos del gate desde el merge de `GOZS-1601`: `node harness-kit/core/scripts/harness-gate-runner.mjs --summary --since <merge de GOZS-1601>`. Pegar acá corridas, p50, p90 y máximo de `total`, `espera de turno` y cada etapa.
2. Meta de ship p90: no puede quedar por debajo del total p90 del gate en verde más la espera de turno p90.
3. Consumo por agente con el mismo corte de la línea base (corridas de 10 M o más y de 20 M o más de cache read en `fullstack-eng`).
4. Resultado: metas propuestas por PM-GOZster con `harness-gate-runner.mjs --summary` del 2026-12-17 (7 corridas: 6 verdes y 1 roja en `typecheck`, todas del mismo día; total verde p50 276,5 s y p90 396,8 s; espera de turno p90 2 ms) y aprobadas por Gabriel en GOZS-1605. `ship_p90` queda observado porque el piso medido (396,8 s) ya supera la línea base L-003B (350,7 s).
5. Recálculo con todas las corridas del 15 al 17 dic (`GOZS-1627`; los comandos C1 a C5 están en ese issue) y decisión de Gabriel del 2026-12-17:
   - **Muestra aceptable, aprobados:** ship p90 por deep-dive 362,0 s (137 llamadas a `harness-ship`) · C4 claude-code 1,09 (la meta sigue en ≤ 0,9) · llamadas p50 claude-code 29 · C4 total 1,53 · `shell.rm-rf` 37 · `git.repo-rewire` 17 · tokens de output por sesión 54.449 (Claude 43.508, Gemini 97.758) · participación de Claude 63,8 %.
   - **Muestra débil, observación sin meta:** todo lo que sale de `gate-runs.jsonl`, que tiene 0 corridas del 15, 0 del 16 y 16 del 17. M5 20,0 % (2 de 10 issues) · piso de ship 438,9 s · etapas del gate: typecheck p90 27,5 s, build p90 45,6 s, test p90 364,8 s, espera de turno p90 2 ms y 0 corridas con código 75. También 4 avisos de sesión inflada, 0 `multica.prefer-ctx`, 2 `resume` y 0 `quota-hit`. No se fijan como meta ni se calibran con datos de la ventana, porque la ventana se juzgaría contra sí misma. El 20,0 % de M5 sale de 10 issues de un solo día y se cuenta por issue, no por sesión: es referencia, no línea base firme. La meta principal sigue en ≤ 15 %.
   - **Sin valor:** M5 de claude-code (`full_verif_ge3_pct_claude_code`). `session` y `model` vienen en `null` en `gate-runs.jsonl` hasta `GOZS-1628`.
6. Metas de cache read de `fullstack-eng` (decisión de Gabriel, 18 dic): quedan en ≤ 50 % (corridas de 10 M o más) y ≤ 25 % (20 M o más), como en la apertura. Los valores de después del corte (63,9 % y 46,5 %, 52 corridas de dos días) son observación, no meta nueva.

## Pruebas en el host antes de la ventana

| Prueba | Resultado |
|---|---|
| Tres gates a la vez (`GOZS-1631`, 18 dic, `main` en `46e620a1`) | Dos corrieron (416 s y 441 s); el tercero esperó 90 s y salió con código 75. Ninguno salió con 124. |
| Relevo con `harness-resume` (`GOZS-1631`, 18 dic) | Alcanzó para retomar en una sesión nueva. Observaciones: sin notas de avance, `harness-resume` debería remitir al comentario "Relevo:" del issue; y muestra `origin/main` como base cuando el proyecto usa `develop`. |

**Fricciones del relevo (procedimiento, sin cambio de código):**

- Si la rama ya está tomada por el worktree de la sesión anterior: `git checkout --detach origin/<rama>` y, al final, `git push origin HEAD:<rama>`.
- El nombre de la rama va en la primera línea del comentario "Relevo:".

## Comandos de medición

```bash
node harness-kit/core/scripts/harness-telemetry.mjs --deep --since <inicio> --until <fin> --idle-min 15 --min-schema 3 \
  --compare <deep-dive de L-003B> --targets docs/harness-library/L-004-targets.json

node harness-kit/core/scripts/harness-gate-runner.mjs --summary --since <inicio> --until <fin>
```

El deep-dive de L-003B se regenera con `--since 2026-12-09T03:55:47Z --until 2026-12-16T03:55:47Z`. Para dejar fuera las sesiones de instaladores viejos, repetir el primer comando con `--min-schema 4` y reportarlo como corte aparte.

## Resultados

Cierre anticipado en `GOZS-1728` (25 dic 2026). Ventana medida: `2026-12-18T15:56:54Z` → `2026-12-25T14:42:01Z`, contra L-003B regenerada con los mismos parámetros (`--idle-min 15 --min-schema 3`). Los números salen de la Parte 1 del informe final adjunto a `GOZS-1728` y están en `metrics.after` del LEDGER. Las metas se registran tal cual, sin recalibrar. Solo hay sesiones de claude-code (0 de Antigravity); el corte `--min-schema 4` es idéntico al principal.

### Metas

| Meta | L-003B | L-004 | Delta | Meta | Estado |
|---|---|---|---|---|---|
| C4 claude-code, bloqueos comparables por sesión | 1,09 | 0,41 | −62,4 % | ≤ 0,9 | **cumplida** |
| Sesiones con 3 o más verificaciones completas | 19,8 % | 43,3 % | +118,7 % | ≤ 15 % | **no cumplida** |

### Observadas

| Métrica | L-003B | L-004 |
|---|---|---|
| harness-ship p90 | 350.703 ms | 520.770 ms (+48,5 %) |
| Verificaciones completas ≥ 3, claude-code | 21,3 % | 43,3 % |
| Llamadas por sesión p50, claude-code | 44 | 28 |
| C4, todas | 1,67 | 0,41 |
| `shell.rm-rf` (bloqueos) | 139 | 8 |
| `git.repo-rewire` (bloqueos) | 27 | 0 |
| Avisos `remediate.session-bloat` | 0 | 49 eventos en 38 de 170 sesiones |
| `multica.prefer-ctx` en observe | 0 | 0 |
| Tokens de output por sesión, Claude Max | sin dato | 31.514 (100 % de participación) |

### Datos de la ventana

- **Telemetría:** 170 sesiones, 7.927 acciones, 15.929 eventos; bloqueos por sesión 0,5. Opus 5.5: 110 sesiones, 60,3 acciones por sesión, 60 bloqueos; Sonnet 5.5: 60 sesiones, 21,6 acciones por sesión, 25 bloqueos. Bloqueos totales 85 (69 comparables), todos recuperados; tiempo perdido estimado 0,7 h.
- **Gate (`gate-runs.jsonl`):** 196 corridas: 116 verdes, 60 rojas, 20 sin turno (código 75). Total verde p50 383,2 s, p90 479,4 s, máx 541,7 s. Espera de turno p50 3 ms, p90 90,0 s. Etapas p90: typecheck 30,8 s, build 45,3 s, test 435,2 s. `harness-ship`: 239 llamadas en 65 sesiones, p50 346 s, p90 525 s. 66 sesiones crean PR, con 159 corridas del gate (p50 2, p90 5, máx 10). La línea base L-003B no tiene `gate-runs.jsonl`.
- **Corridas de agentes en Multica (497 corridas, 92 issues):** PM-GOZster 199 (3,7 h, 273.615 de output), qa-eng 44 (2,2 h, 144.827), qa-eng-high 66 (6,4 h, 677.317), fullstack-eng 173 (39,6 h, 3.488.430; 4 canceladas), UI/UX 7 (0,2 h, 61.114), dogfood-user 8 (1,0 h, 170.323). Cache read por agente: 114,7 M, 23,6 M, 132,9 M, 796,2 M, 4,7 M y 39,1 M. Por modelo: Opus 5.5 968,3 M de cache read y 4,34 M de output; Sonnet 5.5 143,0 M y 0,47 M. `cost_usd_ticks` viene en cero.
- **GitHub:** 78 PR mergeados (75 a `develop`, 3 a `main`); apertura a merge p50 1,5 h, p90 8,0 h; 177.368 líneas agregadas y 86.951 borradas; 8 archivos por PR (p50).
- **Multica:** 122 issues con actividad (87 done, 14 in_review, 8 backlog, 6 blocked, 4 todo, 3 cancelled).

### Inferencias (no son datos)

Cada una dice en qué dato se apoya y qué no se comprobó. Son de PM-GOZster en el informe final de `GOZS-1728`, no conclusiones del experimento.

- **I1:** el guard calibrado redujo los bloqueos evitables (C4 −62 %, `rm-rf` 139 → 8, `repo-rewire` 27 → 0). No se aisló el efecto de L-004 del cambio de modelos ni del plegado F7.
- **I2:** la baja de llamadas por sesión (44 → 28) viene en parte de que cada sesión toma menos trabajo. La mezcla de modelos cambió (Sonnet pesa más) y el p50 no se separó por tipo de tarea.
- **I3:** la meta de verificaciones completas falló porque el gate se repite (60 rojas contra 116 verdes), no porque el arnés lo empeore. No se clasificó por qué falló cada corrida roja.
- **I4:** el ship más lento (+48 %) se explica en parte por el build que repite el typecheck y por la cola de 2. No se midió build sin typecheck ni el efecto de la cola por separado; con espera de turno p50 de 3 ms, la cola afecta a pocas corridas (las 20 sin turno).
- **I5:** el aviso de sesión inflada no es ruidoso (38 de 170 sesiones, 22 %). Sin línea base ni dato de si cambió la conducta de la sesión.
- **I6:** el consumo de tokens está dominado por cache read y por Opus. No hay línea base de tokens en L-003B.
- **I7 e I8:** `fullstack-eng` concentra el trabajo (173 corridas, 39,6 h); las corridas de PM-GOZster son sobre todo chat (177 de 199) y cortas. No se separó trabajo útil de reintentos y relevos.
- **I9:** muestra suficiente para las metas principales y débil para el gate.
- **I10:** la hipótesis queda **parcialmente apoyada**: mejora el comportamiento del guard y de las sesiones, no el costo del gate. No hay medida directa de tokens desperdiciados, solo proxies.

### Caveats del cierre

- Ventana cortada 1 h 14 min antes de lo planificado.
- Solo Claude Code; Opus y Sonnet mezclados. Subagentes y MCP no se registran en la telemetría del arnés.
- Los tokens por día de Multica no coinciden con las sesiones del arnés (fuentes y cortes distintos).
- Las metas de cache read de `fullstack-eng` (≤ 50 % en corridas de 10 M o más, ≤ 25 % en 20 M o más) no se calcularon en este cierre; quedan para el post mortem.

### Preguntas abiertas para el post mortem

1. ¿Por qué fallaron las 60 corridas rojas del gate? (`harness/telemetry/gate-logs/`)
2. ¿Qué parte del +48 % de ship viene de la cola y cuál del build duplicado?
3. ¿Cuántos tokens de cada sesión fueron cache read evitable?
4. ¿Los avisos de `session-bloat` cambiaron lo que hizo la sesión después?
5. ¿Qué metas conservar, recalibrar o descartar para L-005?
