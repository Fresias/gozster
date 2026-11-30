# L-003 — Revisión de la especificación técnica contra el código (2026-11-30)

Revisión de la especificación por bloques de L-003 contra el código actual (`main` = `68009e7`, tras `GOZS-983` / PR `#754`) y los resultados de L-002 (`GOZS-978` / PR `#753`, `EXPERIENCE-L-002.md`, `LEDGER.json`).
Alcance pedido: **todo en L-003**, incluido el Bloque 5 que la especificación posponía a L-004. **`fast-check` queda aprobado como dependencia** (cumple el «Ask First» de AGENTS.md).
El documento CRSI original no está en el repo. Las especificaciones del Bloque 5 se derivan de la especificación y del código.

Severidad de cada observación:
- **[B] Bloqueante:** si se implementa tal como está escrito, falla o no mueve la métrica.
- **[I] Importante:** funciona, pero tiene un riesgo o un hueco concreto.
- **[M] Menor:** precisión o higiene.

---

## 0. Resumen

**Anclas confirmadas en el código:**
- `src/store/`
- `classifyNativeRead()` (`guard-core.mjs:2883`)
- `remediate.cwd-lost` (`guard-core.mjs:2722-2727`), que no usa `claimSessionMarker` ni mira el comando
- `telemetry.mjs:361/369`
- `harness-gate.sh:209/232/277`
- `harness-compose.mjs:277`
- `harness-propose.mjs:135/147`
- `AGENTS.md` = `5.063` chars / `85` líneas (LF). El `5.132` de `EXPERIENCE-L-002.md` es previo a `GOZS-983`.

**Diez hallazgos que cambian el diseño:**
1. **[B]** `multica-ctx --agents` **ya cachea** la lista de agentes con un TTL de 24 h en `<git-common-dir>/harness/cache/multica-agents.json` (`multica-ctx.mjs:14`, `:220-221`, `:271-291`). La caché de 6 h en `.harness/` sería una regresión: un TTL menor y una ruta por worktree en lugar de compartida.
2. **[B]** La métrica `multica agent list` **ya cuenta `node multica-ctx.mjs --agents`** (`telemetry-deep.mjs:2387-2393`). Las llamadas a Multica por sesión cuentan los helpers 1:1 (`:2400`). Reemplazar el CLI crudo por el helper **no baja ninguna de las dos métricas**. Solo las bajan menos llamadas o un helper que agrupe varias en una.
3. **[B]** En la fase pre del guard **no hay inyección de contexto**: si una llamada se permite, la salida es `{}` (`guard-cli.mjs:128-130`). Un «aviso» de `multica.prefer-helper` en PreToolUse no llega al agente. Solo inyecta la fase post, y solo en Claude Code, Gemini y OpenCode. Antigravity no la soporta (`guard-cli.mjs:67-70`, `runtimes/antigravity.json` → `post: unsupported`).
4. **[B]** `bashReads` cuenta todo shell de Claude Code cuya firma sea `grep`/`sed`/`cat`, **bloqueado o no**, y sin clasificar si es lectura pura (`telemetry-deep.mjs:1358-1383`). Con `shell.native-read` en `enforce`, cada bloqueo queda contado y además suma un reintento. Así, la meta del `−50 %` sobre `884` puede no moverse o hasta empeorar las llamadas por sesión.
5. **[B]** Un registro `rejected` que lleve `lesson` **satisface la verificación de lección**, tanto en el gate (`harness-gate.sh:189-191`, `e.task === issue && e.lesson`) como en `merge-check` (`:286`). La especificación solo pone el candado en el PPC (`:306`).
6. **[B]** El deduplicado de `harness-propose` por **texto** no habría evitado los candidatos falsos de `GOZS-983`:
   - `c3` lleva la fecha dentro del contenido (`harness-propose.mjs:175`) y su redacción difiere de `LongTermMEMORY.md:5`.
   - `c2` («verificar idempotencia y RLS…») no aparece literal: `AGENTS.md` dice `idempotent, RLS`.
   - En `GOZS-983` el rechazo fue **manual** y no pasó por `harness-compose`. Ver `harness/experience/GOZS-983.jsonl`: los 2 PPC son `promote` del ganador de consolidación.
