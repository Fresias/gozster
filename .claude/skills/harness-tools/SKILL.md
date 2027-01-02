---
name: harness-tools
description: Catálogo de scripts del arnés y guía operativa de herramientas (el listado de scripts se inyecta automáticamente al renderizar).
autotrigger: necesitás los scripts del arnés o guías de CLI
---

# harness-tools

Catálogo auto-generado de scripts del arnés (`harness-kit/core/scripts/` y `harness/scripts/`) y protocolo operativo de herramientas CLI. Ejecutar vía `bash` o `node`.

## Al empezar una tarea
- **Solo si no recibiste `[harness SessionStart]` (inyectado al iniciar o en la primera tool call dentro del repo), una sola llamada antes de explorar:** `node harness-kit/core/scripts/harness-context.mjs [--issue <PREFIX-n>] [--max-lines 150] [--json]`
  Devuelve en ≤ 150 líneas: rama (`git status -sb`, adelante/atrás de `origin/main` sin repetir `fetch` si se hizo hace < 10 min, `git diff --stat` contra merge-base), issue (vía `multica-ctx`), PR (vía `harness-pr-status`, o «sin PR»), hasta 5 lecciones de `harness/experience/`, última migración y `.harness/scope.json`. El issue sale de `--issue` o del número de la rama.
- Reemplaza la ronda inicial de `git status/diff/log`, `gh pr view` y `multica issue get`/`comment list`. Si falta Multica, `gh` o la red, esa sección dice qué falta y el script termina con código 0.
- **Retomar trabajo empezado (relevo):** si la rama ya tiene commits propios, hay `.harness/progress.md` o el contexto abre con «⚠ Relevo», corré primero `node harness-kit/core/scripts/harness-resume.mjs [--check-pr]`. En menos de 1000 tokens da rama, commits propios, árbol, notas de avance, último gate (etapa que falló y ruta del log) y últimas acciones, con un único «Primero:». No reconstruyas ese estado con `git log`/`git diff` ni releyendo el issue entero.
- **Sesiones largas:** el contexto se compacta solo y el estado se reinyecta; no hay que «cerrar la sesión» ni abrir otra para seguir. Al compactar, el arnés deja una foto en `.harness/compact-state.md` (generada: no la edites) y después recibís el relevo `[harness SessionStart: compact]`: seguí por su «Primero:» sin volver a correr `harness-resume` ni `harness-context`. Si el resumen y el checkout difieren, manda el checkout. Tus notas van en `.harness/progress.md` (máximo 20 líneas: hecho, pendiente, próximo comando, bloqueos); `.harness/` no se versiona y viaja con el workdir, no con la rama. Apagado: `HARNESS_COMPACT=0` o `"compact": false` en `harness/project.json`.

## Multica

Para **comentar** hay un solo camino: `multica-post.mjs`. Para **leer**, el CLI directo de `multica` con las cotas de abajo alcanza; `multica-ctx.mjs` es opcional y conviene cuando querés juntar varias lecturas en una llamada. Los dos scripts resuelven `MULTICA_CLI_PATH` o `multica` en `PATH` y nunca mezclan `stderr` con `stdout`.

### Comentar, mencionar y entregar (`multica-post.mjs`)
- `node harness-kit/adapters/multica/scripts/multica-post.mjs <ISSUE> --file ./reply.md [--parent <id>] [--status <estado>] [--expect-handoff] [--keep] [--json]`
  Valida UTF-8 sin BOM ni `U+FFFD`, publica vía `--content-file`, actualiza `--status` si se indicó, borra el archivo si todo salió bien (salvo `--keep`) e imprime el id del comentario.
