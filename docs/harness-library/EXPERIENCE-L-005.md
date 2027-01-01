# L-005 — Gate a la mitad, encadenamiento por wakeups y contexto acotado (GOZS-1731 / GOZS-1732)

- **Estado:** `completed`. Cierre anticipado por decisión de Gabriel del 2027-01-01 (`GOZS-1894`), antes de los 7 días: ventana medida del 2026-12-29T14:31:58Z al 2027-01-01T17:56:06Z (75,4 h, 3,14 días). Resultado: **parcial** (ver «Resultados»).
- **Ventana:** abierta el 2026-12-29T14:31:58Z (`GOZS-1807`: al merge de `GOZS-1806` (#1266), tras la validación en el host de `GOZS-1805`). Cierre previsto el 2027-01-05T14:31:58Z si hay volumen mínimo; si no, se extiende de a un día hasta el 2027-01-12T14:31:58Z. `after.start` registrado en `LEDGER.json`.
- **Hipótesis:** con las etapas de conducta de L-005 (contexto con `--compact-window`, gate nuevo, ship con reintento por wakeup, `multica-post`, reglas en `observe`) y el brief actualizado, el gate verde p50 baja de 403,6 s a ≤ 179,5 s; las sesiones con 3 o más verificaciones completas bajan de 47,1 % a ≤ 25 %; las señales `orch.plain-mention` y `orch.content-file-outside` casi desaparecen; y el cache read de `fullstack-eng` en sesiones de 10 M o más baja de 84,7 % a ≤ 60 %. Todo eso sin perder bloqueos de seguridad.
- **Línea base:** telemetría v5 del almacén del repo (`<git-common-dir>/harness/telemetry`), del 2026-12-25T21:17Z al 2026-12-28T13:46Z (64,5 h, 50 sesiones). Bases y calibración en `GOZS-1731`.
- **Metas:** [`L-005-targets.json`](./L-005-targets.json). Las aprobó Gabriel (@Fresias) el 2026-12-28 y se registran en `LEDGER.json` antes de `after.start`.
- **Almacén `~/.harness`:** se quitó de `observedByStore` por decisión de Gabriel (2026-12-28). No se usa porque 50 de sus 63 sesiones son los mismos tramos previos al checkout del almacén del repo.
- **Condición de inicio:**
  - [x] Merge de la PR de `GOZS-1732`.
  - [x] Reinstalación con `install.mjs --check` en código 0, con `autoCompactWindow` 200000 (`GOZS-1800`).
  - [x] Validación en el host sobre `main` `1d2b999a` (`GOZS-1794`, `GOZS-1800`, `GOZS-1805`): briefs, `harness-export` real, `multica-post --expect-handoff` con `trigger_outcomes` (`GOZS-1801`) y daemon con `HARNESS_GATE_SLOTS=2`.
  - [x] Aprobación escrita de Gabriel sobre `L-005-targets.json` (2026-12-28).
- **Congelamiento:** levantado al cierre (2027-01-01T17:56:06Z, `closed_at` en `LEDGER.json`). Mientras la ventana estuvo abierta, `harness-merge-check` congeló toda PR que tocara `harness/`, `harness-kit/`, hooks o briefs (excepciones con la etiqueta `harness-exception` de Gabriel, `Fresias` en GitHub, después del último push). Excepciones mergeadas en la ventana: #1276 (`GOZS-1834`), #1278 (`GOZS-1833`) y #1282 (`GOZS-1808`).
- **Salvedades:**
  - La base es corta (2,7 días) y mezcla modelos: `fullstack-eng` y `qa-eng-high` corren en Opus 5.5; PM, `qa-eng` y UI, en Sonnet 5.5. Las metas por agente se leen por agente y modelo.
  - No hay base de bloqueos perdidos: la meta es 0 por criterio.
  - La latencia del hook por llamada no está medida.
  - El `tok` de v5 es acumulado por sesión: los tokens de una sesión salen de su último snapshot, no de la suma.
- **Benchmark (`GOZS-1731`):**
  - Nivel 1, con el control `no-cerro-antes` corregido: 2/3 contra 2/3.
  - Replay del corpus de base: 0 bloqueos perdidos y 0 nuevos, con 99,72 % de acuerdo.
  - PPC de `GOZS-1732` sobre el corpus v5 (2.649 llamadas): 0 perdidos y 0 nuevos, con 99,74 % de acuerdo.

- **Nivel 1 repetido (`GOZS-1786`)**, con los supuestos del rol `pm` corregidos (brief de Multica del PM en el sandbox, y el squad y el dueño reales en `harness/bench/fakes.json`): 4/4. El ctx0 del PM sube de 33 k a 43,9 k (el real es 38,5 k).
- **Respaldo del almacén:** `harness-telemetry-backup.mjs` hace una instantánea diaria comprimida y con sha256, y la dispara `harness-ship`. El destino es `~/.harness/backups/<repo>/` o, si está definido, `HARNESS_TELEMETRY_BACKUP_DIR`.

- **Cambio con la ventana abierta (`GOZS-1834`, 2026-12-30, aprobado por Gabriel):** tres palancas sobre las metas `orch.*`, en un solo PR del arnés.
  - **O1:** los briefs nombran a «Gabriel (`Fresias` en GitHub)». Antes decían `@Fresias` suelto, una mención que nadie resuelve.
  - **O2:** regla `multica.post-required` (enforce, conmutable a observe u off). Deniega `issue comment add`, `issue create` o `issue update` cuando el archivo del cuerpo está fuera de la cwd o el cuerpo tiene un `@nombre` suelto fuera de código y enlaces. El deny trae el comando `multica-post` exacto; `multica-post` ahora acepta `--attachment`.
  - **O3:** las señales `orch.*` solo cuentan cuando el comando corrió el CLI de Multica. Así un `grep` que imprime el texto del CLI ya no cuenta. El detector reconoce el CLI directo, `MULTICA_CLI_PATH`, una variable asignada desde él (`M="$MULTICA_CLI_PATH"; "$M" …`, `$m = $env:MULTICA_CLI_PATH; & $m …`) y las llamadas dentro de `$(…)` o backticks; el guard usa el mismo. El reporte profundo aplica el mismo filtro a los eventos guardados y, si no tienen `orch`, lo deriva del comando. La meta de `L-005-targets.json` no cambia; cambia la forma de medir. Estos son los valores antes y después (`--deep --idle-min 15 --min-schema 5`):

    | Señal | Base v5 (12-25 21:17Z → 12-28 13:46Z) | Ventana hasta 12-30 14:00Z |
    |---|---|---|
    | `orch.plain-mention` | 14 → 14 | 15 → 15 |
    | `orch.content-file-outside` | 15 → 15 | 13 → 11 |
    | `orch.no-agent-triggered` | 41 → 40 | — |

  - **Efecto esperado:** desde el merge, `orch.content-file-outside` y `orch.plain-mention` deberían bajar a casi cero en las sesiones nuevas, porque el guard frena el comando antes de que el CLI falle o publique una mención muerta. Los bloqueos nuevos de `multica.post-required` cuentan como fricción y no como pérdida. Al cerrar la ventana se comparan contra la base recalculada con el detector nuevo, no contra la anterior.

## Criterio de salida de la ventana

Se fija antes de `after.start` y no cambia con la ventana abierta. El detalle está en [`L-005-targets.json#exitCriteria`](./L-005-targets.json).

- **Duración:** 7 días desde `after.start`, con un mínimo de 30 sesiones de claude-code y 20 corridas del gate. Si a los 7 días no se llega a ese volumen, la ventana se extiende de a un día hasta un máximo de 14.
- **Corte de seguridad:** si aparece un bloqueo perdido, la ventana se cierra en el momento con «no funcionó».
- **Deciden** solo las metas firmadas con umbral. Las de la hipótesis son cinco: gate verde p50, verificaciones completas, `orch.plain-mention`, `orch.content-file-outside` y el cache read de 10 M. Las secundarias son tres: infraestructura del gate, C4 y el cache read de 20 M.
- **Resultados posibles:**
  - **Funcionó:** cero bloqueos perdidos, las 5 metas de la hipótesis cumplidas y a lo sumo 1 secundaria sin cumplir.
  - **Parcial:** se cumplen 3 o 4 metas de la hipótesis, o las 5 pero con 2 o más secundarias sin cumplir.
  - **No funcionó:** hubo bloqueos perdidos, o se cumplen 2 metas de la hipótesis o menos.
  - **Inconcluso:** a los 14 días todavía no se llegó al volumen mínimo.

## Cambios con la ventana abierta

Las metas, la línea base y el criterio de salida no cambian. Cada cambio queda acá con su fecha, para leer el p50 de `gate-runs.jsonl` antes y después.

- **2026-12-30, G1 (`GOZS-1833`):** `gate_projects.ignore` saca `harness/experience/GOZS-*.jsonl` de la selección de proyectos. Esa es la lección que `harness-ship` commitea en cada PR: hacía correr el proyecto `harness` (69 specs, 61-77 % del tiempo de test) en toda PR de producto. `probes/` y la biblioteca siguen sumando `harness`. Efecto esperado: el gate verde p50 de una PR de producto baja de 484 s a unos 240 s. Las 13 corridas con código 124 de la línea de `GOZS-1833` incluían `harness`.
- **2026-12-30, G3 (`GOZS-1833`):** `gate_stage_paths.build` hace que el gate omita `next build` cuando el diff no toca lo que Next compila: `src/` sin specs, `types/`, `public/`, `next.config`, `package*.json`, `tsconfig` y las configs de CSS. Con `--all`, en ramas de arnés o sin diff calculable corre todo. `gate-runs`, `last-gate` y el sello registran `stages_skipped`. CI sigue corriendo `next build` en toda PR (autorizado por Gabriel). Efecto esperado: de 14 a 38 s menos (75 s en frío) en PRs de solo tests, migraciones, docs o arnés.
- **2026-12-30, G2 (`GOZS-1833`), medido y no aplicado:** `HARNESS_VITEST_WORKERS` sigue en 4. Se midió `unit,db` (la selección de una PR de producto con G1) con el turno del gate tomado. Corriendo solo, sin otro gate: 4 → 217 s, 6 → 194-197 s, 8 → 181 s. Con un gate a 4 workers en paralelo: 4+4 → 409/409 s, 6+4 → 384/488 s con un test de timing en rojo en el compañero (`vi.waitFor`), 8+4 → 266/366 s. No hubo ningún timeout de `onTaskUpdate`, pero con dos gates la RAM llegó a 29,8-31,9 GB de 31,9. 6 no queda estable con carga y la ganancia sin carga es de unos 20 s, así que se aplica la regla de Gabriel: queda 4, con G1 y G3.

- **2026-12-31, #1282 (`GOZS-1808`, `harness-exception`):** las ramas `all_on_branch` corren el gate solas y con plazo de 900 s. Toca el gate, así que `gate_green_p50` también se lee desde su merge (2026-12-31T04:32:38Z).

## Resultados

### Cierre anticipado

- **Decisión:** Gabriel decidió el 2027-01-01 cerrar la ventana de inmediato, sin esperar los 7 días (`GOZS-1894`). Es una desviación del plazo de `exitCriteria.duration` que el propio criterio admite (`earlyClose`: «con una decisión escrita de Gabriel»).
- **Ventana medida:** 2026-12-29T14:31:58Z a 2027-01-01T17:56:06Z: 75,4 h (3,14 de los 7 días planeados, 44,9 %). `plannedEnd` 2027-01-05T14:31:58Z queda registrado.
- **Volumen:** 137 sesiones de claude-code (mínimo 30) y 143 corridas del gate (mínimo 20). Con el volumen cumplido, el cierre anticipado no topea el resultado en «parcial».
- **Corte de seguridad:** no se disparó. 0 bloqueos perdidos en el replay y ningún bloqueo de seguridad que el guard haya dejado pasar.
- **Metas, línea base y criterio:** sin cambios. El veredicto se lee con `exitCriteria` tal como estaba, incluida la regla de las excepciones: «si una excepción toca una etapa medida por una meta de la hipótesis, esa meta se mide desde el commit de la excepción».

### Cómo se midió

- **Deep final:** `harness-telemetry.mjs <git-common-dir>/harness/telemetry/events.jsonl --deep --since 2026-12-29T14:31:58Z --until 2027-01-01T17:56:06Z --idle-min 15 --min-schema 5 --compare <base> --targets docs/harness-library/L-005-targets.json`, sobre `main` `5bb13ab7`. 12.179 eventos, 6.085 acciones, 137 sesiones, todas claude-code. El cruce con `summarize` coincide.
- **Base:** regenerada con el mismo binario (2026-12-25T21:17:00Z a 2026-12-28T13:46:00Z). Da los mismos valores que las notas de `L-005-targets.json`: 47,1 %, 0,48, 14, 15, 84,7 % y 49,7 %.
- **Gate:** `gate_green_p50` y `gate_infra_red_pct` salen «sin datos» en `--compare` porque no tienen `path` (`GOZS-1893`). Se calcularon aparte con `harness-gate-runner.mjs --summary --since … --until …` sobre `gate-runs.jsonl`, con el mismo corte.
- **Desde las excepciones:** las metas `orch.*` se midieron con el mismo `--deep` desde el merge de #1276 (2026-12-30T17:58:13Z; 93 sesiones). `gate_green_p50` se midió desde el merge de #1278 (2026-12-30T18:34:44Z) y desde el de #1282 (2026-12-31T04:32:38Z).
- **Replay:** `harness-bench.mjs corpus --from-events --since 2026-12-29T14:31:58Z --until 2027-01-01T17:56:06Z` y `harness-bench.mjs replay <corpus>` contra la decisión real.

### Replay del corpus de la ventana

| | valor |
|---|---|
| Llamadas (sesiones) | 5.995 (136) |
| Acuerdo | 99,90 % (crudo 96,63 %) |
| **Bloqueos perdidos** | **0** |
| Bloqueos nuevos | 6, todos `multica.post-required` |
| Cambios de regla, reescrituras nuevas o perdidas | 0 |
| Excluidos | 166 por regla con estado (`harness.authorized-only` 81, `shell.oversize-cat` 63, `pr.merge-check` 12, `read.oversize` 8, `db.append-only` 1, `guard.circuit-breaker` 1) y 30 comandos cortados |

Los 6 bloqueos nuevos son los mismos que analizó `GOZS-1891`: todos del 2026-12-29 entre las 15:46Z y las 21:39Z, antes de que existiera la regla (#1276). Cada uno coincide con un rechazo real del CLI en el mismo minuto, así que son correctos y cuentan como fricción, no como pérdida.

### Metas que deciden

| Meta | Tipo | Base | Final (ventana completa) | Final según la regla de excepciones | Meta | ¿Cumplida? |
|---|---|---|---|---|---|---|
| `gate_green_p50` | hipótesis | 403,6 s (28 verdes) | 387,8 s (61 verdes) | 338,5 s desde #1278 (44 verdes); 338,2 s desde #1282 (41 verdes) | ≤ 179,5 s | **no** |
| `full_verif_ge3_pct` | hipótesis | 47,1 % (8 de 17) | 23,3 % (10 de 43) | sin excepción que la toque | ≤ 25 % | **sí** |
| `plain_mention_per_session` | hipótesis | 14 (50 sesiones) | 31 en 26 de 137 sesiones (meta escalada ≤ 8,2) | 15 en 93 sesiones desde #1276 (meta escalada ≤ 5,6) | ≤ 3 por cada 50 sesiones | **no** |
| `content_file_outside` | hipótesis | 15 | 14 en 14 sesiones | 2 desde #1276 | ≤ 3 | **sí** (desde la excepción) |
| `spend_ge10m_fullstack` | hipótesis | 84,7 % (12 de 27) | 53,2 % (14 de 56) | sin excepción que la toque | ≤ 60 % | **sí** |
| `gate_infra_red_pct` | secundaria | 32,3 % (10 de 31) | 48,8 % (40 de 82: 34 por plazo y 6 sin turno) | 15,2 % desde #1282 (5 de 33), solo informativo: la regla rige para la hipótesis | ≤ 15 % | **no** |
| `c4_claude_code` | secundaria | 0,48 | 0,82 (112 comparables en 137 sesiones) | — | ≤ 0,5 | **no** |
| `spend_ge20m_fullstack` | secundaria | 49,7 % (5 de 27) | 16,4 % (3 de 56) | — | ≤ 30 % | **sí** |
| `lost_blocks` | debe cumplirse | — | 0 | — | = 0 | **sí** |

### Veredicto: **parcial**

- Con `exitCriteria`: `lost_blocks` = 0 y se cumplen 3 de las 5 metas de la hipótesis (`full_verif_ge3_pct`, `content_file_outside` y `spend_ge10m_fullstack`). Eso es «parcial». Las secundarias sin cumplir son 2 de 3 (`gate_infra_red_pct` y `c4_claude_code`), pero ya no cambian el resultado.
- **Sensibilidad:** `content_file_outside` solo se cumple medida desde la excepción #1276, como manda la regla. Sobre la ventana completa serían 2 de 5 metas, y el resultado sería «no funcionó». Además, los 2 casos posteriores a #1276 son artefactos de medición y no rechazos reales de `--content-file` (`GOZS-1891`).
- **Qué queda y qué pasa a L-006**, según `outcomes.parcial`:
  - Quedan las etapas cuyas metas se cumplieron: contexto con `--compact-window` (cache read de 10 M 84,7 → 53,2 %, de 20 M 49,7 → 16,4 %, 0 sesiones de `fullstack-eng` con pico > 200 k), la conducta de verificación y `multica-post` con `multica.post-required` para el archivo del cuerpo.
  - Pasan como candidatas a L-006: el gate (p50 todavía 338 s contra 179,5 s; infraestructura 48,8 %), las menciones en texto plano (la regla no ve el `cd ..` ni el cuerpo armado en el mismo comando, y los scripts imprimen `@Fresias`) y C4 (0,82).

### Observadas (no deciden)

| Métrica | Base | Final |
|---|---|---|
| Wakeups por condición (`--until-*`) | 18 de 31 | 50 de 148 (16 `--at`, 40 por evento, 3 `--every`, 0 `--cron`, 39 sin modo reconocido) |
| Sesiones de `fullstack-eng` con contexto pico > 200 k | 12 de 27 | 0 de 56 |
| `harness-ship` p90 | 515,5 s | 570,2 s |
| Llamadas por sesión p50 (claude-code) | 30,5 | 26 |
| Avisos de sesión inflada | 21 | 32 |
| Eventos de compactación | 0 | 86 |
| Bloqueos `shell.rm-rf` | 2 | 5 |

### Insumos de L-006

Estos diagnósticos se hicieron con la ventana abierta y son insumos de L-006. Sus recomendaciones no se implementan en este cierre: van en un issue aparte de L-006.

- `GOZS-1891`: por qué `orch.plain-mention` y `orch.content-file-outside` no bajaron. La regla no sigue los `cd` previos ni revisa cuerpos generados en el mismo comando, y `harness-merge-check` y `harness-pr-status` imprimen `@${owner}`.
- `GOZS-1893`: desglose del gate (el muro es el proyecto `unit` de vitest; falsos positivos de `rpc_timeout`; falta `path` en `gate_green_p50` y `gate_infra_red_pct`), `clean.refused`, sesiones anómalas del PM en chat con `--every` y reglas en `observe`.