7. **[B]** `harness-gate.sh` usa `origin/main` como base por defecto (`:16`, `:136-145`), pero los PRs van a `develop` (`project.json: default_base_branch`). `harness-ship` sí pasa `--base origin/develop` (`harness-ship.mjs:186`). Un `harness-gate.sh` directo con `develop` por delante de `main` haría que el claim-check marque líneas ajenas a la rama.
8. **[B]** `playwright.config.ts:3-4` fija `SUPABASE_STUB_PORT = 54321`. `E2E_STUB_URL` solo lo leen algunos specs. El `webServer` lo ignora, así que el «respetar `E2E_STUB_URL` en Windows» del Bloque 4 hoy no funciona.
9. **[I]** El guard se instala a nivel de usuario y se mantiene igual a `origin/main` (`plugins/claude-code/install.mjs:5-8`). Ninguna intervención de L-003 entra a la ventana sin promoción a `main` y reinstalación en `DESKTOP-S4P202B`. Es la misma condición de inicio que en L-002.
10. **[I]** Con todo en L-003 se pierde la atribución por bloque. Lo resuelve la secuencia de la sección 6: calibración en `observe` antes de la ventana y una sola ventana congelada con el estado final.

---

## 1. Base común: modo `observe | enforce`

| # | Sev. | Observación (código) | Corrección propuesta |
|---|---|---|---|
| 1.1 | [B] | `evaluateShell` corta en la primera regla que matchea. Si una regla en `observe` matchea primero, puede **ocultar una `enforce` posterior** del mismo comando (p. ej. `cat .env`). | Evaluar `observe` **al final**, como ya hace `evaluateNativeRead` en post (`guard-core.mjs:2806-2808`, «never shadows»). Si la conversión se hace de forma genérica en `evaluateRules`, reevaluar excluyendo el `ruleId` observado hasta que no quede ninguno. |
| 1.2 | [B] | `loadRules` concatena core + adapters + `rules.local.json` (`guard-core.mjs:43-86`) y el código usa `rules.find(...)`, que se queda con la primera. Un `mode` puesto en el overlay local **no pisa** al core. | Hacer un merge por `id` con precedencia `local > adapter > core`, más un test. |
| 1.3 | [I] | Nada impide poner en `observe` una regla de seguridad. | Mantener una lista cerrada de reglas que no aceptan `observe`: `git.*`, `shell.rm-rf`, `shell.env-leak`, `fs.*`, `read.sensitive`, `pr.requires-seal`, `pr.merge-check`, `repo.protection-locked`, `harness.authorized-only` y `multica.daemon-protect`. Si una de ellas trae `mode: "observe"`, se ignora y se reporta en `harness-render --check`. |
| 1.4 | [I] | `decision: "observe"` es seguro para los consumidores actuales: todos comparan `=== "block"` o `!== "block"` (`harness-telemetry.mjs:161,331,355,540`, `harness-probe.mjs:383`, `telemetry-deep.mjs:611,852`). | Mantener `v: 3` y agregar la Sección `observe` en `--deep` (hits por regla, por runtime y por sesión). Sin esa sección no se puede medir el «< 2 % de falsos positivos». |
| 1.5 | [I] | El «< 2 % de falsos positivos» no tiene método. | Definir el método: exportar los hits de `observe` por regla y que QA etiquete una muestra de `min(100, n)`. Un falso positivo es un hit en el que la alternativa sugerida **no** sirve (p. ej. lectura fuera del repo o procesamiento real). Registrar la muestra en `docs/harness-library/qa/`. |
| 1.6 | [M] | `rules-coverage.spec.ts:172` falla si entra un `ruleId` sin una entrada de cobertura. | Sumar las entradas de `multica.prefer-helper`, `shell.native-read` y del circuit-breaker (5.2), y una aserción de `observe: true` cuando corresponda. |

## 2. Bloque 1: eficiencia y adopción

### 2.1 Multica (`multica-ctx`, `agent list`)