- **Ruta del archivo:** escribilo en `./` (el directorio actual). Si igual está en otro lado, el script publica una copia temporal y la limpia; el CLI directo lo rechaza (`resolves outside the current working directory`).
- **Menciones:** escribí `@nombre` y nada más. El script lo convierte al enlace canónico (`[@Nombre](mention://agent/<id>)` o `[@Nombre](mention://member/<id>)`) con las listas cacheadas de agentes y miembros; no toca enlaces ya armados ni bloques de código. Un `@nombre` suelto por CLI directo queda como texto y **no avisa a nadie** (así se perdieron las aprobaciones pedidas a Gabriel (`Fresias` en GitHub) en L-004).
- **Mención sin resolver (código 3):** no publica nada y dice cuál es y qué nombres conoce. Corregí el nombre, o ponelo entre comillas invertidas si no es una mención (`@types/node` y otros paquetes con `/` ya se ignoran). `--allow-plain-mentions` lo publica como texto.
- **Handoff (`--expect-handoff`):** usalo cuando el comentario le pasa el trabajo a alguien. Sale con 0 solo si el `trigger_outcomes` del JSON de la CLI trae una corrida `queued`, `coalesced`, `deferred` o `steered`; si no (mención `blocked`, `no_agent_route` o sin `trigger_outcomes`), sale con código 4 y te dice cómo arreglarlo: el comentario ya está publicado, así que respondé en ese hilo (`--parent <id>`) con una línea que mencione al agente; no lo publiques de nuevo. Un destino `blocked` por sí mismo no se vuelve a mencionar: reportá su `reason_code`. Sin el flag, solo avisa ante `blocked` o `no_agent_route` y el código es 0 (un cierre normal no dispara a nadie).
- **Interruptores:** `HARNESS_MULTICA_POST_MENTIONS=off` (publica tal cual), `HARNESS_MULTICA_POST_STAGE=off` (no copia rutas externas), `HARNESS_MULTICA_POST_HANDOFF=off` (`--expect-handoff` solo avisa).

### Leer contexto en una sola invocación (`multica-ctx.mjs`, opcional)
- **Contexto de un issue (≤ 120 líneas):**
  `node harness-kit/adapters/multica/scripts/multica-ctx.mjs <ISSUE> [--thread <id>] [--json] [--max-lines 120]`
  Devuelve título, estado, asignado, descripción (≤ 40 líneas), últimas 10 raíces resumidas, último hilo (o `--thread <id>`, últimas 10 entradas), sub-issues y PRs vinculados.
- **Varios issues (p. ej. sub-issue + padre) en una llamada:** `node harness-kit/adapters/multica/scripts/multica-ctx.mjs --batch <ISSUE> <PADRE> [--json]` (hasta 5; `--max-lines` por issue).
- **Listado cacheado de agentes (TTL 24 h):**
  `node harness-kit/adapters/multica/scripts/multica-ctx.mjs --agents [--refresh] [--json]`
  Reemplaza `multica agent list --output json` y `workspace members --output json` sin filtrar. Caché en `<git-common-dir>/harness/cache/multica-agents.json`.
- **Listado y búsqueda acotados:**
  `node harness-kit/adapters/multica/scripts/multica-ctx.mjs --list [--status <s>] [--project <id>] [--limit 15] [--json]`
  `node harness-kit/adapters/multica/scripts/multica-ctx.mjs --search <query> --project <id> [--limit 15] [--json]`

### Protocolo completo de Multica (reglas y disciplina)
- **Consultas acotadas:** `multica issue list --output json` exige `--limit` (≤ 15); `multica issue search` exige `--project <id>`.
- **Scan-Then-Expand (si invocas el CLI directo):** escanea raíces (`--roots-only --summary --compact --output json`) y expande solo el hilo necesario (`--thread <id> --tail 10 --compact --output json`).
- **Payloads y streams:** los comentarios van por `multica-post.mjs`. Descripciones largas (`--description-file`): archivo UTF-8 sin BOM en `./` (nunca `../` ni `/tmp`). Jamás mezcles `2>&1` al parsear `--output json`.
- **Protección del daemon:** nunca mates `multica`/`multica.exe` por nombre (`multica.daemon-protect`); consulta `multica daemon status --output json` y termina solo tu child PID.
- **Multi-stage issues:** usa `harness-kit/core/templates/sub-issue.md.tmpl` y `--pr-auto-complete off` en `multica issue create` para evitar cierres prematuros antes de QA.
- **Disciplina de comentarios:** si un wakeup no requiere acción (acks, gracias, ecos), termina sin comentar ni @mencionar. Entrega el hand-off una sola vez, con `--expect-handoff` (la cola nativa encola sin pérdida de tareas).
- **Estados terminales:** máximo 2 reintentos → pasar a `blocked` con evidencia. Prohibido `sleep`, polling o menciones repetidas.

