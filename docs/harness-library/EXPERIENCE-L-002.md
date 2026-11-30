# L-002 — Menos llamadas y menos fricción en el arnés (GOZS-765)

- **Estado:** `completed` (medido y cerrado en `GOZS-978`, issue 15; ventana `2026-11-24T18:18:00Z` → `2026-11-30T05:07:01Z`)
- **Épica:** `GOZS-765` — Fase 0 (`GOZS-766`, `GOZS-767`, `GOZS-768`, `GOZS-769`) + Fase 1 (`GOZS-772`, `GOZS-773`, `GOZS-774`, `GOZS-780`, `GOZS-781`, `GOZS-782`, `GOZS-783`, `GOZS-791`, `GOZS-795`)
- **Hipótesis:** Reducir las llamadas por sesión en **≥ 15 %** y las llamadas antes de la primera edición en **≥ 20 %**, sin bajar los bloqueos legítimos.
- **Condición de inicio (`start_condition`):** `7 días` corridos de telemetría real en `DESKTOP-S4P202B` desde el timestamp ISO exacto de `merged_at` del **PR `#657` (`GOZS-795`)** (cierre definitivo de la Fase 1; reemplaza el inicio previo de `GOZS-791` / `#653` y `#655`), tras ejecutar en `DESKTOP-S4P202B` desde `main` los dos instaladores idempotentes y verificar ambos con `--check` (código 0):
  - `node harness-kit/core/plugins/claude-code/install.mjs`
  - `node harness-kit/core/plugins/antigravity/install.mjs`
  - `node harness-kit/core/plugins/claude-code/install.mjs --check`
  - `node harness-kit/core/plugins/antigravity/install.mjs --check`
- **Congelamiento durante la ventana:** durante los 7 días corridos desde el `merged_at` del PR `#657` no se mergean cambios del arnés, salvo un hotfix explícitamente registrado en `LEDGER.json`.
- **Fuente:** `<git common dir>/harness/telemetry/events.jsonl` (`resolveTelemetryDir()`, sin `HARNESS_TELEMETRY_DIR`). Respaldar el archivo fuera del clon de Multica antes de abrir la ventana.

## Evidencia v2 previa en DESKTOP-S4P202B (desde `#641`, `2026-11-24T01:27:00Z`)

Medición sobre el `events.jsonl` real de `DESKTOP-S4P202B` con eventos posteriores a `#641` (`--since 2026-11-24T01:27:00Z`, excluyendo canarios):
- `2.410` eventos (`2.111` acciones, `42` sesiones, `1.238` comandos de shell).
- **Comandos de shell recortados a `300` caracteres (esquema v2):** **`434` de `1.238` (`35,1 %`)**, muy por encima de la meta `< 5 %` de la épica. Esto motivó subir `CMD_MAX` a `1.000`, compactar heredocs de datos (`‹heredoc: N líneas›`) y agregar `cmdLen` exacto en el esquema `v: 3` (`GOZS-795` B1/B2).
- **Qué parte de los `434` recortados son here-strings (B2, ronda 2):** el corte que reproduce exactamente `434 / 1.238` es `--until 2026-11-24T11:32:00Z`. Por runtime: `antigravity` `327`, `claude-code` `104` y `3` eventos de forma legacy (recortados a 120). En los `300` caracteres conservados, **`10` (`2,3 %`) abren un here-string de PowerShell (`@'`/`@"`), todos de Antigravity**, y `25` (`5,8 %`) un heredoc de bash, todos de Claude Code. Es una cota inferior, porque v2 colapsa el espaciado y descarta todo lo que sigue al carácter 300. El resto (`399`) son cadenas largas sin cuerpo multilínea, encabezadas por `Set-Location` (`122`), `cd` (`77`), `&` (`35`) y `node` (`35`). Antes de la ronda 2, `parseHeredocs` no detectaba los here-strings: la comilla de `@'` abría un literal. Desde la ronda 2 se compactan como `‹heredoc: N líneas›` cuando son datos (`| Set-Content`, `| Out-File`, asignación) y se conservan cuando van a un intérprete (`| pwsh -Command -`, `| iex`, `iex @'`). Un cuerpo de PR de 200 líneas (`5.935` caracteres) canalizado a `Set-Content` pasa a `cmdLen = 65` y ya no se recorta. Medido con `node harness-kit/core/scripts/harness-telemetry.mjs --deep --since 2026-11-24T01:27:00Z --until 2026-11-24T11:32:00Z` y una clasificación por patrón sobre el mismo `events.jsonl`.
- **Cobertura de duración medida por runtime antes de reinstalar:** `claude-code` `93,9 %` (`292 / 311`) vs. `antigravity` `0,0 %` (`0 / 1.762`), confirmando que en Multica Antigravity requiere ejecutar `antigravity/install.mjs` desde `main` tras el merge.