| # | Sev. | Observación | Corrección |
|---|---|---|---|
| 2.1.1 | [B] | La caché ya existe (hallazgo 1). | **No crear** `.harness/agents-cache.json`. Si hace falta, solo exponer `--max-age`. |
| 2.1.2 | [B] | La métrica cuenta los helpers (hallazgo 2). | La palanca real es **agrupar o evitar** llamadas, no sustituirlas 1:1: <br>(a) que `harness-context.mjs` incluya la **lista de agentes** (`nombre → id`) desde la caché. Ya llama a `multica-ctx` internamente (`harness-context.mjs:29,244-249`) y esa subllamada no pasa por el hook. <br>(b) que `multica-post.mjs` resuelva `@nombre` → id desde la caché; hoy no resuelve menciones. Eso elimina el motivo principal de `agent list`. |
| 2.1.3 | [B] | El aviso en PreToolUse no existe (hallazgo 3). | `multica.prefer-helper` en **post** para Claude Code (una vez por sesión con `claimSessionMarker`, como `native-read`) y en **pre-`deny`** solo para `multica agent list`, en **todos** los runtimes, con el comando exacto (`multica-ctx.mjs --agents`). Con la caché de 24 h, no hace falta el umbral «≥ 2 por sesión», que además exigiría un contador por sesión que hoy no existe (`claimSessionMarker` es solo un flag). |
| 2.1.4 | [I] | En Antigravity no hay inyección post. Su único canal de contexto es `SessionStart`/`PreInvocation` con `injectSteps` (`runtimes/antigravity.json`). | Para Antigravity, usar `deny` en pre (ya soportado) o el `SessionStart` de 4.1. |
| 2.1.5 | [I] | Hay que detectar la invocación por **posición de comando**, no por texto. Si no, matchean `node multica-ctx.mjs …`, `echo "multica issue get"` y los bodies de PR. | Reutilizar la tokenización de `multica.daemon-protect` (`guard-core.mjs:1600`, `prog === "multica"`) y `MULTICA_CLI_PATH`. |
| 2.1.6 | [B] | Lo que más creció en L-002 fueron `multica issue create` (`52 → 131`) y `chat wakeup` (`54 → 91`), que la especificación excluye a propósito. Con eso, el «−30 % de llamadas Multica» no es alcanzable. | **Separar la métrica** en lecturas (`issue get`, `comment list`, `agent list`, `list`, `search`) y escrituras (`create`, `comment add`, `wakeup`, `status`). Poner la meta del `−30 %` sobre **lecturas por sesión** contra L-002 y dejar las escrituras como observadas. Agregar el desglose por subcomando y runtime en `--deep` Sección 12 (hoy no está en `LEDGER.json`). |

### 2.2 `remediate.cwd-lost` (`70 → < 10`)

| # | Sev. | Observación | Corrección |
|---|---|---|---|
| 2.2.1 | [I] | El criterio ya mira la salida línea por línea (`CWD_LOST_LINE`, `:2692-2695`, desde `GOZS-780`, antes de la ventana). Falta exigir el `cd`/`Set-Location` en el **comando** y deduplicar. | Lo que propone la especificación es correcto. Para el `cd`, usar la segmentación existente (`SEGMENT_SPLIT`) y no un `includes("cd")`, que matchearía `abcd` o `--cd`. Deduplicar por `(sesión, cwd)` con `claimSessionMarker("cwd-lost-<hash(cwd)>")`. |
| 2.2.2 | [I] | Llevar las inyecciones a `< 10` con la deduplicación «mejora» la métrica sin bajar los extravíos reales de directorio. `cwdLostApprox` (`telemetry-deep.mjs:1306-1314`) es otra aproximación: comando que empieza con `cd` y `ok = false` por cualquier causa. | Agregar al evento post `cwdLost: true` cuando matchee `CWD_LOST_LINE`, deduplicado o no. Así la métrica real es `cwdLost` por sesión y las inyecciones `< 10` quedan como secundarias. |
| 2.2.3 | [M] | Las rutas absolutas del workdir (`8,3 %`, meta `< 5 %`) no tienen intervención en la especificación. | Ver 4.4. |

### 2.3 Lecturas Bash en Claude Code (`shell.native-read`)