### Wakeups: solo por condición
`--every` o `--after` menores a 60 minutos, `--cron` y `--mode continuous` están bloqueados en `create` y en `update` (`multica.prefer-until`): un wakeup por reloj, o uno continuo que se re-dispara en cada evento, despierta una corrida paga para mirar si algo cambió. Elegí la condición que de verdad esperás:

| Esperás… | En un issue (`multica issue wakeup create`) | En chat |
| --- | --- | --- |
| CI, merge o conflictos de una PR | `--until-pr checks\|merged\|conflicts` | `--until-pr <owner/repo#N>[:merged\|closed\|checks]` |
| Que otro issue avance | `--until-issue <ISSUE> [--until-issue-state done\|ended\|in_review\|blocked]` | `--until-issue <ISSUE>`, `--until-issues <A,B>` |
| Que terminen los sub-issues | `--until-children-done [--stage N]` | `--until-children-done <ISSUE>` |
| Un cambio de estado | `--until-status <KEY>` | — |
| Que un agente termine su tarea | `--event task.completed --filter-agent-id <uuid>` | `--until-run <TASK_ID>` |
| Una respuesta | — | `--until-reply <ISSUE> [--from <user>]` |

## Gate intermedio (sin sello)
- `bash harness-kit/core/scripts/harness-gate.sh --quick`: corre `gate_quick` de `harness/project.json` (typecheck + `vitest --changed` contra la base). No escribe el sello: antes del PR, `harness-ship` corre el gate completo.
- **Qué corre el gate completo:** siempre el proyecto `unit` de vitest; `harness` y `db` solo si el diff toca sus rutas (`gate_projects` en `harness/project.json`). `--all` o `HARNESS_GATE_ALL=1` fuerzan todo. El turno es de a un gate por máquina (`HARNESS_GATE_SLOTS=2` vuelve a dos; una rama `all_on_branch` toma todos los turnos y corre sola, así que los demás gates esperan en cola: no es un cuelgue). El aviso `infra_warn: rpc-timeout` significa que el gate quedó verde: no cambies código.

## Abrir o actualizar una PR
- **Una sola llamada:** `node harness-kit/core/scripts/harness-ship.mjs --lesson "<qué debe saber el próximo agente>" --title "<título>" --body-file ./.harness/pr-body.md [--base <rama>] [--draft] [--issue GOZS-n]` (`.harness/` está ignorado por git, así el cuerpo no ensucia el árbol) (`--base` usa `default_base_branch` de `harness/project.json` o `main`; usar `--base main` para promociones `develop` → `main` y cambios de harness).
- Desde un checkout `agent/*` de Multica, `--issue GOZS-n` crea `<tipo>/<n>-<slug>` con `git checkout -b` (tipo y slug del `--title`); nunca `git branch -m` (`git.repo-rewire`).
- Orden fijo: valida rama `<tipo>/<n>-<slug>` y árbol limpio → se detiene si la rama está atrás de `origin/<base>` → `harness-learn.sh` + commit `docs(learn): lección <ISSUE>` → `harness-gate.sh` (lo saltea si el sello ya vale para HEAD) → agrega/reemplaza el bloque `--pr-block` en el `--body-file` → `git push -u` (nunca forzado) → `harness-gate.sh --verify` → si ya hay PR actualiza el cuerpo (`gh api -X PATCH …/pulls/<n>`, sin `read:org`), si no `gh pr create`. Imprime URL y sello.
- Si el gate falla, sale con código ≠ 0 y las últimas 40 líneas, sin push ni PR, y dice la etapa que falló y la ruta del log completo: leé ese log por rangos en vez de volver a correr el gate para ver el error. Correrlo de nuevo no duplica la lección ni el bloque.
- **Reintentar:** `node harness-kit/core/scripts/harness-ship.mjs` sin argumentos reutiliza `.harness/ship.json` (título, lección, cuerpo, base, issue). No hace falta rearmar el comando ni volver a escribir la lección. `--title` es opcional si la rama ya tiene PR abierta.
- **Código 75 (sin turno) y 124 (plazo):** el gate no dio veredicto: el turno estaba ocupado y esperó 90 s (240 s en una rama `all_on_branch`; `HARNESS_GATE_WAIT_S`), o las etapas pasaron de `HARNESS_GATE_DEADLINE_S` contado desde el turno (560 s; en una rama `all_on_branch`, `HARNESS_GATE_DEADLINE_ALL_S`, 1200 s). No cambies código ni crees otro wakeup: `harness-ship` programa solo su reintento (máximo 2 por commit, vía `multica-retry.mjs`, que rara vez se usa a mano); al tercero, `blocked`.
- **Pre-flight:** un corte «PRE-FLIGHT <nombre> FALLÓ» (drift, claim-check, deuda-visual, rama atrás, árbol sucio) no cuenta como intento: arreglá, commiteá y repetí el mismo comando.
- **PR duplicada:** antes del gate se detiene (código 3) si el issue ya tiene una PR abierta en otra rama. Lo normal es seguir en esa rama; `--allow-second-pr` solo cuando el issue de verdad se entrega en dos PRs.
- **Veredicto de QA:** `node harness-kit/core/scripts/harness-approve.mjs <pr> --verdict APPROVED|CHANGES_REQUESTED --body-file ./.harness/review.md --head <sha revisado>`. Publica la revisión con el veredicto en la primera línea (la forma que cuenta `harness-merge-check`) y atada al commit revisado. Con `APPROVED`, `--head` es obligatorio: es el commit que probaste o leíste (`git rev-parse HEAD` en ese checkout), y si la PR recibió commits después el script se niega y te dice qué revisar. No uses `gh pr review` ni comentarios sueltos para el veredicto.
- **Bloqueos `pr.requires-seal`:** el mensaje dice el motivo (sin sello, sello de otro commit con los dos hashes, árbol cambiado o falta el bloque en el body); la salida es volver a correr `harness-ship.mjs`.