## Comandos de medición

Al cerrar la ventana (`<inicio>` = `merged_at` del PR `#657`, `<fin>` = `<inicio> + 7 días`):

```bash
# 0. Generar el JSON de línea base L-001 (sin --min-schema) con la misma versión del agregador
node harness-kit/core/scripts/harness-telemetry.mjs --deep \
  --since 2026-11-16T17:48:54Z --until 2026-11-23T17:48:54Z --idle-min 15 \
  --out ./l001-baseline

# 1. Resumen general de L-002 (solo sesiones con esquema v >= 3)
node harness-kit/core/scripts/harness-telemetry.mjs \
  --since <inicio> --until <fin> --idle-min 15 --min-schema 3 --json

# 2. Análisis profundo de L-002 + comparación automática contra L-001 y metas (sin filtro)
node harness-kit/core/scripts/harness-telemetry.mjs --deep \
  --since <inicio> --until <fin> --idle-min 15 --min-schema 3 \
  --compare ./l001-baseline/deep-dive.json \
  --targets docs/harness-library/L-002-targets.json

# 3. Comparación comparable de Claude Code contra L-001 (sin búsquedas nativas Grep/Glob)
node harness-kit/core/scripts/harness-telemetry.mjs --deep \
  --since <inicio> --until <fin> --idle-min 15 --min-schema 3 \
  --exclude-kind search \
  --compare ./l001-baseline/deep-dive.json \
  --targets docs/harness-library/L-002-targets.json
```

## Tabla de métricas de la épica (L-001 recalculado vs. meta L-002)

Recálculo ejecutado con el agregador parcheado (`GOZS-795`, v2.1.0) sobre el `events.jsonl` real de `DESKTOP-S4P202B` en la ventana exacta de L-001 (`2026-11-16T17:48:54Z` → `2026-11-23T17:48:54Z`, `--idle-min 15`, sin filtro de esquema): `24.376` eventos, `24.315` acciones, `61` post, `349` sesiones (`238` Antigravity, `111` Claude Code), cruce con `summarize` en **coincide** (incluido TTFE unificado).