| # | Sev. | Observación | Corrección |
|---|---|---|---|
| 2.3.1 | [B] | La métrica cuenta los intentos bloqueados (hallazgo 4). | Redefinir `bashReads` como **lecturas puras ejecutadas**: `classifyNativeRead(cmd) === "read"` y `decision !== "block"`. Reportar aparte los intentos bloqueados y las **llamadas extra** por reintento. Recalcular la línea base de L-002 con el respaldo `events-2026-11-30T050701Z.jsonl`. |
| 2.3.2 | [B] | De `884` lecturas, `619` llevan pipe, y `classifyNativeRead` ya excluye los pipes no limitadores (`:2893`). El `−50 %` sobre `884` puede ser inalcanzable por diseño: en el mejor caso, solo se tocan las `265` sin pipe más los pipes a `head`/`tail`/`wc`. | Poner la meta sobre la **nueva línea base pura** (2.3.1). Para el total de `884`, dejar una meta secundaria realista, fijada después de recalcular. |
| 2.3.3 | [I] | `enforce` con exit 2 cuesta una llamada por bloqueo, y el aviso post de una vez por sesión (`78`) no alcanzó. | En `enforce`, bloquear solo la **primera** lectura pura de cada sesión (con un mensaje concreto: `Read <archivo> offset/limit`) y después volver al aviso post. Si la telemetría de `observe` muestra reincidencia alta, evaluar `--disallowedTools Bash(cat:*)` en el runtime de Multica (candidato 2 de L-002), que no cuesta una ida y vuelta del hook. |
| 2.3.4 | [M] | `classifyNativeRead` necesita `repoRoot`/`cwd` reales, pero la telemetría guarda `cmd` relativizado (`<repo>`). | Para recalcular, exportar un modo `classifyNativeRead(cmd, "<repo>", "<repo>")` o registrar en el evento pre un campo `nr: "read" \| "edit"` calculado en vivo. Esta segunda opción es más barata y exacta. |

## 3. Bloque 2: claim-check (tests debilitados y `waitForTimeout`)

| # | Sev. | Observación | Corrección |
|---|---|---|---|
| 3.1 | [B] | Base `origin/main` (hallazgo 7). | `harness-claim-check.mjs` resuelve la base igual que `merge-check` (`default_base_branch`, `merge-check.mjs:486,519`). El gate le pasa `--base "$RESOLVED_BASE"` solo si vino por `--base`. |
| 3.2 | [B] | El patrón `*.{spec,test,e2e}.*` incluye el propio `harness-kit/tests/claim-check.spec.ts`, que contiene los patrones. | Escanear también `harness-kit/tests/**` (son tests reales del proyecto `harness` de Vitest) y excluir solo `harness-kit/tests/fixtures/**`. Poner los casos del spec como fixtures en ese directorio. |
| 3.3 | [I] | Hay patrones que se escapan. Hoy existen `16` `waitForTimeout`, incluido el helper `pausa` (`tests/e2e/helpers/qa-constructor.ts:195`, `qa-constructor-crear-rutina.e2e.ts:247`), y `14` esperas `new Promise(r => setTimeout(r, N))`. Llamar a `pausa(page)` o usar `setTimeout` evita `\bpage\.waitForTimeout`. | Patrones: `\.waitForTimeout\s*\(` (cualquier receptor), `new Promise\(.*setTimeout`, `\b(it\|test\|describe\|suite)(\.describe)?\.(skip\|only\|todo\|fixme\|skipIf\|runIf)\s*\(`, `\bx(it\|describe\|test)\s*\(` y `describe\.configure\(\{[^}]*retries` / `retries:` en specs (tapar flakes con reintentos). Agregar `pausa` al patrón o, mejor, **migrar `pausa` a esperas por condición** en el issue de deuda de `GOZS-947`. |
| 3.4 | [I] | En Playwright, `test.skip(condición, motivo)` dentro de un test es un uso legítimo. Hoy hay `0` en el repo. | Que lo cubra la excepción auditable. Renombrar el tag a `// harness-allow: <motivo>`, porque `allow-skip` no describe bien un `waitForTimeout`. Exigir un motivo de `≥ 10` caracteres y listar las excepciones en la salida del gate para QA. |
| 3.5 | [M] | `claim_check: "passed"` en el sello es redundante: sin pasar el claim-check no hay sello. | Mantenerlo, pero que `merge-check` lo **exija** cuando `kit_version ≥ <versión de L-003>`. Si no, es decorativo. |
| 3.6 | [M] | El presupuesto alcanza: `5.063 + ~90 = ~5.153 < 5.250`. | — |
| 3.7 | [I] | El claim-check solo corre en el gate local. | Sumar el mismo script a CI (`ci.yml`, job `Tests (Unit & Harness)`) con `--base origin/${{ github.base_ref }}`. Cuesta 0 deps y menos de 1 s. |

