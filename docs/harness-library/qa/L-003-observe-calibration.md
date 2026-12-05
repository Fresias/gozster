# Calibración QA `observe → enforce` — Ventana L-003 (GOZS-996, Parte A.1)

2026-12-05 · Issue `GOZS-996` (Épica `GOZS-985`, L-003 / #10, Parte A.1) · Base: `origin/main` @ `1f9b5dbd` · Ejecutor: `@qa-eng`

## 1. Fuente de telemetría y metodología

- **Archivo auditado:** `<git common dir>/harness/telemetry/events.jsonl` (`resolveTelemetryDir()` en `DESKTOP-S4P202B`).
- **Tamaño y huella al momento de exportar:** `31.225.810` bytes · SHA-256 `a519fa8024c0649eb088bad8506ba3f5e241eacc9f191c814307f5f231d36250`.
- **Ventana analizada:** `--since 2026-12-02T00:00:00.000Z` hasta el corte de activación de `GOZS-996` (`2026-12-05T12:03:37Z`; `0` hits `observe` posteriores al corte). Primer evento en ventana: `2026-12-02T00:09:54.174Z` · último evento: `2026-12-05T12:06:35.317Z` (~3,5 días corridos).
- **Volumen:** `14.407` eventos (`14.353` previos al corte de `12:03:37Z`; `133` sesiones).
- **Conciliación de conteos `observe`:**
  - Conteo por regla primaria (`e.decision === "observe"`): **`1.375`** eventos (coincide 100 % con la tabla reportada por `@PM-GOZster` al activar `GOZS-996`).
  - Conteo expandido con `observeHits(events)` (`harness-kit/core/lib/telemetry-deep.mjs:866`, que despliega los 13 eventos donde coincidieron dos reglas `observe` en `e.observed[]`): **`1.388`** hits (`+7` en `multica.prefer-ctx`, `+3` en `shell.redundant-cd`, `+2` en `gh.prefer-pr-status`, `+1` en `shell.native-read`).
  - El muestreo QA se ejecuta sobre el conjunto completo de `observeHits(events)` por regla para no perder hits co-observados.
- **Muestreo determinista por regla:** `observeSample(ruleHits, 100)` (`telemetry-deep.mjs:888`, espaciado uniforme sobre la ventana), etiquetando `min(100, n)` hits por regla (**`468`** hits auditados manualmente sobre `7` reglas activas + verificación de las `6` reglas de seguridad del caveat 8 con `n = 0`).
- **Criterios de promoción (`GOZS-996`):**
  - Promover a `enforce` solo reglas con **`FP < 2,0 %`** sobre muestra suficiente (`n >= 50`).
  - Reglas con **`n < 50`** se etiquetan completas (`100 %` de los hits) pero se marcan explícitamente como **muestra insuficiente**; no se promueven salvo **`0 FP`** con justificación técnica explícita.
  - Las `6` reglas anti-evasión de seguridad del caveat 8 (`L-003 / #8`) tienen `n = 0` hits sobre `14.407` eventos reales (`0` FP en uso productivo normal).

---

## 2. Tabla consolidada de calibración (13 reglas en `mode: "observe"`)

| Regla | Hits totales (`primarios`) | Muestra | TP | FP | % FP | Muestra | Recomendación A.2 | Motivo principal |
|---|---:|---:|---:|---:|---:|---|---|---|
| `remediate.workdir-abs` | 561 (561) | 100 | 100 | 0 | **0,0 %** | Suficiente (`n >= 50`) | **PROMOVER a `enforce`** | Post-hint no bloqueante (1×/sesión en CC); 100 % rutas absolutas `<repo>`/`<workdir>` evitables. |
| `shell.redundant-cd` | 18 (15) | 18 | 18 | 0 | **0,0 %** | **Muestra insuficiente (`n < 50`)** | **PROMOVER a `enforce` (excepción justificada 0 FP)** | Rewrite no bloqueante con invariante estricto (`basename(cwd) === dir` y `!exists(cwd/dir)`). Sin rewrite, `cd gozster` falló en todos los casos. |
| `shell.native-read` | 300 (299) | 100 | 85 *(75)* | 15 *(25)* | **15,0 %** *(25,0 %)* | Suficiente (`n >= 50`) | **NO PROMOVER (`observe`)** | `classifyNativeRead()` solo inspecciona `firstPipelineOf()` e ignora `;`/`&&` posteriores (`gh`, `git`, `node`), `.next/` y `sort \| uniq -c`. |
| `multica.prefer-ctx` | 292 (285) | 100 | 52 *(64)* | 48 *(36)* | **48,0 %** *(36,0 %)* | Suficiente (`n >= 50`) | **NO PROMOVER (`observe`)** | Bloquea `--since` (4 %, no soportado), loops batch `foreach` (17 %), `--thread` (22 %: 10 multi/raw + 12 simples) y `95/100` ocurren antes del checkout (`harness-kit/` ausente en `cwd`). |
| `gh.prefer-pr-status` | 167 (165) | 100 | 42 | 58 | **58,0 %** | Suficiente (`n >= 50`) | **NO PROMOVER (`observe`)** | `58 %` piden campos `--json` que `harness-pr-status.mjs` no expone (`files`, `body`, `title`, `reviews`, `mergeCommit`, `author`, `commits`, `comments`). |
| `multica.agent-list` | 44 (44) | 44 | 25 *(24)* | 19 *(16)* | **43,2 %** *(36,4 %)* | **Muestra insuficiente (`n < 50`)** | **NO PROMOVER (`observe`)** | `multica-ctx --agents` solo devuelve `{id, name, role, status}` cacheado 24 h; `16/44` piden `model`/`runtime_id`/`skills`/`max_concurrent_tasks`/`thinking_level` (+`3` `archived_at`). |
| `guard.circuit-breaker` | 6 (6) | 6 | 0 | 6 | **100,0 %** *(propósito)* | **Muestra insuficiente (`n < 50`)** | **NO PROMOVER (`observe`)** | `6/6` disparados por FP upstream de `read.oversize` bloqueando 3–4 `.png` en paralelo (`<1 s`); emite sugerencia inválida `Read *.png offset=1 limit=200`. `0` retry-loops reales observados. |
| `pr.graphql-mutation` *(caveat 8)* | 0 (0) | 0 | 0 | 0 | **0,0 %** *(0/14.407)* | Seguridad (0 hits) | **PROMOVER a `enforce`** *(tras fix `GOZS-1018`)* | Regla de seguridad anti-evasión: `0` FP en `14.407` eventos productivos. Aplicar primero hardening `-Fquery=@` / `--field=query=@` (`GOZS-1018`). |
| `pr.api-full-url` *(caveat 8)* | 0 (0) | 0 | 0 | 0 | **0,0 %** *(0/14.407)* | Seguridad (0 hits) | **PROMOVER a `enforce`** | Regla de seguridad anti-evasión: `0` FP en `14.407` eventos productivos. |
| `shell.pwsh-indirect-invoke` *(caveat 8)* | 0 (0) | 0 | 0 | 0 | **0,0 %** *(0/14.407)* | Seguridad (0 hits) | **PROMOVER a `enforce`** | Regla de seguridad anti-evasión: `0` FP en `14.407` eventos productivos. |
| `shell.interpreter-evasion` *(caveat 8)* | 0 (0) | 0 | 0 | 0 | **0,0 %** *(0/14.407)* | Seguridad (0 hits) | **PROMOVER a `enforce`** | Regla de seguridad anti-evasión: `0` FP en `14.407` eventos productivos. |
| `shell.runtime-rmtree` *(caveat 8)* | 0 (0) | 0 | 0 | 0 | **0,0 %** *(0/14.407)* | Seguridad (0 hits) | **PROMOVER a `enforce`** | Regla de seguridad anti-evasión: `0` FP en `14.407` eventos productivos. |
| `shell.pwsh-herestring-eval` *(caveat 8)* | 0 (0) | 0 | 0 | 0 | **0,0 %** *(0/14.407)* | Seguridad (0 hits) | **PROMOVER a `enforce`** | Regla de seguridad anti-evasión: `0` FP en `14.407` eventos productivos. |

*(En las filas con paréntesis se informa el rango conservador/estricto vs. amplio explicado en el detalle de cada regla; en todos los casos rechazados incluso la cota más conservadora supera ampliamente el umbral de `2,0 %`.)*

---

## 3. Auditoría detallada regla por regla

### 3.1 `remediate.workdir-abs` — **PROMOVER (`0,0 %` FP · `n = 561`)**

- **Implementación:** `harness-kit/core/guard/guard-core.mjs:3796-3812` (`phase: "post"`, `claude-code` únicamente). En `enforce` **no bloquea** (`allowed: true, inject: true`) y solo inyecta un aviso una vez por sesión (`claimSessionMarker("workdir-abs")`).
- **Distribución en ventana:** `561` hits en `33` sesiones (`claude-code: 561`, `antigravity: 0`; `3` previos a `2026-12-02T03:13Z`). En `observe` no escribe marcador de sesión, por eso se registraron `561` hits repetidos (~17/sesión); en `enforce` caerá a máximo `1` inyección por sesión.
- **Desglose de muestra (`100/100`):**
  - `73` hits: `cd "<repo>"; ...` / `cd "<repo>" && ...` (redundante porque `cwd` persiste en Claude Code) → **TP**.
  - `1` hit (`[054]`): `cd gozster 2>/dev/null || cd "<repo>"; ...` → **TP**.
  - `22` hits (`[001]`, `[002]`, `[003]`, `[006]`, `[013]`, `[017]`, `[020]`, `[021]`, `[028]`, `[045]`, `[052]`, `[053]`, `[063]`–`[067]`, `[070]`, `[073]`, `[078]`, `[082]`, `[088]`): `cd "<workdir>"` en Bash donde ya estaba en `<workdir>` o bastaba `cd ..` → **TP**.
  - `4` hits (`[068]`, `[069]`, `[081]`, `[087]`): herramienta `PowerShell` con `Get-Content "<workdir>\*.log"` donde funcionan rutas relativas (`.\*.log` / `..\*.log`) → **TP**.
- **Resultado:** **`100` TP / `0` FP (`0,0 %`)**.
- **Observación menor (no bloqueante):** cuando dispara en Turno 1 sobre `cd "<workdir>"` antes del checkout, el texto dice *"ya estás en el repo"*; es una precisión cosmética opcional sin riesgo operativo.

### 3.2 `shell.redundant-cd` — **PROMOVER con excepción justificada (`0,0 %` FP · `n = 18` — muestra insuficiente)**

- **Implementación:** `harness-kit/core/guard/guard-core.mjs:2794-2820` (`phase: "pre"`, `claude-code` y `antigravity`). En `enforce` **nunca bloquea** (`allowed: true, rewrite`): únicamente quita el prefijo `cd <dir> &&` / `cd <dir>;` cuando `basename(cwd) === <dir>` **y** `!existsSync(path.join(cwd, <dir>))`.
- **Distribución en ventana:** `18` hits (`15` primarios + `3` co-observados con `gh.prefer-pr-status` en `[002]`, `[012]`, `[016]`) en `14` sesiones (`claude-code: 18`, `antigravity: 0`). **`n = 18 < 50` → muestra insuficiente.**
- **Auditoría completa (`18/18`):**
  - Los `18` comandos comienzan con `cd gozster && ...` (`10` casos: `[1]`, `[5]`, `[6]`, `[7]`, `[9]`, `[10]`, `[12]`, `[13]`, `[14]`, `[17]`) o `cd gozster; ...` (`8` casos: `[2]`, `[3]`, `[4]`, `[8]`, `[11]`, `[15]`, `[16]`, `[18]`) cuando el shell ya estaba dentro de `gozster/` (sin subdirectorio `gozster/gozster`).
  - Al correr en `observe` (sin rewrite), `3` comandos fallaron por completo (`ok: false` en evento `post`) y en los otros `7` casos con `cd gozster && cmd1; cmd2`, `cmd1` fue silenciosamente omitido por el fallo de `cd gozster` (incluidos `git fetch`, `npm ci`, `gh pr checks`, `git status`).
  - En los `18/18` casos, retirar el prefijo `cd gozster &&` / `cd gozster;` produce exactamente el comando válido pretendido.
- **Resultado:** **`18` TP / `0` FP (`0,0 %`)**.
- **Justificación de promoción pese a `n < 50`:** (1) `0/18` FP verificados sobre el `100 %` de la población; (2) acción no bloqueante (rewrite quirúrgico del prefijo); (3) la precondición mecánica (`basename(cwd) === dir && !existsSync(cwd/dir)`) garantiza que, sin rewrite, `cd <dir>` falla inevitablemente con `ENOENT`.

### 3.3 `shell.native-read` — **NO PROMOVER (`15,0 %`–`25,0 %` FP · `n = 300`)**

- **Implementación:** `harness-kit/core/guard/guard-core.mjs:2832-2848` y `classifyNativeRead()` (`guard-core.mjs:3726-3764`). En `enforce` **bloquea (`allowed: false`)** en `PreToolUse` la primera lectura pura por Bash de la sesión en Claude Code.
- **Distribución en ventana:** `300` hits (`299` primarios + `1` co-observado en `[018]` con `gh.prefer-pr-status`) en `38` sesiones (`claude-code: 300`, `antigravity: 0`).
- **Causa raíz de los FP detectada en código:** `classifyNativeRead()` usa `firstPipelineOf(command)` (`guard-core.mjs:3727`), evaluando **únicamente** la primera cláusula antes de `;` / `&&` / `||` e ignorando por completo todos los comandos posteriores de una invocación compuesta.
- **Desglose de muestra (`100` hits):**
  - **15 FP estrictos (`15,0 %` — imposibles de reemplazar por `Read`/`Grep`):**
    - Comandos compuestos con **`git`** después de `;` (`8`): `[019]` (`git grep`), `[038]` (`git ls-tree origin/develop | wc -l`), `[042]` (`git show --stat`), `[045]` (`git log -S`), `[068]` (`git log origin/main`), `[069]` (`git branch -r; git rev-parse`), `[098]` (`git ls-files`), `[100]` (`git log -3`).
    - Comandos compuestos con **`node`** después de `;` (`3`): `[065]` (`node -e` parseando `rules.json`), `[087]` (`node harness-telemetry.mjs --deep` + `node -e`), `[088]` (`node -e` sobre `events.jsonl` en `<git-common-dir>`).
    - Comando compuesto con **`gh`** después de `;` (`1`): `[018]` (`cat ...; gh pr view 802`).
    - Lectura fuera del repo en cláusula posterior (`1`): `[020]` (`cat ../gate-status.txt`).
    - Pipeline de agregación por frecuencia (`1`): `[061]` (`grep -rhoE ... | sort | uniq -c | sort -rn`).
    - Búsqueda sobre build artifact gitignored + conteo (`1`): `[064]` (`grep ... .next/static/css | wc -l`, omitido por `Grep`/ripgrep por `.gitignore`).
  - **10 FP adicionales en criterio amplio (`+10,0 %` → `25,0 %`):** comandos compuestos con `ls`/`wc -l`/`find` después de `;` (`[004]`, `[016]` `ls -d node_modules`, `[033]`, `[034]`, `[051]`, `[054]`, `[073]`, `[077]`, `[078]`, `[097]`).
  - **7 casos límite de tubería secundaria (`[013]`, `[017]`, `[026]`, `[028]`, `[039]`, `[048]`, `[080]`):** incluyen `| grep -v` o `| rg -i` en cláusulas posteriores.
  - **68 TP puros:** lecturas/búsquedas puras con `sed -n`, `cat`, `head`, `rg`, `grep` sobre archivos del repo.
- **Acción recomendada antes de recalibrar:** extender `classifyNativeRead()` para exigir que **todas** las cláusulas separadas por `;`/`&&`/`||` sean lecturas puras dentro del repo, excluir agregaciones `uniq -c` y excluir rutas gitignored (`.next/`, `node_modules/`).

### 3.4 `multica.prefer-ctx` — **NO PROMOVER (`36,0 %`–`48,0 %` FP semánticos; `95,0 %` bloqueo pre-checkout · `n = 292`)**

- **Implementación:** `harness-kit/core/guard/guard-core.mjs:2778-2789` (`antigravity` únicamente). En `enforce` **bloquea (`allowed: false`)** todo `multica issue get`, `multica issue children` y `multica issue comment list` pidiendo `node harness-kit/adapters/multica/scripts/multica-ctx.mjs <ISSUE>`.
- **Distribución en ventana:** `292` hits (`285` primarios + `7` co-observados con `multica.agent-list`) en `41` sesiones (`antigravity: 292`, `claude-code: 0`).
- **Desglose de muestra (`100` hits):**
  - **4 FP indiscutibles (`4,0 %`) — lecturas delta `--since`:** `[015]`, `[028]`, `[070]`, `[075]`. `multica-ctx.mjs` **no soporta `--since`**, y el prompt del runtime de Multica exige exactamente `multica issue comment list <id> --since <anchor> --compact --output json`.
  - **17 FP indiscutibles (`17,0 %`) — loops batch multi-issue (`foreach` / `issue runs`):** `[008]`, `[016]`, `[038]`, `[039]`, `[041]`, `[043]`, `[046]`, `[048]`, `[049]`, `[054]`–`[057]`, `[076]`, `[093]`, `[095]`, `[099]`. Consultan estado y `issue runs` de 2–7 issues en una sola llamada; `multica-ctx.mjs` solo acepta 1 issue y dispara 3 llamadas CLI por issue.
  - **10 FP indiscutibles (`10,0 %`) — `--thread` multi-hilo, `--tail > 10` o extracción raw JSON:** `[014]`, `[042]`, `[044]`, `[051]`, `[060]`, `[068]`, `[069]` (`--tail 14` > límite `10` de `multica-ctx`), `[078]`, `[094]`, `[098]` (exportación íntegra de reporte JSON a archivo `.md`).
  - **5 FP indiscutibles (`5,0 %`) — compuestos con subcomandos fuera de `multica-ctx`:** `[007]` (`agent list`), `[013]` (`issue pull-requests`), `[040]` (`issue list` + `git show` + `issue children`), `[074]` (`issue wakeup list`), `[100]` (`issue list --status in_review`).
  - **12 FP de eficiencia (`12,0 %`) — expansión puntual de un solo `--thread` tras haber leído el issue:** `[003]`, `[021]`, `[026]`, `[030]`, `[036]`, `[053]`, `[058]`, `[061]`, `[077]`, `[084]`, `[090]`, `[092]`. Usar `multica-ctx <ISSUE> --thread <id>` vuelve a llamar `issue get` + `roots-only` + `children` (3× llamadas) y trunca a `120` líneas.
  - **52 TP semánticos:** lecturas individuales `issue get`, `issue comment list --roots-only` o `issue children` (incluido `[031]`).
  - **Bloqueo operativo crítico (transversal):** **`95/100` (`95,0 %`)** ocurren antes de cualquier `multica repo checkout` en la sesión (o con `cwd = workdir/`, fuera de `gozster/`), donde `node harness-kit/adapters/multica/scripts/multica-ctx.mjs` **no existe en disco**. En `enforce`, bloquearía el Paso 1–2 obligatorio del flujo Multica.
- **Acción recomendada antes de recalibrar:** (1) eximir `--since`, `--thread` y loops compuestos (o pasar a post-hint no bloqueante); (2) solo activar cuando exista `multica-ctx.mjs` en `cwd` o resolver la ruta instalada del kit.

### 3.5 `gh.prefer-pr-status` — **NO PROMOVER (`58,0 %` FP · `n = 167`)**

- **Implementación:** `harness-kit/core/guard/guard-core.mjs:2853-2866` (`all runtimes`). En `enforce` **bloquea (`allowed: false`)** todo `gh pr view` y `gh pr checks` en posición de comando redirigiendo a `node harness-kit/core/scripts/harness-pr-status.mjs <n>`.
- **Capacidades reales de `harness-pr-status.mjs:16-17,470-528`:** solo expone estado resumido (`number`, `url`, `state`, `isDraft`, `headRefName`, `headRefOid`, `baseRefName`, `mergeStateStatus`, `reviewDecision`, `labels`, resumen `checks`, `changedFiles` como entero, `mergedAt`, `seal`, `mergeCheck`). **No expone** `body`, `files[]`, `title`, `reviews[]`, `mergeCommit`, `author`, `additions`, `deletions`, `mergedBy`, `commits`, `comments`, ni `isCrossRepository`.
- **Distribución en ventana:** `167` hits (`165` primarios + `2` co-observados con `multica.prefer-ctx` en `[072]` y `[080]`) en `58` sesiones (`antigravity: 89`, `claude-code: 78`).
- **Desglose de muestra (`100` hits):**
  - **58 FP (`58,0 %`) — consulta de campos `--json` ausentes en `harness-pr-status.mjs`:**
    - Índices: `[001]`–`[005]`, `[008]`, `[009]`, `[012]`–`[018]`, `[020]`–`[025]`, `[028]`–`[030]`, `[032]`, `[034]`, `[036]`, `[039]`, `[041]`–`[044]`, `[048]`, `[053]`, `[056]`, `[058]`–`[060]`, `[064]`–`[068]`, `[070]`, `[071]`, `[073]`–`[079]`, `[082]`, `[084]`, `[089]`, `[091]`–`[093]`, `[095]`.
    - Frecuencia de campos no soportados en esos 58 FP: `files` (`19`), `body` (`18`), `title` (`17`), `reviews` (`11`), `mergeCommit` (`9`), `author` (`6`), `additions` (`6`), `deletions` (`6`), `mergedBy` (`4`), `commits` (`3`), `comments` (`3`), `isCrossRepository` (`1`).
  - **42 TP (`42,0 %`) — consultas de estado/checks cubribles por `harness-pr-status.mjs`:** `gh pr checks` (`[010]` con `--watch`, `[019]`, `[040]`, `[055]`, `[069]`, `[072]`, `[081]`, `[088]`, `[090]`, `[094]`, `[097]`) y `gh pr view --json` restringido a campos de estado/checks (`31` casos; nota: `[087]`, `[088]`, `[096]`, `[099]`, `[100]` son loops sobre múltiples PRs o invocaciones con `-R Fresias/gozster` desde fuera de `gozster/`).
- **Acción recomendada antes de recalibrar:** permitir `gh pr view --json ...` cuando solicite campos fuera del conjunto soportado por `harness-pr-status.mjs` (o restringir el pre-deny a `gh pr checks` y `gh pr view` sin `--json` / solo campos de estado).

### 3.6 `multica.agent-list` — **NO PROMOVER (`36,4 %`–`43,2 %` FP · `n = 44` — muestra insuficiente)**

- **Implementación:** `harness-kit/core/guard/guard-core.mjs:2771-2777` (`all runtimes`). En `enforce` **bloquea (`allowed: false`)** todo `multica agent list` redirigiendo a `node harness-kit/adapters/multica/scripts/multica-ctx.mjs --agents`.
- **Capacidades reales de `multica-ctx.mjs --agents` (`multica-ctx.mjs:241-249`):** `normalizeAgents()` devuelve **solo** `{ id, name, role, status }` con caché de 24 h. No devuelve `model`, `runtime_id`, `runtime_mode`, `runtime_bound`, `skills`, `disabled_runtime_skills`, `max_concurrent_tasks`, `thinking_level`, `custom_env_key_count` ni `archived_at`.
- **Distribución en ventana:** `44` hits en `19` sesiones (`antigravity: 39`, `claude-code: 5`). **`n = 44 < 50` → muestra insuficiente.**
- **Auditoría completa (`44/44`):**
  - **16 FP estrictos (`36,4 %`) — auditoría de campos no expuestos por `multica-ctx --agents`:** `[19]` (`skills`, `disabled_runtime_skills`, `runtime_mode`, `model`), `[20]` y `[21]` (`max_concurrent_tasks`, `model`), `[22]` (`runtime_bound`, `runtime_id`), `[23]` y `[24]` (`model`, `runtime_id`), `[27]` (`runtime_id`, `model`, `thinking_level`), `[28]` (`runtime_id`, `model`, `thinking_level`, `custom_env_key_count`), `[31]` (`model`, `runtime_id`, `max_concurrent_tasks`), `[33]`, `[34]`, `[36]`, `[37]`, `[39]` (`runtime_id`, `model`), `[41]` (`runtime_type`, `model`), `[43]` (`model`).
  - **3 FP adicionales (`+6,8 %` → `43,2 %`) — filtro por `archived_at` (campo ausente en `multica-ctx`):** `[2]`, `[11]`, `[15]`.
  - **1 hit truncado en telemetría (`[35]`, 1000 chars):** script compuesto multi-comando de PM en `29d7c20a`; contabilizado conservadoramente como TP (`25/44`) para no inflar FP.
  - **24 TP claros:** llamadas crudas `multica agent list --output json/table` o proyecciones de `id`, `name`, `status` (`[1]`, `[3]`–`[10]`, `[12]`–`[14]`, `[16]`–`[18]`, `[25]`, `[26]`, `[29]`, `[30]`, `[32]`, `[38]`, `[40]`, `[42]`, `[44]`).
- **Acción recomendada antes de recalibrar:** enriquecer `normalizeAgents()` en `multica-ctx.mjs` con `model`, `runtime_id`, `max_concurrent_tasks`, `thinking_level`, `archived_at` (o permitir consulta live para diagnóstico de runtimes/skills).

### 3.7 `guard.circuit-breaker` — **NO PROMOVER (`100 %` contaminada por FP upstream · `n = 6` — muestra insuficiente)**

- **Implementación:** `harness-kit/core/guard/guard-core.mjs:3872-3954` (`threshold: 3`, `windowMs: 600000`). En `enforce` no agrega bloqueos nuevos, pero anexa al mensaje de bloqueo una sugerencia concreta (`suggestCircuitBreakerCommand()`).
- **Distribución en ventana:** `6` hits en `5` sesiones (`antigravity: 6`, `claude-code: 0`). **`n = 6 < 50` → muestra insuficiente.**
- **Auditoría completa (`6/6`):**
  - `[1]` (`2026-12-02T17:30:15.757Z`, `584cfb30`): disparado tras 3 `read.oversize` en `0,44 s` sobre 3 imágenes `.png` distintas (`opcion-a/b/c*.png`).
  - `[2]` (`2026-12-02T17:35:45.835Z`, `36a1a0cf`): 3 `read.oversize` en `0,48 s` sobre 3 `.png` (`opcion-a/b/c*.png`).
  - `[3]` (`2026-12-03T17:31:20.798Z`, `9a964fbc`): 3 `read.oversize` en `0,51 s` sobre 3 `.png` (`opcion-a/b/c-superserie-rpe.png`).
  - `[4]` (`2026-12-03T17:40:08.366Z`, `2c87159c`): 3 `read.oversize` en `0,54 s` sobre 3 `.png` (`attachments/opcion-a/b/c-superserie-rpe.png`).
  - `[5]` y `[6]` (`2026-12-04T02:22:35.060Z` y `.380Z`, `75302cd9`): 4 `read.oversize` en `0,87 s` sobre 4 capturas `.png` distintas (`comparativa-*.png`).
- **Diagnóstico QA:** aunque el contador (`>= 3` bloqueos en `< 10 min`) funcionó sin error mecánico, el **`100 %` (`6/6`)** de sus disparos provino de un **falso positivo upstream de `read.oversize` contando saltos de línea `\n` en binarios `.png`** leídos en paralelo en un mismo turno, lo que además generaría la sugerencia absurda `Read <ruta>.png offset=1 limit=200`. No hubo **ningún** caso orgánico de loop de reintento real en toda la ventana de calibración.
- **Acción recomendada antes de recalibrar:** excluir extensiones binarias/imagen (`.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.ico`, `.pdf`) de `read.oversize`, y evaluar si el circuit-breaker debe exigir bloqueos en llamadas no simultáneas o sobre el mismo target antes de volver a calibrarlo.

### 3.8 Reglas de seguridad del caveat 8 (`L-003 / #8`) — **PROMOVER (`0` hits / `0` FP en `14.407` eventos)**

- Reglas: `pr.graphql-mutation`, `pr.api-full-url`, `shell.pwsh-indirect-invoke`, `shell.interpreter-evasion`, `shell.runtime-rmtree`, `shell.pwsh-herestring-eval`.
- En `3,5` días y `14.407` eventos de uso productivo real (incluyendo uso intensivo de `gh api`, `python - <<'EOF'`, `node -e`, PowerShell here-strings y borrado de archivos temporales), registraron **`0` falsos positivos (`0 / 14.407`)**.
- **Precondición para A.2 (seguimiento QA `GOZS-1018`):** antes de quitarlas de `OBSERVE_ALLOWED_RULES` (`guard-core.mjs:71-77`) y pasarlas a `enforce`, incorporar el endurecimiento de `guard-core.mjs:2365,2420` (`query=@`) para cubrir flags pegadas `-Fquery=@archivo` y `--field=query=@archivo`.

---

## 4. Hoja de ruta para Parte A.2 (`@PM-GOZster` / `@backend-eng`)

1. **Promover a `enforce` en A.2:**
   - Eficiencia: `remediate.workdir-abs` (`0,0 %` FP, `n = 561`) y `shell.redundant-cd` (`0,0 %` FP, `n = 18`, excepción justificada por ser rewrite no bloqueante con precondición `ENOENT`).
   - Seguridad (caveat 8): las `6` reglas anti-evasión (`pr.graphql-mutation`, `pr.api-full-url`, `shell.pwsh-indirect-invoke`, `shell.interpreter-evasion`, `shell.runtime-rmtree`, `shell.pwsh-herestring-eval`), aplicando el ajuste `GOZS-1018` y retirándolas de `OBSERVE_ALLOWED_RULES`.
2. **Mantener en `observe` (NO promover hasta corregir FPs y recalibrar):**
   - `shell.native-read` (`15,0 %`–`25,0 %` FP)
   - `multica.prefer-ctx` (`36,0 %`–`48,0 %` FP semántico; `95 %` pre-checkout)
   - `gh.prefer-pr-status` (`58,0 %` FP)
   - `multica.agent-list` (`36,4 %`–`43,2 %` FP; `n = 44 < 50`)
   - `guard.circuit-breaker` (`100 %` cascada de `read.oversize` sobre `.png`; `n = 6 < 50`)
3. **Endurecimientos y dependencias previas a considerar en A.2:**
   - `GOZS-1014`: endurecer la rama JSDoc en `harness-kit/core/scripts/harness-claim-check.mjs:172` (`/^\s*\*(?:\s|$|\/\s*$)/`) antes de pasar `claim-check` de `warn` a bloqueante.
   - `GOZS-1125`: `main` fijó `e2e_smoke_mode: "off"` a nivel local; verificar cómo convive con el paso de `e2e-smoke` a bloqueante en CI vs. local antes de abrir la ventana congelada de 7 días.
   - **Coordinación con PR `#869` (`GOZS-1129`, abierto en `chore/1129-harness-guard-fps`):** dicho PR ya trabaja sobre correcciones de FPs del guard y decisiones `observe → enforce`; coordinar secuencia de merge en `main` para evitar colisiones con A.2.

---

## Anexo — Comandos de reproducibilidad

```bash
# 1. Deep-dive oficial con sección §15 observe sobre la ventana de calibración
node harness-kit/core/scripts/harness-telemetry.mjs --deep \
  --since 2026-12-02T00:00:00.000Z \
  --out ./calib-deep-dive

# 2. Muestreo determinista min(100, n) por regla usando los helpers oficiales del kit
node --input-type=module -e '
import fs from "node:fs";
import path from "node:path";
import { parseJsonl } from "./harness-kit/core/scripts/harness-telemetry.mjs";
import { observeHits, observeSample } from "./harness-kit/core/lib/telemetry-deep.mjs";
import { resolveTelemetryDir } from "./harness-kit/core/guard/telemetry.mjs";

const file = path.join(resolveTelemetryDir(process.cwd()), "events.jsonl");
const events = parseJsonl(fs.readFileSync(file, "utf8")).filter((e) => e.ts >= "2026-12-02T00:00:00.000Z");
const byRule = new Map();
for (const h of observeHits(events)) {
  if (!byRule.has(h.rule)) byRule.set(h.rule, []);
  byRule.get(h.rule).push(h);
}
for (const [rule, list] of [...byRule].sort((a, b) => b[1].length - a[1].length)) {
  const sample = observeSample(list, 100);
  console.log(rule, "total=" + list.length, "sample=" + sample.length);
}
'
```