| Métrica | L-001 (épica) | Línea base explícita L-001 (agregador `GOZS-795`) | Objetivo L-002 | Comando o sección de `--deep` que la mide |
|---|---|---|---|---|
| Tamaño de `AGENTS.md` (LF) | `7.985 / 8.000 chars` | `5.008 / 8.000 chars` (`84` líneas LF; antes de D1: `4.981`) | `< 6.500 chars` al cierre de Fase 0 *(cumplido)* | `harness-kit/tests/render.spec.ts` / `harness-render.mjs --check` |
| Llamadas por sesión (p50) | `51` (AGY `69`, CC `25`) | **Por runtime:** CC `25`, AGY `69` *(control)* · total combinado `51` *(solo informativo)* | `−15 %` por runtime (CC con `--exclude-kind search`) | `--deep` Sección 1 (`sessions.<rt>.calls.p50`) y `--compare` |
| Llamadas antes de la primera edición (p50) | `32` (AGY `39`, CC `16`) | **Por runtime:** CC `16`, AGY `39` *(control)* · total `32` (`n = 279`, 1ª escritura permitida) | `−20 %` por runtime (CC con `--exclude-kind search`) | `harness-telemetry --json` (`callsBeforeFirstEdit.p50`) y `--deep` Sección 1 |
| TTFE (p50) | `4,3 min` | **Por runtime (unificado con `summarize`):** CC `3,3 min` (`200.292 ms`), AGY `4,4 min` (`265.414 ms`, control) · total `4,3 min` (`256.557 ms`, `n = 279`) | `−20 %` por runtime (CC con `--exclude-kind search`) | `harness-telemetry --json` (`timeToFirstEdit.medianMs`) y `--deep` Sección 1 (`sessions.<rt>.ttfeMs.p50`) |
| Comandos de shell recortados en la telemetría | `64 %` (`8.787` de `13.739`) | L-001: `64,0 %` (`8.787 / 13.739` a 120 car.) · v2 desde `#641`: `35,1 %` (`434 / 1.238` a 300 car.) | `< 5 %` (exacto vía `cmdLen > cmd.length` en v3) | `--deep` Sección 0 (`coverage.truncatedShell / coverage.shell`) |
| Rutas de lectura recortadas | `96,4 %` (`7.100` de `7.362`) | `96,4 %` (`7.100` de `7.362`) | `< 1 %` | `--deep` Sección 3 (`reads.truncatedPaths / reads.total`) |
| Llamadas con duración medida | `0 %` | **Por runtime:** CC `1,7 %` (`61 / 3.544`), AGY `0,0 %` (`0 / 20.237`) · total `0,3 %` (`61 / 23.781`) | `≥ 95 %` por runtime | `--deep` Sección 0 (`coverage.durationCoverageByRuntime`) |
| Comandos con ruta absoluta del workdir | No medible en L-001 | `0` (no medible en v1; `<repo>` y `<workdir>` existen desde v2) | Meta absoluta `< 5 %` | `--deep` Sección 2 (`shell.workdirRefs / coverage.shell`) |
| Avisos `remediate.cwd-lost` | `35` | `35` inyecciones en Claude Code (`cwdLostApprox = 0` en v1) | `< 10` | `harness-telemetry --json` (`injectionsByRule["remediate.cwd-lost"]`), `--deep` Sección 10 y Sección 2 (`shell.cwdLostApprox`) |
| Llamadas a Multica por sesión | `5,3` (`1.866` en total) | `5,35` (`1.866` en `349` sesiones) | `−30 %` | `--deep` Sección 12 (`multicaGh.multicaPerSession`; incluye `multica-ctx`/`multica-post`) |
| `multica agent list` | `77` en `57` sesiones | `77` en `57` sesiones | `< 15` (incluye `multica-ctx --agents` y `--refresh`) | `--deep` Sección 12 (`multicaGh.multicaAgentList`) |
| Consultas sobre PRs por sesión (`gh pr view`/`api`/`list`/`checks`/`diff`) | `2,7` (`957` en total) | `2,74` (`957` en total) | `−40 %` | `--deep` Sección 12 (`multicaGh.prQueries`; incluye `harness-pr-status.mjs`) |
| `gh pr checks` + `gh run view` repetidos en `< 10 min` | `77` | `77` (sobre `222` consultas de checks) | `< 15` | `--deep` Sección 12 (`multicaGh.checksQueries.repeatedWithin10m`; incluye `harness-pr-status.mjs --wait-checks`) |
| `Start-Sleep` en esperas activas (`> 5 s` sin check local) | `102` (`13` sesiones) | **Ejecutadas: `108`** (AGY `102`, CC `6`) · **Intentos totales: `109`** en `19` ses. (AGY `102` en `14` ses., CC `7` en `5` ses.; `1` bloqueado) | **`0` ejecutadas** (intentos observados contra `109`) | `--deep` Sección 2 (`shell.activeWaits.executed` y `shell.activeWaits.total`, por runtime) |
| Bloqueos `read.oversize` | `172` (`166` AGY; `64` repetidos de inmediato) | `172` (`166` AGY, `6` CC; `64` repetidos de inmediato) | `−70 %` | `harness-telemetry --json` (`blocksByRule["read.oversize"]`) y `--deep` Secciones 9 y 9b |
| Pasos `rg` → lectura y lectura → `rg` | `1.326` | **`1.502` pasos shell** búsqueda ↔ lectura (`766 →`, `736 ←`; AGY `1.486` control, CC `16`) · nativa (`Grep`/`Glob` ↔ `Read`): `0` | `−30 %` en shell (nativa aparte; AGY control) | `--deep` Sección 7 (`sequences.searchReadTransitions.shell` y `.native`, por runtime) |
| Bloqueos `fs.protected` sobre la carpeta de borradores de Antigravity | `33` | `33` totales (`31` identificables en `cmd` tras truncado v1 a 120 car.; `33` AGY, `0` CC) | `0` | `harness-telemetry --json` (`blocksByRule["fs.protected"]`) y `--deep` Sección 9 (`comparableBlocks.excluded.fsProtectedFp`) |
| Bloqueos `pr.requires-seal` | `206` (`98` sesiones) | **`124` invocaciones reales según A1** (`90` AGY, `34` CC) · `82` menciones literales (`23` AGY, `59` CC) sobre `206` totales (`98` ses.) | `−70 %` contra `124` invocaciones reales | `--deep` Sección 9c (`prSeal.commandPosition`, con `detectGhPrCommands` de A1) |
| Corridas del gate por sesión que crea PR (p50) | `2` (`303` en `112` sesiones) | **`p50 = 2`** (`220` corridas en `101` sesiones con `gh pr create` permitido; `p90 = 4`, `máx = 9`) | `1` (`harness-ship` cuenta como gate solo si duró `≥ 60 s`) | `--deep` Sección 11 (`gate._prCreatingSessions`, `--gate-min-sec 60`) |
| Lecturas de Claude Code por Bash (`grep`/`sed -n`/`cat`) | `857` (contra `83` `Read`) | **Solo Claude Code: `854` principales** (`grep` `317`, `sed -n` `317`, `cat` `220`; con pipe: `327`, sin pipe: `527`) + `77` secundarias (`head` `11`, `tail` `7`, `rg` `59`; con pipe: `41`, sin pipe: `36`) = `931` total contra `83` `Read` | `−50 %` contra `854` (con y sin pipe) | `--deep` Sección 2 (`shell.bashReads`) y Sección 14 (`adoption.claudeCodeNativeVsBash`) |
| Bloqueos por sesión (comparables C4) | `1,53` | **`1,21` comparables** (`421 / 349`; AGY `1,35` = `321`, CC `0,90` = `100`) sobre `534` totales (`1,53`/ses.; excluye `82` literales `pr.requires-seal` y `31` FPs `fs.protected`) | `−25 %` contra `1,21` | `--deep` Sección 9 (`comparableBlocks.perSession` y `comparableBlocks.byRuntime`) |
| *(Secundaria)* Bloqueos `read.guard-installed` | `33` (`16` AGY, `17` CC) | `33` (`16` AGY, `17` CC) | Observada (sin intervención directa) | `harness-telemetry --json` (`blocksByRule["read.guard-installed"]`) y `--deep` Sección 9 |