## 4. Bloque 3: provenance y memoria negativa

| # | Sev. | Observación | Corrección |
|---|---|---|---|
| 4.1 | [B] | Rechazo y lección (hallazgo 5). | Guardar los rechazos **fuera** del archivo de lección: `harness/experience/negative/<ISSUE>.jsonl` (o `experience_negative.jsonl`), **sin campo `lesson`**, con `outcome: "rejected"`. Así no lo leen ni el gate (2b), ni `merge-check` (`:286`, `:306`), ni `consolidateLessons` (`isValidLesson`, `harness-propose.mjs:81-83`). Igual, conviene agregar el candado `outcome !== "rejected"` en los 3 lugares como defensa en profundidad. |
| 4.2 | [B] | Deduplicado por texto (hallazgo 6). | Dar a cada patrón de `analyzeFrictionAndPropose` un `problem_key` **estable y determinista**: su `id` (`friction-tool-guidance-cli`, `friction-guardrails-db-safety`, `friction-memory-patterns`, `c1-tool-guidance-review`). Saltear un candidato si su `problem_key` está en la memoria negativa (con el mismo `model`/`runtime` o sin ellos) o si ya fue promovido. El deduplicado por texto queda como segunda capa, con normalización: sin el prefijo `[verified … \| src: …]`, en minúsculas y sin puntuación. |
| 4.3 | [B] | En `GOZS-983` el rechazo fue manual (hallazgo 6). | Nuevo subcomando `harness-propose --reject <candidate_id> --reason "<texto>" [--issue GOZS-n]`, que escribe en la memoria negativa. Hay que actualizar `subagents/harness-proposer.md` para que lo use al descartar. |
| 4.4 | [I] | `harness-compose` solo persiste con `evaluation.promote && opts.promote` (`:277`). Hay dos casos negativos distintos: la evaluación no promueve (`:171-197`) y el operador usa `--no-promote` (`:38`). | Registrar los dos con `rejected_by: "contrast" \| "operator"`. |
| 4.5 | [I] | `calculateDebt` (`:135`) ya excluye todo lo que tenga `ppc`. El candado propuesto es redundante si el registro va aparte (4.1). | Dejarlo como test, no como lógica nueva. |
| 4.6 | [I] | El fallback `lessons.slice(-10)` (`:150`) vuelve a analizar siempre las últimas 10 lecciones, y los 3 patrones son estáticos. Esa es la causa del «proposer estático», no solo la falta de memoria negativa. | Con 4.2, cuando no hay deuda, el fallback devuelve **0 candidatos** en lugar de re-proponer. Así `--generate` sin lecciones nuevas no emite nada. |
| 4.7 | [I] | `model`: `normalize.mjs` no lo extrae. Antigravity lo trae en el payload (`modelName`, `runtimes/antigravity.json` → `input.common`). Claude Code no lo trae en PreToolUse (a confirmar con una captura live, como se hizo con agy 1.4.4). | `normalize`: `model = raw.modelName ?? raw.model ?? process.env.HARNESS_MODEL`. En Claude Code, tomarlo del hook `SessionStart` (4.1 de mejoras) y guardarlo en el marcador de sesión. Mantener `v: 3`. |
| 4.8 | [M] | `harness-learn.sh` parsea sus flags con `case` (`:26-41`). | Agregar `--runtime/--model/--problem-key/--predicted-outcome` es trivial. Validar `problem_key` contra `^[a-z0-9][a-z0-9.-]{2,63}$`. |

## 5. Bloque 4: E2E `@smoke` selectivo y skill `verify`