## PRs y esperas
- **Estado de PR (una sola llamada, solo lectura):** `node harness-kit/core/scripts/harness-pr-status.mjs [<pr|rama>] [--json] [--body] [--files]` — resume sello, atraso respecto de `main`, checks (OK / fallidos / pendientes), etiqueta `harness-authorized`, revisión, `merge-check` y un único «Próximo paso» (≤ 25 líneas). `--body` / `--files` agregan el cuerpo y los archivos cambiados (reemplazan `gh pr view --json body,files`).
- **Esperar CI sin polling:** `node harness-kit/core/scripts/harness-pr-status.mjs [<pr|rama>] --wait-checks [--timeout 30m]` (una sola llamada bloqueante sobre `gh pr checks --watch --interval 30`, con corte interno por `--timeout`) o `multica issue wakeup create --until-pr checks`. `gh pr checks` sin `--watch` está bloqueado (`gh.prefer-pr-checks`): usá `harness-pr-status.mjs <n>`.
- **Esperas en Multica:** solo wakeups por condición (tabla en «Wakeups: solo por condición»), nunca bucles ni reintentos.
- **Aprobación del dueño:** al enviar o descartar una review, `harness/merge-check` se reevalúa solo (workflow `Harness² Review Signal` → `Harness² Merge Check`); no hace falta relanzar el check. PRs desde un fork: ahí sí hay que relanzarlo.
- **Probar una PR ajena:** `gh pr checkout <n>` se reescribe solo (`gh.pr-checkout-detach`) a un checkout separado (HEAD sin rama), así no choca con la rama tomada por otro worktree. El equivalente manual: `node harness-kit/core/scripts/harness-pr-checkout.mjs <n>` (`git fetch origin pull/<n>/head` + `git checkout --detach FETCH_HEAD`; imprime una línea con SHA y título).
- **Apagar una regla de eficiencia del guard:** `{ "id": "<regla>", "mode": "off" }` en `harness/rules.local.json` (solo las reglas que admiten modo observe).
- **Esperas activas (`shell.polling`):** el guard bloquea `Start-Sleep`, `sleep`, `timeout /t` y `ping -n <n> 127.0.0.1` en bucles, combinados con `gh`/`multica` tras más de 1 s, o mayores a 5 s sin verificación local. Para esperar un servidor local en E2E (> 5 s), juntá la espera y la verificación (`Invoke-WebRequest`/`curl`/`Test-NetConnection`/`Get-NetTCPConnection` contra `localhost` o `127.0.0.1`) en un solo comando (permitido y registrado como `shell.wait`).

