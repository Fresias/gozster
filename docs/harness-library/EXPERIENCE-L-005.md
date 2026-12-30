# L-005 — Gate a la mitad, encadenamiento por wakeups y contexto acotado (GOZS-1731 / GOZS-1732)

- **Estado:** `blocked`, con la ventana abierta; pasa a `completed` al cierre, como L-004.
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
- **Congelamiento:** con la ventana abierta, `harness-merge-check` congela toda PR que toque `harness/`, `harness-kit/`, hooks o briefs hasta el cierre (excepciones de seguridad con la etiqueta `harness-exception` de @Fresias después del último push).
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

## Resultados

Pendiente: se completa al cerrar la ventana.