## Bloqueos comparables («legítimos», C4)

En lugar de excluir `pr.requires-seal` y `fs.protected` enteros (que bajaba L-001 a `0,85`/sesión y escondía mejoras reales de los ítems `07+08` a `11`), la función `isComparableBlock()` en `telemetry-deep.mjs` se aplica de forma idéntica a ambas ventanas y descuenta del total únicamente:
1. Reglas que no existían en L-001 (`shell.polling`).
2. Bloqueos sobre `kind: "search"` (no registrados en L-001).
3. Clases de falso positivo eliminadas por definición:
   - `pr.requires-seal` sin invocación real según `detectGhPrCommands` (A1): `82` en L-001;
   - `fs.protected` sobre la carpeta de borradores de Antigravity o sobre lecturas de `~/.claude/projects/*/tool-results/`: `31` identificables en L-001.

En L-001 esto deja **`421` bloqueos comparables en `349` sesiones (`1,21` por sesión)** (`321` en Antigravity = `1,35`/ses.; `100` en Claude Code = `0,90`/ses.). `--exclude-rule` sigue disponible como herramienta ad hoc.

## Adopción de intervenciones (C7)

La Sección 14 de `--deep` (`adoption`) mide la adopción real para distinguir «no se adoptó» de «se adoptó y no alcanzó»:
- `%` de sesiones que empiezan con `harness-context` (L-001: `0 %`).
- `%` de sesiones que crean PR con `harness-ship` contra `gh pr create` (L-001: `0 %`, `101` con `gh pr create`).
- Parte de las llamadas a Multica vía `multica-ctx`/`multica-post` (L-001: `0 %` de `1.866`).
- Parte de las consultas de PR vía `harness-pr-status` (L-001: `0 %` de `957`).
- En Claude Code: `Read`/`Grep`/`Glob` contra lecturas por Bash (L-001: `8,9 %` = `83` nativas vs. `854` Bash principales).

## Filtros de comparación por runtime

- **Claude Code:** se compara contra L-001 con **`--exclude-kind search`** (porque en L-001 no se registraban `Grep`/`Glob`) y **`--min-schema 3`**, y también se informa sin `--exclude-kind search` para ver el volumen total real.
- **Antigravity:** actúa como **control** (sus herramientas de búsqueda nativas —`grep_search`, `find_by_name`, `list_dir`— no se registran en ninguna de las dos ventanas).
- **Total combinado:** es solo informativo en llamadas por sesión, llamadas antes de la 1ª edición y TTFE, porque la mezcla de runtimes entre ventanas puede cambiar.

## Caveats y limitaciones documentadas