## Benchmarks sin tokens (`harness-bench.mjs`)
Antes de desplegar un cambio del guard o del gate, medilo contra datos grabados (nivel 0: sin tokens ni red). Todos los modos aceptan `--json` y `--repo <dir>`.
- **Corpus:** `node harness-kit/core/scripts/harness-bench.mjs corpus --from-events [events.jsonl] --from-transcripts <paquete-export> [--since/--until]` arma `.harness/bench/corpus.jsonl`. Los corpus reales no se commitean.
- **Replay del guard:** `replay [corpus] --out base.json` en el árbol de referencia y `replay [corpus] --baseline base.json` en el árbol con el cambio: lista bloqueos nuevos o perdidos, cambios de regla y reescrituras. `--rules-overlay reglas.json` prueba un cambio de modo sin editar; `--expect archivo.json` sale con 1 si no se cumple. Las diferencias en reglas con estado (`pr.requires-seal`, `read.oversize`…) van a `excluded`: no son regresión.
- **Simuladores:** `sim-context [events.jsonl] --cap 150000 [--floor 60000]` (ahorro estimado de cache read con ese tope de compactación) y `sim-gate [gate-runs.jsonl] --slots 3 --wait 90 --deadline 560 --scale 0,5` (corridas sin turno, cortadas por plazo, espera p50/p90).

### Benchmark de agente (`harness-bench-agent.mjs`, gasta tokens)
Antes de desplegar un arnés: `node harness-kit/core/scripts/harness-bench-agent.mjs <subcomando>`. Nada corre solo; resultados y tareas quedan en `.harness/bench/` (fuera de git). Guía: `harness-kit/core/bench/README.md`.
- **Escenarios:** `scenario-list` y `scenario-run [--scenario <nombre>] [--reps 3] [--json]` corren conductas en un sandbox sin historial, con `multica` y `gh` falsos. Reporta tasa de aprobación, llamadas, tokens y `ctx0`. Empezá con `--reps 1` y un escenario.
- **Tareas:** `task-make --commit <sha> --prompt-file <md>` → `task-verify --task <json>` (los specs ocultos fallan en el padre y pasan en el commit) → `task-run --task <json> --arm <ref> [--arm <ref>]` (con dos brazos compara por pares; el segundo es el candidato). `task-run` avisa si hay red hacia GitHub pero no la corta.
- **Ejecutor:** Claude Code sin interfaz; `--agent-cmd "<cmd>"` lo reemplaza.
- **En PPC:** `harness-probe.mjs --candidate <c.json> --probe-suite replay|scenarios|tasks [--suite-args "--reps 3"]` deja el bloque `bench` que `harness-contrast` compara contra la base.

## Carpeta de trabajo

El agente arranca en `<workdir>` y el repo vive en `<workdir>/gozster`. Nunca escribas la ruta absoluta del workdir.
- **Antigravity:** cada `run_command` abre una sesión nueva en `<workdir>` (el directorio no persiste). Anteponé `Set-Location gozster;` (ruta relativa) en cada comando que necesite el repo.
- **Claude Code:** el directorio persiste entre llamadas. Posicionate una vez en la raíz del repo (`git rev-parse --show-toplevel`) y usá rutas relativas; si un `cd`/`Set-Location` falla, el guard inyecta `remediate.cwd-lost`.
- **Temporales y entregables** (`reply.md`, `comment.md`, `final.md`): van en `./`, dentro del directorio actual, nunca en `../` (la CLI de Multica rechaza rutas fuera del directorio actual). `multica-post.mjs` borra el suyo al publicar. Lo que no debe aparecer en `git status` (cuerpo de la PR, notas) va en `./.harness/`, que git ignora.
- **Borrar temporales (`shell.rm-rf`):** `rm -rf` y `Remove-Item -Recurse -Force` están bloqueados siempre, sin excepciones por ruta. Usá `node harness-kit/core/scripts/harness-clean.mjs <ruta>... [--dry-run]` (`--list` muestra qué nombres acepta): borra temporales conocidos del repo que no tengan archivos versionados y del workdir, sin seguir enlaces, y dice por qué rechaza el resto. Trabaja siempre sobre el repo donde está instalado: parado en otro repo se niega. Los nombres propios del proyecto salen de `clean` en `harness/project.json`. En el workdir acepta solo nombres de temporales, no cualquier `.md`, `.json`, `.txt` o `.png`. Un archivo suelto se borra con `rm <archivo>`. **Nombrá tus temporales para que se puedan borrar:** en el repo, `zz-<algo>` (p. ej. `zz-notas.md`); en el workdir, `tmp-<algo>` (p. ej. `tmp-reply.md`). Cualquier otro nombre puede quedar rechazado.
- **Correr algo contra la base (`git.repo-rewire`):** `git worktree add` a mano está bloqueado. Usá `node harness-kit/core/scripts/harness-base-wt.mjs [--base main] [--copy <spec nuevo>]... -- <comando>`: crea un worktree descartable de la base, copia lo que pidas, enlaza `node_modules`, corre el comando y se limpia solo (exit del comando; 124 si pasa de 540 s). Sirve para `tsc` y `vitest`. **Límite:** si el comando invoca `next build`, `next dev`, `next start` o `playwright` (también vía `npm run build` o el gate completo), corta de inmediato con código 2: `node_modules` queda enlazado fuera de la raíz y Turbopack falla (`Could not find the Next.js package`, `ENOENT … build-manifest.json`). Para comparar contra la base con Next o E2E usá un checkout propio de la base con sus dependencias instaladas (`git clone` aparte + `npm ci`).
- **Rama mal nombrada:** `git branch -m` está bloqueado. Creá la rama nueva con `git checkout -b <tipo>/<n>-<slug>` o dejá que `harness-ship.mjs --issue <ISSUE>` la cree.