| # | Sev. | Observación | Corrección |
|---|---|---|---|
| 5.1 | [B] | Puerto fijo (hallazgo 8). | Prerrequisito: que `playwright.config.ts` derive `SUPABASE_STUB_PORT` de `E2E_STUB_URL` (o `STUB_PORT`) y pase el mismo valor al `webServer` y a `NEXT_PUBLIC_SUPABASE_URL`. |
| 5.2 | [I] | El `webServer` levanta `next dev` (`:34-38`, timeout de 180 s), que compila cada ruta en frío, así que los «≤ 90 s» no son realistas. | Correr el smoke **después** del `npm run build` del gate, con `next start`: un modo `E2E_SERVER=start` en la config que reutiliza `.next`. |
| 5.3 | [I] | `--grep @smoke` corre en todos los proyectos cuyo `grep` propio también matchee (`:21-25`). | Usar `--project desktop --grep @smoke`. |
| 5.4 | [I] | `ci.yml` no tiene ningún job de Playwright ni instala navegadores. | El job condicional necesita `npx playwright install --with-deps chromium` (con caché) y un filtro de rutas con `dorny/paths-filter` o `git diff --name-only`. Agregar una acción de terceros cae en «Ask First». La alternativa sin deps es un paso con `git diff`. |
| 5.5 | [I] | El Go/No-go es el 4/12 y la especificación lo ponía después. El pedido es hacerlo en L-003. | Entrar con el smoke en modo **`warn`**: corre, registra `e2e-smoke: "warn-fail"` en `verified_layers` y no bloquea el sello hasta el 4/12. Después pasa a bloqueante, registrado como excepción en `LEDGER.json` si cae dentro de la ventana. |
| 5.6 | [M] | `verified_layers` dice `lint`, pero `npm run lint` es `tsc --noEmit`, igual que `typecheck` (`package.json`). | Ver mejora 4.6. |
| 5.7 | [M] | «0 chars en AGENTS.md» vale solo si `verify/SKILL.md` **no** declara `autotrigger`. Si lo declara, `harness-render.mjs:269-272` publica la línea en `AGENTS.md` (`~+80` chars). | Compilar desde `harness-kit/core/skills/verify/` como `harness-bootstrap`: el render lo escribe en `.claude/skills` y `.agents/skills` y lo registra en `harness/harness.lock`. |

## 6. Bloque 5 integrado en L-003

| Ítem | Especificación anclada | Condición para que no dañe L-003 |
|---|---|---|
| **5.1 `harness-checklist.mjs`** (3.1) | Script `harness-kit/core/scripts/harness-checklist.mjs --phase start\|pre-pr\|merge` que imprime el checklist de la fase desde secciones etiquetadas de `harness/*.md`. Así, los procedimientos largos salen de `AGENTS.md` y se cargan a demanda. Sumar un **umbral de aviso** de `6.800` chars en `harness-render --check` (el tope duro de `8.000` ya lo prueba `render.spec.ts:84-92`). | Hoy `AGENTS.md` = `5.063`, así que **no se mueve contenido** en L-003: solo entran la herramienta y el umbral. Si se mueve texto, la métrica de `AGENTS.md` y el comportamiento quedan confundidos con el Bloque 1. |
| **5.2 Circuit-breaker** (3.2b) | **No leer `events.jsonl` en PreToolUse**: pesa `~20 MB` cada `5` días y se leería en cada llamada. En su lugar, un contador por sesión y regla en el dir de telemetría (`breaker-<session>.json`, escritura atómica, como `claimSessionMarker`). Si la misma regla bloquea `≥ 3` veces en `10 min`, el mensaje escala con el comando exacto (p. ej. `read.oversize` → `Read <ruta> offset=<n> limit=200`). | Entra en `observe`. Con L-002, `read.oversize` tuvo como máximo 2 intentos seguidos, así que se espera que casi no dispare. Hay que medirlo antes de pasarlo a `enforce`. |
| **5.3 Ablación `--ablate`** (4.1) | `harness-probe.mjs --ablate <componente>` genera un candidato con un componente de `harness.json` desactivado en el render y lo prueba con el probe normal. Hoy cada probe corre el gate completo (`harness-probe.mjs:194-202`), así que 8 componentes son 9 gates. | **[B] de seguridad:** un candidato de ablación **nunca debe ser promovible**. El veredicto `duration` premiaría quitar guardrails por ser «más rápido». `harness-compose` y `merge-check` rechazan `ablation: true`. La herramienta entra en L-003. La **primera corrida** con valor espera `≥ 7` días de datos con provenance del Bloque 3. |
| **5.4 `fast-check` / PBT** (4.2) | `devDependency` con versión exacta. Specs en `harness-kit/tests/*.pbt.spec.ts`, proyecto `harness`, `seed` fijo y `numRuns ≤ 200` (menos de 5 s en el gate). Propiedades: <br>(a) `classifyNativeRead`: agregar `\| <no limitador>` → `null`; un `\|` entre comillas no parte el pipeline. <br>(b) `firstPipelineOf`: unir segmentos devuelve el comando original. <br>(c) Claim-check: toda línea con `harness-allow:` pasa y toda línea `test.skip(` generada falla. <br>(d) `redactSecrets` es idempotente y no deja el patrón. <br>(e) `detectGhPrCommands`: las menciones dentro de `echo '…'` nunca son invocaciones. | Aprobado. Un PR por separado (higiene de lockfile). |