1. **Prefijo `cd <cwd> &&` en Claude Code:** Claude Code quita el prefijo `cd <cwd> &&` antes de entregar el comando al hook, por lo que en ese runtime la métrica de «ruta absoluta del workdir» solo observa otras formas de referencia absoluta.
2. **Búsquedas nativas de Antigravity:** `grep_search`, `find_by_name` y `list_dir` no pasan por hooks ni en L-001 ni en L-002; por eso Antigravity funciona como control para las métricas por runtime.
3. **Sesiones en ramas viejas (`--min-schema 3`):** las sesiones abiertas en ramas previas al merge del PR `#657` emiten esquema v1/v2 y quedan excluidas automáticamente con `--min-schema 3` (`--deep` informa cuántas sesiones excluye).
4. **Sesiones cloud efímeras:** la telemetría de sesiones cloud no persiste porque su clon temporal se descarta al finalizar la ejecución; la ventana de 7 días mide sesiones locales en `DESKTOP-S4P202B`.
5. **Definición unificada de primera edición:** `summarize` y `--deep` usan ambos la **primera escritura permitida** (`kind: "write"`, `decision !== "block"`) tanto para TTFE como para `callsBeforeFirstEdit`. La métrica de «primera edición en el repo» queda como candidata para L-003.
6. **Reinicio de la ventana con `GOZS-795` (PR `#657`):** `GOZS-791` tuvo dos PRs mergeados (`#653` y `#655`) y una auditoría posterior sobre `main` (`8b94b2f`) encontró regresiones y sesgos de medición; se decidió no aplicar hotfixes durante la ventana y reabrir los 7 días corridos desde el `merged_at` del PR `#657`.
7. **Falsos positivos conocidos del guard (no bloqueantes, QA ronda 1):** (a) un Python o Node por stdin que escribe en `/tmp` un **texto** que contiene `.claude/settings.json` se bloquea con `fs.protected`. Es la misma heurística que `-c` tenía en `main`. (b) Una mención **sin comillas** dentro de un wrapper (`bash -c "echo gh pr create"`, `cmd /c echo … gh pr create`) dispara `pr.requires-seal`. (c) Un mensaje de commit por stdin que menciona `git push --force` se bloquea con `git.force-push`. Estos bloqueos pueden sumar a la métrica de bloqueos de la ventana. La lectura de `tool-results` por `argv` (`python3 - ~/.claude/projects/<p>/tool-results/x <<EOF … sys.argv[1]`) **sí** se corrigió en la ronda 2.
8. **Huecos conocidos que quedan para L-003:** GraphQL `createPullRequest`/`mergePullRequest` vía `gh api graphql`, `gh api https://api.github.com/…/pulls`, `& (Get-Command gh) pr create`, alias de import (`import subprocess as sp`, `__import__`, `import("child_process")`), `os.exec*`, los borrados `shutil.rmtree` / `fs.rmSync` y un here-string guardado en una variable que después se canaliza a un intérprete (`$s = @'…'@; $s | node -`).

## Resultados de la ventana (`window.after`)