## Lectura y búsqueda

- **Rango obligatorio (archivos de más de 500 líneas):** hasta 500 líneas se leen enteros; por encima, máximo duro **300 líneas** por lectura (rango inclusivo); valor recomendado **200**.
  - **Antigravity:** usá `read_file` con `StartLine` y `EndLine` (rango inclusivo, `EndLine - StartLine + 1 <= 300`; opcional `ByteOffset`).
  - **Claude Code:** usá `Read` con `offset` y `limit` (`<= 300`; recomendado `200`) o buscá primero con `Grep`.
- **Evitar idas y vueltas (`rg ↔ lectura`):** para ubicar y editar sin leer archivos grandes enteros, buscá directamente con contexto: `rg -n -C 20 <patrón> <ruta>`.

## Claude Code

- **Tools nativos en lugar de Bash:** leé con `Read` (`offset`/`limit`), buscá con `Grep` (`-C`, `glob`, `output_mode`) y `Glob`, y editá con `Edit`. No necesitan `permissions.allow` y Multica no los deshabilita (solo lanza con `--disallowedTools AskUserQuestion`).
- **Evitar por Bash:** `cat`, `head`, `tail`, `sed -n`, `grep`/`rg` sobre archivos del repo y `sed -i`. `rg -n` queda para runtimes sin búsqueda nativa.
- **Aviso del guard (`remediate.native-read`):** si el primer tramo de un comando Bash lee o busca en archivos del repo sin pipe ni redirección, o edita con `sed -i`, el guard inyecta (una vez por sesión, sin bloquear) la sugerencia de `Read`/`Grep`/`Glob` o `Edit`. Evalúa el comando, nunca la salida.
- **Sesiones largas:** el contexto se compacta solo y el estado (rama, issue, avance) se reinyecta después de cada compactación (ver «Al empezar una tarea»). No hay que «cerrar la sesión» ni abrir una nueva. Si aparece el aviso `remediate.session-bloat` (contexto de 150 K, fuerte a 220 K; no bloquea): terminá el paso en curso, dejá el estado en `.harness/progress.md` y no abras trabajo nuevo.
- **Ventana de compactación:** `node harness-kit/core/plugins/claude-code/install.mjs --check` avisa si `autoCompactWindow` falta o supera 250000; se fija con `--compact-window 200000 [--compact-models <id>,<id>]`.

<!-- BEGIN GENERATED:HELPER_SCRIPTS -->
## Helper scripts (run via bash)