## 7. Mejoras no mencionadas en la especificación

1. **[I] Hook `SessionStart` que ejecute `harness-context` e inyecte su salida acotada.** Claude Code acepta `additionalContext` en `SessionStart`. Antigravity tiene `SessionStart` con `injectSteps`. Hoy `install.mjs:27-29` solo instala Pre/Post/PostFailure.
   - Ataca a la vez la adopción de `harness-context` (`6,1 %`), las lecturas de Multica (2.1.2) y TTFE/llamadas antes de la 1ª edición.
   - Cuesta 0 llamadas del agente. Es probablemente la intervención de mayor impacto.
   - También resuelve la captura de `model` (4.7).
2. **[I] Huecos de seguridad del caveat 8 de L-002**, que no aparecen en ningún bloque:
   - `gh api graphql` con `createPullRequest`/`mergePullRequest`;
   - `gh api https://api.github.com/…/pulls`;
   - `& (Get-Command gh) pr create`;
   - alias de import (`import subprocess as sp`, `__import__`, `import("child_process")`), `os.exec*`;
   - `shutil.rmtree`/`fs.rmSync`;
   - un here-string en una variable que después va a un intérprete.
   
   Proponerlos como reglas `enforce` (no `observe`), cada una con su entrada en `rules-coverage`.
3. **[I] `harness-pr-status` (`0,7 %`).** Usar el mismo mecanismo de `prefer-helper` en post para `gh pr view/checks` → `harness-pr-status.mjs <n>`, con los mismos cuidados de 2.1.5.
4. **[I] Rutas absolutas del workdir (`8,3 %` contra la meta `< 5 %`).** No hay ninguna intervención. Propuesta: un aviso post, una vez por sesión, cuando `cmd` contenga `<repo>`/`<workdir>`, en el mismo mensaje que `cwd-lost`.
5. **[I] TTFE de Antigravity `+10,1 %`.** Sin una hipótesis, queda como observada. La mejora 1 debería impactarlo.
6. **[M] `npm run lint` = `tsc --noEmit`**, lo mismo que `typecheck`, así que el gate corre `tsc` dos veces (`171` corridas en L-002). Hay dos salidas: un lint real, que con ESLint es una dependencia nueva («Ask First»), o sacar `lint` del gate y de `verified_layers`.
7. **[M] Higiene:** `package.json` todavía expone `seed:mynter` (ADR-005). `GOZS-983` lo sacó de `harness/` y de `AGENTS.md`, pero no del script. Queda fuera del arnés.
8. **[M] Métrica «primera edición en el repo»** (caveat 5 de L-002): agregarla a `--deep` para L-003.

## 8. Métricas de L-003 (corregidas)

| Métrica | Línea base | Meta | Fuente |
|---|---|---|---|
| Lecturas Multica por sesión (`get`/`comment list`/`agent list`/`list`/`search`) | L-002, a recalcular | `−30 %` | `--deep` §12, nuevo desglose |
| Escrituras Multica por sesión | L-002 | observada | idem |
| `multica agent list` + `multica-ctx --agents` | `52` | `< 15` | `--deep` §12 (sin cambios) |
| `cwdLost` real (evento post) | L-002, a recalcular desde `cwdLostApprox = 26` | `−50 %` | nuevo campo |
| Inyecciones `remediate.cwd-lost` | `70` | `< 10` | `injectionsByRule` |
| Lecturas Bash **puras ejecutadas** en Claude Code | L-002 recalculada con el clasificador | `−50 %` | `bashReads` redefinido |
| Llamadas extra por bloqueos de `native-read` | — | `≤ 1` por sesión | nuevo |
| Llamadas por sesión en Claude Code (`--exclude-kind search`) | `23,5` | sin regresión | §1 |
| Falsos positivos en `observe` | — | `< 2 %` sobre la muestra etiquetada | §`observe` |
| Claim-check | — | `100 %` de rechazos en el spec y `0` falsos positivos con base `develop` | `claim-check.spec.ts` |
| `AGENTS.md` | `5.063` | `≤ 5.250` | `render.spec.ts` |
| Candidatos duplicados o rechazados re-emitidos por `harness-propose` | `GOZS-983`: `3` | `0` | `harness-propose.spec.ts` |
| Overhead del gate en PRs sin `e2e_paths` | — | `0 s` | `duration_ms` por capa en `complete.json` (nuevo) |
| Adopción de `harness-context` al inicio | `6,1 %` | `≥ 80 %` (con `SessionStart`, mejora 1) | §14 |