Medido en `GOZS-978` sobre el `events.jsonl` real de `DESKTOP-S4P202B` (`resolveTelemetryDir()`, sin `HARNESS_TELEMETRY_DIR`), con los 4 comandos de [Comandos de medición](#comandos-de-medición). El respaldo quedó fuera del clon, en `C:\Users\user\harness-telemetry-backups\L-002\events-2026-11-30T050701Z.jsonl` (`20.810.097` bytes, sha256 `0a2efcb9e9ade1398ab559593bbbe3eb4db095db5571dd17c2341f201b7bee4b`). El cruce `--deep` ↔ `summarize` **coincide** en las tres corridas `--deep`.

### Ventana

- **`<inicio>`:** `2026-11-24T18:18:00Z` (`merged_at` del PR `#657`).
- **`<fin>`:** `2026-11-30T05:07:01Z` (hora UTC de la medición, anterior a `2026-12-01T18:18:00Z`).
- **Duración real:** `5 d 10 h 49 min 01 s` (`130,82 h` = `5,45` días). Se cerró unos `1,5` días antes de los 7 días planeados porque el issue se encadenó tras `GOZS-971`, por decisión de Gabriel. En `LEDGER.json`, `window.durationDays = 7` corresponde a la ventana `before` (invariante de `GOZS-767`). La duración real de `after` está en `window.after.durationDays`.
- **Línea base L-001:** se re-ejecutó con el mismo agregador (`2026-11-16T17:48:54Z` → `2026-11-23T17:48:54Z`, sin `--min-schema`): `24.376` eventos, `24.315` acciones, `349` sesiones. El cruce coincide.

### Volumen (`--min-schema 3`)

| Runtime | Sesiones L-001 | Eventos L-001 | Sesiones L-002 | Eventos L-002 |
|---|---|---|---|---|
| `antigravity` | `238` | `20.612` | `110` | `13.521` |
| `claude-code` | `111` | `3.764` | `120` | `7.455` |
| **Total** | `349` | `24.376` | `230` | `20.976` (`10.439` acciones + `10.537` post) |

- **Sesiones excluidas por `--min-schema 3`:** `1` sesión (`20` eventos).
- **Acciones por tipo:** shell `6.744`, read `2.296`, write `1.324` y search `75`. Las búsquedas son `Grep`/`Glob` de Claude Code y no existían en L-001. Con `--exclude-kind search` quedan `20.826` eventos y `10.364` acciones.
- **Tiempo activo (umbral 15 min):** `69,0 h` en L-002 (`248.221.079 ms`), contra `94,5 h` en L-001.
- **Duración medida:** `10.316` llamadas emparejadas (`99,8 %`). La tasa de fallo es `1,1 %` (`116 / 10.537`).

### L-001 vs. L-002 vs. objetivo

Corrida 3 (sin filtro). En las filas de Claude Code, el valor comparable sale de la corrida 4 (`--exclude-kind search`). Clasificación:
- **Cumplido:** alcanza la meta del agregador (`cumplida`).
- **Parcial:** mejora en la dirección de la meta, pero no la alcanza.
- **No cumplido:** empeora, o no se puede comparar y queda fuera de la meta.

| Métrica | Runtime | L-001 | L-002 | Δ | Objetivo L-002 | Estado |
|---|---|---|---|---|---|---|
| Llamadas por sesión (p50) | (todas, informativo) | `51` | `36` | `−29,4 %` | `−15 %` | cumplido |
| Llamadas por sesión (p50) | `antigravity` (control) | `69` | `53` | `−23,2 %` | `−15 %` | cumplido |
| Llamadas por sesión (p50) | `claude-code` (`--exclude-kind search`) | `25` | `23,5` | `−6,0 %` | `−15 %` | parcial |
| Llamadas por sesión (p50) | `claude-code` (sin filtro) | `25` | `24` | `−4,0 %` | `−15 %` | parcial |
| Llamadas antes de la 1ª edición (p50) | (todas) | `32` | `19` | `−40,6 %` | `−20 %` | cumplido |
| Llamadas antes de la 1ª edición (p50) | `antigravity` | `39` | `27` | `−30,8 %` | `−20 %` | cumplido |
| Llamadas antes de la 1ª edición (p50) | `claude-code` | `16` | `10` | `−37,5 %` | `−20 %` | cumplido |
| TTFE (p50) | (todas) | `256.557 ms` (`4,3 min`) | `189.198 ms` (`3,2 min`) | `−26,3 %` | `−20 %` | cumplido |
| TTFE (p50) | `antigravity` | `265.414 ms` (`4,4 min`) | `292.176 ms` (`4,9 min`) | `+10,1 %` | `−20 %` | no cumplido |
| TTFE (p50) | `claude-code` | `200.292 ms` (`3,3 min`) | `106.820 ms` (`1,8 min`) | `−46,7 %` | `−20 %` | cumplido |
| Comandos de shell recortados | (todas) | `64,0 %` | `3,4 %` (`226 / 6.744`) | `−94,8 %` | `< 5 %` | cumplido |
| Rutas de lectura recortadas | (todas) | `96,4 %` | `0,0 %` | `−100 %` | `< 1 %` | cumplido |
| Llamadas con duración medida | (todas) | `0,3 %` | `99,8 %` | — | `≥ 95 %` | cumplido |
| Llamadas con duración medida | `antigravity` | `0,0 %` | `99,9 %` (`6.683 / 6.692`) | — | `≥ 95 %` | cumplido |
| Llamadas con duración medida | `claude-code` | `1,7 %` | `99,7 %` (`3.633 / 3.643`) | — | `≥ 95 %` | cumplido |
| Comandos con ruta absoluta del workdir | (todas) | no medible (`0,0 %`) | `8,3 %` (`563 / 6.744`) | — | `< 5 %` | no cumplido |
| Avisos `remediate.cwd-lost` | `claude-code` | `35` | `70` (`cwdLostApprox = 26`) | `+100 %` | `< 10` | no cumplido |
| Llamadas a Multica por sesión | (todas) | `5,35` (`1.866`) | `7,18` (`1.651`) | `+34,2 %` | `−30 %` | no cumplido |
| `multica agent list` (incl. `multica-ctx --agents`) | (todas) | `77` en `57` ses. | `52` en `26` ses. | `−32,5 %` | `< 15` | parcial |
| Consultas sobre PRs por sesión | (todas) | `2,74` (`957`) | `1,29` (`296`) | `−52,9 %` | `−40 %` | cumplido |
| `gh pr checks` + `gh run view` repetidos `< 10 min` | (todas) | `77` | `0` (de `28` consultas de checks) | `−100 %` | `< 15` | cumplido |
| `Start-Sleep` en esperas activas ejecutadas | (todas) | `108` | `0` | `−100 %` | `0` | cumplido |
| *(Observada)* Intentos de espera activa | (todas) | `109` | `7` (todos bloqueados por `shell.polling`) | `−93,6 %` | observada | — |
| Bloqueos `read.oversize` | (todas) | `172` | `37` (`29` AGY, `8` CC; máx. `2` intentos seguidos) | `−78,5 %` | `−70 %` | cumplido |
| Pasos búsqueda ↔ lectura (shell) | (todas) | `1.502` | `456` (`463` con `--exclude-kind search`) | `−69,6 %` | `−30 %` | cumplido |
| *(Observada)* Pasos búsqueda ↔ lectura (shell) | `antigravity` (control) | `1.486` | `326` | `−78,1 %` | observada | — |
| *(Observada)* Pasos búsqueda ↔ lectura (nativa) | `claude-code` | `0` | `68` | — | observada | — |
| Bloqueos `fs.protected` sobre borradores de AGY | `antigravity` | `31` | `1` | `−96,8 %` | `0` | parcial |
| Bloqueos `pr.requires-seal` (invocaciones reales A1) | (todas) | `124` | `8` (`0` menciones literales) | `−93,5 %` | `−70 %` | cumplido |
| Corridas del gate por sesión que crea PR (p50) | (todas) | `2` | `1` (`171` corridas en `91` sesiones; cota superior) | `−50 %` | `1` | cumplido |
| Lecturas de Claude Code por Bash (`grep`/`sed -n`/`cat`) | `claude-code` | `854` | `884` (`grep` `328`, `sed -n` `349`, `cat` `207`) | `+3,5 %` | `−50 %` | no cumplido |
| Bloqueos comparables por sesión (C4) | (todas) | `1,21` | `0,41` | `−66,1 %` | `−25 %` | cumplido |
| *(Secundaria)* Bloqueos `read.guard-installed` | (todas) | `33` | `1` | `−97,0 %` | observada | — |
| Tamaño de `AGENTS.md` (LF) | — | `7.985` | `5.132` chars / `85` líneas (`main`, al cierre) | `−35,7 %` | `< 6.500` | cumplido |

**Balance:** `21` cumplidas, `4` parciales y `5` no cumplidas, más `4` observadas. La corrida 4 solo cambia dos filas: llamadas por sesión de CC (`23,5`) y pasos búsqueda ↔ lectura (`463`, con `0` nativos).

**Hipótesis:** se confirma en parte.
- Llamadas antes de la 1ª edición: bajan `≥ 20 %` en ambos runtimes. **Cumplido.**
- Llamadas por sesión: bajan `≥ 15 %` solo en Antigravity (`−23,2 %`). En Claude Code bajan `−6,0 %` en la vista comparable. **Parcial.**
- Bloqueos: los comparables (C4) bajan un `66 %`. Las clases que se quitaron son fricción ya resuelta: sello, `read.oversize` y esperas activas. Los bloqueos de seguridad siguen activos: `git.repo-rewire` `11`, `shell.env-leak` `8`, `harness.authorized-only` `14`, `shell.rm-rf` `5` y `git.force-push` `3`.

### Adopción real (C7, Sección 14)

| Intervención | L-001 | L-002 | Lectura |
|---|---|---|---|
| Sesiones que empiezan con `harness-context` | `0 %` | `6,1 %` (`14 / 230`); `18,3 %` lo usan en algún momento (`42`) | Adopción baja: AGENTS.md lo pide, pero casi no se ejecuta primero |
| PRs creados con `harness-ship` contra `gh pr create` | `0 %` (`101` con `gh pr create`) | `98,9 %` (`90 / 91`) | Adoptado |
| Llamadas a Multica vía `multica-ctx`/`multica-post` | `0 %` de `1.866` | `0,1 %` (`1 / 1.651`) | **No adoptado.** Explica por qué no bajan las llamadas a Multica |
| Consultas de PR vía `harness-pr-status` | `0 %` de `957` | `0,7 %` (`2 / 296`) | No adoptado. La baja de consultas viene de `harness-ship` y del freno a las esperas activas |
| Claude Code: `Read`/`Grep`/`Glob` contra lecturas por Bash | `8,9 %` (`83` vs. `854`) | `33,9 %` (`379` `Read` + `75` búsquedas = `454` vs. `884`) | Se adoptó en parte: las nativas suben ×5,5, pero las lecturas por Bash no bajan. Hubo `78` avisos `remediate.native-read` |

### Bloqueos comparables (C4)

`95` bloqueos comparables en `230` sesiones (`0,41`/ses.; AGY `46` = `0,42`/ses., CC `49` = `0,41`/ses.), sobre `104` totales (`0,45`/ses.). Se excluyen `8` de reglas nuevas (`shell.polling`) y `1` falso positivo de `fs.protected`. No hay menciones literales de `pr.requires-seal`. Por regla (sin filtro):
- `read.oversize` `37`
- `harness.authorized-only` `14`
- `git.repo-rewire` `11`
- `shell.env-leak` `8`
- `pr.requires-seal` `8`
- `shell.polling` `8`
- `shell.rm-rf` `5`
- `shell.oversize-cat` `4`
- `git.force-push` `3`
- `git.branch-force-delete` `2`
- `fs.protected` `2`
- `read.guard-installed` `1`
- `multica.daemon-protect` `1`

### Excepciones registradas en la ventana

1. **`#665` / `GOZS-809`** (`2026-11-25T01:44:53Z`): hotfix de `harness-kit/core/guard/heredoc.mjs` (+6/−1). Los here-strings de PowerShell dejaban una comilla abierta y ocultaban comandos posteriores al guard. No cambia el esquema v3 ni `compactedData`. Desde ese momento algunos comandos de Antigravity que antes pasaban sin evaluar pueden bloquearse; el efecto es menor, porque `read.oversize` y `pr.requires-seal` igual bajan.
2. **`#700` / `GOZS-869`**: solo consolidación de lecciones (`harness/experience_library.jsonl`) y PPC. Impacto nulo en la medición: no hubo cambios en `harness-kit/`, hooks ni `AGENTS.md`.

Además entran en la ventana las sesiones de limpieza de `GOZS-971` (`PR #750`, `#751` y `#752`, sobre `develop`). Son trabajo normal de los agentes y no cambian el arnés.

### Candidatos para L-003 (priorizados)

1. **Adopción de `multica-ctx`/`multica-post` (`0,1 %`).** Las llamadas a Multica por sesión suben de `5,35` a `7,18`: `multica issue create` pasó de `52` a `131` y `multica chat wakeup` de `54` a `91`. Hay que llevar los helpers al brief de Multica o a un aviso del guard (`remediate.*`) que sugiera la alternativa. Sin adopción, la intervención 06 no se puede evaluar.
2. **Lecturas por Bash en Claude Code (`884`, meta `−50 %`).** El aviso `remediate.native-read` (`78`) no alcanza. Se puede evaluar `--disallowedTools` con patrones `Bash(cat:*)`, `Bash(sed -n:*)` y `Bash(grep:*)` en el runtime de Multica (intervención 13), o un bloqueo suave con reintento. `619` de las `884` lecturas van con pipe, así que hay que separar las lecturas puras de los filtros.
3. **`remediate.cwd-lost` (`70`, meta `< 10`) y ruta absoluta del workdir (`8,3 %`).** Los disparadores principales son `git checkout` (`12`), `cat` (`11`) y `grep` (`10`). La aproximación `cwdLostApprox` da `26` contra `70` inyecciones, lo que sugiere falsos positivos o avisos repetidos. Hay que revisar el criterio y deduplicar por sesión.
4. **Bug de `harness-merge-check.mjs` (`ENOBUFS` en PRs > 1 MB).** `gh()` (`harness-merge-check.mjs:449-454`) llama a `execFileSync` sin `maxBuffer`, y `repos/{owner}/{repo}/pulls/<n>/files?per_page=100` (`:462`) devuelve el JSON completo. Pasó en vivo en `PR #750` (`1,43 MB`). Arreglo: subir `maxBuffer` y filtrar con `--jq '.[] | {filename, status}'`.
5. **Higiene post-limpieza: menciones residuales que siguen en `main`.**
   - `docs/ux-ui-review/objetivo/html/*.html` en `harness/guardrails.local.md:5` y `AGENTS.md:40`.
   - `npm run seed:mynter` en `harness/systemprompt.md:7`, `AGENTS.md:7`, `harness-kit/tests/render.spec.ts:225` y `tests/harness-guard.test.ts:64,73`.
   
   Hay que retirarlas por `harness/` + `harness-render.mjs` cuando la limpieza de `develop` llegue a `main`.
6. **`multica agent list` (`52`, meta `< 15`).** Todavía hay `26` sesiones que listan agentes. Conviene cachear la lista en `multica-ctx --agents` y documentar su uso en el brief.
7. **`harness-context` como primera llamada (`6,1 %`).** Hay que medir si un aviso en la primera llamada de la sesión sube la adopción. El TTFE de Antigravity empeoró `+10,1 %` y sus llamadas antes de la 1ª edición bajaron (`39 → 27`): la orientación es más corta en llamadas, pero no en tiempo.
8. **Del caveat 8 y de QA en `GOZS-809`:**
   - GraphQL `createPullRequest`/`mergePullRequest`.
   - `& (Get-Command gh) pr create`.
   - Alias de import.
   - `shutil.rmtree` / `fs.rmSync`.
   - Heredoc pendiente seguido de `@'` en la misma línea (`heredoc.mjs:728-735`).
   - `$(…)` dentro de `@"…"@`.
   - Partición de `guard-corpus.spec.ts` para eliminar el flake RPC.
9. **Métricas de la medición.** Definir «primera edición en el repo» (caveat 5). Medir la ventana completa de 7 días en L-003, para no repetir el cierre anticipado.