- `harness-kit/core/scripts/harness-approve.mjs`: Publishes the QA verdict on a PR in the exact form harness-merge-check counts (first line APPROVED or CHANGES_REQUESTED, pinned to the reviewed commit).
- `harness-kit/core/scripts/harness-base-wt.mjs`: Runs a command against the base branch in a throwaway read-only worktree that cleans itself up (no `git worktree add` by hand).
- `harness-kit/core/scripts/harness-bench-agent.mjs`: Agent benchmark (levels 1 and 2): measures how an agent BEHAVES under a harness before deploying it.
- `harness-kit/core/scripts/harness-bench.mjs`: harness-bench.mjs — level-0 benchmarks of the harness: deterministic, offline, no tokens.
- `harness-kit/core/scripts/harness-checklist.mjs`: Prints a phase-scoped checklist (start|pre-pr|merge) extracted from tagged sections in harness/*.md.
- `harness-kit/core/scripts/harness-claim-check.mjs`: Detects weakened tests (.skip/.only/.todo/.fixme/retries) and arbitrary sleeps in added test lines.
- `harness-kit/core/scripts/harness-clean.mjs`: Deletes known temporary paths (build output, test reports, scratch dirs) safely; the way out of the `shell.rm-rf` block.
- `harness-kit/core/scripts/harness-compose.mjs`: Evaluates probe traces, selects the winning harness and updates experience library.
- `harness-kit/core/scripts/harness-context.mjs`: Task orientation in one read-only call: branch, issue, PR, related lessons, latest migration, scope and agents.
- `harness-kit/core/scripts/harness-contrast.mjs`: Contrasts candidate harness probe reports and selects winning configuration (Harness²).
- `harness-kit/core/scripts/harness-debt-notify.mjs`: Notifies Multica webhook on lesson debt threshold (>=8).
- `harness-kit/core/scripts/harness-export.mjs`: Builds the read-only data package of a measurement window (guard events, gate runs and logs, deep-dive, GitHub PRs, orchestrator).
- `harness-kit/core/scripts/harness-gate-runner.mjs`: Runs the project gate by stages (timed, logged to a file) behind a K-slot semaphore; `--summary` reads gate-runs.jsonl.
- `harness-kit/core/scripts/harness-gate.sh`: Full gate: append-only, drift + encoding, issue lesson, project gate commands, writes .harness/complete.json.
- `harness-kit/core/scripts/harness-init.sh`: Setup in one call: git identity, deps, harness status, optional scope.
- `harness-kit/core/scripts/harness-learn.sh`: Learner: persists the issue lesson to harness/experience/<ISSUE>.jsonl (runs on the PR branch; gate and merge require it).
- `harness-kit/core/scripts/harness-merge-check.mjs`: Merge gate: PR seal == PR head, issue lesson in the PR, PPC + label for harness changes.
- `harness-kit/core/scripts/harness-pr-checkout.mjs`: Check out a pull request's head as a detached HEAD: the manual equivalent of `gh pr checkout <n>` that
- `harness-kit/core/scripts/harness-pr-status.mjs`: Read-only PR status summary (seal, behind, checks, labels, review, merge-check, next step) and single-call --wait-checks.
- `harness-kit/core/scripts/harness-probe.mjs`: Runs candidate harness probes on isolated ephemeral git branches (Harness² PPC).
- `harness-kit/core/scripts/harness-propose.mjs`: Analyzes accumulated lessons, clusters friction and proposes PPC candidate mutations (Harness²).
- `harness-kit/core/scripts/harness-render.mjs`: Harness compiler & drift checker (H-03).
- `harness-kit/core/scripts/harness-resume.mjs`: Prints where the work on this checkout stands (branch, commits, tree, progress notes, last gate, last actions) so a fresh session or another runtime can pick it up in one call.
- `harness-kit/core/scripts/harness-ship.mjs`: Opens or updates the PR in one call: lesson -> commit -> gate (seal) -> --pr-block in body -> push -> gh pr create/edit.
- `harness-kit/core/scripts/harness-stop-tests.mjs`: Stop/TaskCompleted hook (GOZS-1162): runs only the specs related to the changed code; exit 2 when they fail.
- `harness-kit/core/scripts/harness-telemetry-backup.mjs`: Backup of the repo telemetry store (`<git-common-dir>/harness/telemetry`), which lives only on this machine.
- `harness-kit/core/scripts/harness-telemetry.mjs`: Aggregates guard telemetry (<git common dir>/harness/telemetry/events.jsonl) into a summary:
<!-- END GENERATED:HELPER_SCRIPTS -->