## 9. Secuencia dentro de L-003

1. **Fase 0 (no mueve las métricas de llamadas).**
   - Base `observe` (§1).
   - Claim-check (§3).
   - Provenance + memoria negativa + `--reject` + `problem_key` (§4).
   - `fast-check` (5.4).
   - `harness-checklist` y el umbral de 6.800 (5.1).
   - `--ablate` no promovible (5.3).
   - Corrección del puerto de Playwright (5.1 de §5).
   - Desglose de Multica, `cwdLost`, `bashReads` puras y Sección `observe` en `--deep`.
   - Recalcular las líneas base de L-002 con el respaldo de `events.jsonl`.
2. **Fase 1, calibración en `observe` (2–3 días, antes de la ventana).**
   - `multica.prefer-helper`, `shell.native-read`, circuit-breaker y aviso de workdir, todos en `observe`.
   - `SessionStart` + `harness-context` con la lista de agentes.
   - Resolución de `@nombre` en `multica-post`.
   - Deduplicado de `cwd-lost`.
   - Huecos del caveat 8 en `enforce`.
   - Al cierre: etiquetado de falsos positivos por QA y paso a `enforce` de lo que dé `< 2 %`.
3. **Promoción a `main`** y reinstalación en `DESKTOP-S4P202B` con los dos `install.mjs` y sus `--check`. La ventana de 7 días arranca ahí (`merged_at`) y se congela igual que L-002.
4. **Bloque 4.** El smoke entra en `warn` antes de la ventana y pasa a bloqueante después del 4/12. Si eso cae dentro de la ventana, se registra como excepción en `LEDGER.json`: afecta la duración del gate, no las métricas de llamadas.

## 10. Para el PM: issues hijos sugeridos

| # | Issue | Bloque |
|---|---|---|
| 1 | Base `observe \| enforce` + merge de reglas por id + lista cerrada de seguridad + `--deep` §`observe` | §1 |
| 2 | Telemetría L-003: desglose de Multica, `cwdLost`, `bashReads` puras, `nr` en pre, `duration_ms` por capa y recálculo de la línea base de L-002 | §2, §8 |
| 3 | `multica.prefer-helper` (post en Claude Code + `deny` de `agent list`) + `@nombre` en `multica-post` | §2.1 |
| 4 | `cwd-lost`: `cd` en el comando + deduplicado + aviso de workdir absoluto | §2.2, 7.4 |
| 5 | `shell.native-read` (`observe` → `enforce` de la primera lectura por sesión) | §2.3 |
| 6 | `harness-claim-check.mjs` + gate + CI + guardrail anti-flaky | §3 |
| 7 | Memoria negativa fuera de la lección + `problem_key` + `--reject` + fallback sin re-propuestas | §4 |
| 8 | Provenance `model`/`runtime` + hook `SessionStart` con `harness-context` | §4.7, 7.1 |
| 9 | Puerto de Playwright + `@smoke` (3–5 flujos) + gate selectivo en `warn` + job de CI + skill `verify` | §5 |
| 10 | Huecos del caveat 8 de L-002 | 7.2 |
| 11 | `fast-check` + specs de propiedades | 5.4 |
| 12 | `harness-checklist` + umbral de 6.800 + circuit-breaker en `observe` + `--ablate` no promovible | 5.1–5.3 |
| 13 | Cierre: `EXPERIENCE-L-003.md`, `L-003-targets.json`, entrada en `LEDGER.json` y ventana | §8, §9 |
