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
- **Antes de cerrar una sesión con trabajo a medias:** dejá `.harness/progress.md` (máximo 20 líneas: hecho, pendiente, próximo comando, bloqueos). `.harness/` no se versiona; el archivo viaja con el workdir, no con la rama.

## Multica

El CLI directo de `multica` (como lo indica el brief de Multica) es el camino normal. Los wrappers de `harness-kit/adapters/multica/scripts/` son **opcionales**: sirven cuando conviene juntar varias lecturas en una llamada (resuelven `MULTICA_CLI_PATH` o `multica` en `PATH` y nunca mezclan `stderr` con `stdout`). Las cotas de abajo valen igual con o sin wrapper.

### Leer contexto en una sola invocación (`multica-ctx.mjs`)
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

### Publicar comentario + estado + limpieza (`multica-post.mjs`)
- `node harness-kit/adapters/multica/scripts/multica-post.mjs <ISSUE> --file ./reply.md [--parent <id>] [--status <estado>] [--keep] [--json]`
  Valida UTF-8 sin BOM ni `U+FFFD` antes de invocar el CLI, publica vía `--content-file`, actualiza `--status` si se indicó, borra el archivo temporal si todo salió bien (salvo `--keep`) e imprime el id del comentario.

### Protocolo completo de Multica (reglas y disciplina)
- **Consultas acotadas:** `multica issue list --output json` exige `--limit` (≤ 15); `multica issue search` exige `--project <id>`.
- **Scan-Then-Expand (si invocas el CLI directo):** escanea raíces (`--roots-only --summary --compact --output json`) y expande solo el hilo necesario (`--thread <id> --tail 10 --compact --output json`).
- **Payloads y streams:** escribe descripciones/comentarios largos en un archivo UTF-8 sin BOM dentro del workdir (nunca `/tmp`) y pásalo con `--description-file`/`--content-file`. Jamás mezcles `2>&1` al parsear `--output json`.
- **Protección del daemon:** nunca mates `multica`/`multica.exe` por nombre (`multica.daemon-protect`); consulta `multica daemon status --output json` y termina solo tu child PID.
- **Multi-stage issues:** usa `harness-kit/core/templates/sub-issue.md.tmpl` y `--pr-auto-complete off` en `multica issue create` para evitar cierres prematuros antes de QA.
- **Disciplina de comentarios:** si un wakeup no requiere acción (acks, gracias, ecos), termina sin comentar ni @mencionar. Entrega el hand-off una sola vez (la cola nativa encola sin pérdida de tareas).
- **Estados terminales:** máximo 2 reintentos → pasar a `blocked` con evidencia. Esperas solo por wakeup condicional (`--until-pr checks`, `--until-children-done`, `--until-status`); prohibido `sleep`, polling o menciones repetidas.

## Gate intermedio (sin sello)
- `bash harness-kit/core/scripts/harness-gate.sh --quick`: corre `gate_quick` de `harness/project.json` (typecheck + `vitest --changed` contra la base). No escribe el sello: antes del PR, `harness-ship` corre el gate completo.

## Abrir o actualizar una PR
- **Una sola llamada:** `node harness-kit/core/scripts/harness-ship.mjs --lesson "<qué debe saber el próximo agente>" --title "<título>" --body-file <ruta fuera del repo> [--base <rama>] [--draft] [--issue GOZS-n]` (`--base` usa `default_base_branch` de `harness/project.json` o `main`; usar `--base main` para promociones `develop` → `main` y cambios de harness).
- Desde un checkout `agent/*` de Multica, `--issue GOZS-n` crea `<tipo>/<n>-<slug>` con `git checkout -b` (tipo y slug del `--title`); nunca `git branch -m` (`git.repo-rewire`).
- Orden fijo: valida rama `<tipo>/<n>-<slug>` y árbol limpio → se detiene si la rama está atrás de `origin/<base>` → `harness-learn.sh` + commit `docs(learn): lección <ISSUE>` → `harness-gate.sh` (lo saltea si el sello ya vale para HEAD) → agrega/reemplaza el bloque `--pr-block` en el `--body-file` → `git push -u` (nunca forzado) → `harness-gate.sh --verify` → si ya hay PR actualiza el cuerpo (`gh api -X PATCH …/pulls/<n>`, sin `read:org`), si no `gh pr create`. Imprime URL y sello.
- Si el gate falla, sale con código ≠ 0 y las últimas 40 líneas, sin push ni PR, y dice la etapa que falló y la ruta del log completo: leé ese log por rangos en vez de volver a correr el gate para ver el error. Correrlo de nuevo no duplica la lección ni el bloque.
- **Código 75 (sin turno):** «no hubo turno: reintentá más tarde, no cambies código». El gate no llegó a correr porque ya había dos en la máquina y esperó 90 s (`HARNESS_GATE_WAIT_S`). Repetí el mismo comando una vez; si vuelve a salir 75, dejá el estado en `.harness/progress.md` y cerrá la sesión.
- **Código 124 (plazo):** «se cortó por plazo, sin veredicto: reintentá, no cambies código». El gate pasó de `HARNESS_GATE_DEADLINE_S` (560 s) y no hay sello ni fallo de código. Mismo trato que el 75: un reintento y, si se repite, `.harness/progress.md` y cerrar la sesión.
- **PR duplicada:** antes del gate se detiene (código 3) si el issue ya tiene una PR abierta en otra rama. Lo normal es seguir en esa rama; `--allow-second-pr` solo cuando el issue de verdad se entrega en dos PRs.
- **Veredicto de QA:** `node harness-kit/core/scripts/harness-approve.mjs <pr> --verdict APPROVED|CHANGES_REQUESTED --body-file <ruta fuera del repo> --head <sha revisado>`. Publica la revisión con el veredicto en la primera línea (la forma que cuenta `harness-merge-check`) y atada al commit revisado. Con `APPROVED`, `--head` es obligatorio: es el commit que probaste o leíste (`git rev-parse HEAD` en ese checkout), y si la PR recibió commits después el script se niega y te dice qué revisar. No uses `gh pr review` ni comentarios sueltos para el veredicto.
- **Bloqueos `pr.requires-seal`:** el mensaje dice el motivo (sin sello, sello de otro commit con los dos hashes, árbol cambiado o falta el bloque en el body); la salida es volver a correr `harness-ship.mjs`.

## PRs y esperas
- **Estado de PR (una sola llamada, solo lectura):** `node harness-kit/core/scripts/harness-pr-status.mjs [<pr|rama>] [--json] [--body] [--files]` — resume sello, atraso respecto de `main`, checks (OK / fallidos / pendientes), etiqueta `harness-authorized`, revisión, `merge-check` y un único «Próximo paso» (≤ 25 líneas). `--body` / `--files` agregan el cuerpo y los archivos cambiados (reemplazan `gh pr view --json body,files`).
- **Esperar CI sin polling:** `node harness-kit/core/scripts/harness-pr-status.mjs [<pr|rama>] --wait-checks [--timeout 30m]` (una sola llamada bloqueante sobre `gh pr checks --watch --interval 30`, con corte interno por `--timeout`) o `multica issue wakeup create --until-pr checks`.
- **Esperas por hijos o estados en Multica:** usar `--until-children-done` o `--until-status` en lugar de bucles o reintentos.
- **Esperas activas (`shell.polling`):** el guard bloquea `Start-Sleep`, `sleep`, `timeout /t` y `ping -n <n> 127.0.0.1` en bucles, combinados con `gh`/`multica` tras más de 1 s, o mayores a 5 s sin verificación local. `Wait-Process` y `Get-CimInstance … CommandLine` son esperas encubiertas (`shell.covert-wait`): corré el trabajo en primer plano. Para esperar un servidor local en E2E (> 5 s), juntá la espera y la verificación (`Invoke-WebRequest`/`curl`/`Test-NetConnection`/`Get-NetTCPConnection` contra `localhost` o `127.0.0.1`) en un solo comando (permitido y registrado como `shell.wait`).

## Carpeta de trabajo

El agente arranca en `<workdir>` y el repo vive en `<workdir>/gozster`. Nunca escribas la ruta absoluta del workdir.
- **Antigravity:** cada `run_command` abre una sesión nueva en `<workdir>` (el directorio no persiste). Anteponé `Set-Location gozster;` (ruta relativa) en cada comando que necesite el repo.
- **Claude Code:** el directorio persiste entre llamadas. Posicionate una vez en la raíz del repo (`git rev-parse --show-toplevel`) y usá rutas relativas; si un `cd`/`Set-Location` falla, el guard inyecta `remediate.cwd-lost`.
- **Temporales y entregables** (`reply.md`, `comment.md`, `pr.md`): van en `../` (el workdir), fuera del repo.
- **Borrar temporales (`shell.rm-rf`):** `rm -rf` y `Remove-Item -Recurse -Force` están bloqueados siempre, sin excepciones por ruta. Usá `node harness-kit/core/scripts/harness-clean.mjs <ruta>... [--dry-run]` (`--list` muestra qué nombres acepta): borra temporales conocidos del repo que no tengan archivos versionados y del workdir, sin seguir enlaces, y dice por qué rechaza el resto. Trabaja siempre sobre el repo donde está instalado: parado en otro repo se niega. En el workdir acepta solo nombres de temporales, no cualquier `.md`, `.json`, `.txt` o `.png`. Un archivo suelto se borra con `rm <archivo>`.
- **Correr algo contra la base (`git.repo-rewire`):** `git worktree add` a mano está bloqueado. Usá `node harness-kit/core/scripts/harness-base-wt.mjs [--base main] [--copy <spec nuevo>]... -- <comando>`: crea un worktree descartable de la base, copia lo que pidas, enlaza `node_modules`, corre el comando y se limpia solo (exit del comando; 124 si pasa de 540 s). Sirve para `tsc` o `vitest`, no para el gate completo: el build falla con `Turbopack: Could not find the Next.js package` porque `node_modules` queda enlazado fuera del root.
- **Rama mal nombrada:** `git branch -m` está bloqueado. Creá la rama nueva con `git checkout -b <tipo>/<n>-<slug>` o dejá que `harness-ship.mjs --issue <ISSUE>` la cree.

## Lectura y búsqueda

- **Rango obligatorio (> 300 líneas):** máximo duro **300 líneas** (rango inclusivo); valor recomendado **200**.
  - **Antigravity:** usá `read_file` con `StartLine` y `EndLine` (rango inclusivo, `EndLine - StartLine + 1 <= 300`; opcional `ByteOffset`).
  - **Claude Code:** usá `Read` con `offset` y `limit` (`<= 300`; recomendado `200`) o buscá primero con `Grep`.
- **Evitar idas y vueltas (`rg ↔ lectura`):** para ubicar y editar sin leer archivos grandes enteros, buscá directamente con contexto: `rg -n -C 20 <patrón> <ruta>`.

## Claude Code

- **Tools nativos en lugar de Bash:** leé con `Read` (`offset`/`limit`), buscá con `Grep` (`-C`, `glob`, `output_mode`) y `Glob`, y editá con `Edit`. No necesitan `permissions.allow` y Multica no los deshabilita (solo lanza con `--disallowedTools AskUserQuestion`).
- **Evitar por Bash:** `cat`, `head`, `tail`, `sed -n`, `grep`/`rg` sobre archivos del repo y `sed -i`. `rg -n` queda para runtimes sin búsqueda nativa.
- **Aviso del guard (`remediate.native-read`):** si el primer tramo de un comando Bash lee o busca en archivos del repo sin pipe ni redirección, o edita con `sed -i`, el guard inyecta (una vez por sesión, sin bloquear) la sugerencia de `Read`/`Grep`/`Glob` o `Edit`. Evalúa el comando, nunca la salida.
- **Sesión grande (`remediate.session-bloat`):** al pasar 10 M de `cache_read` o 90 llamadas a herramientas el guard avisa una vez; al pasar 20 M avisa fuerte. Ahí corresponde dejar el estado en `.harness/progress.md` (máximo 20 líneas: hecho, pendiente, próximo comando, bloqueos), terminar el paso en curso y cerrar la sesión; una sesión nueva retoma con `harness-resume.mjs`. No bloquea.

<!-- BEGIN GENERATED:HELPER_SCRIPTS -->
## Helper scripts (run via bash)

- `harness-kit/core/scripts/harness-approve.mjs`: Publishes the QA verdict on a PR in the exact form harness-merge-check counts (first line APPROVED or CHANGES_REQUESTED, pinned to the reviewed commit).
- `harness-kit/core/scripts/harness-base-wt.mjs`: Runs a command against the base branch in a throwaway read-only worktree that cleans itself up (no `git worktree add` by hand).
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
- `harness-kit/core/scripts/harness-pr-status.mjs`: Read-only PR status summary (seal, behind, checks, labels, review, merge-check, next step) and single-call --wait-checks.
- `harness-kit/core/scripts/harness-probe.mjs`: Runs candidate harness probes on isolated ephemeral git branches (Harness² PPC).
- `harness-kit/core/scripts/harness-propose.mjs`: Analyzes accumulated lessons, clusters friction and proposes PPC candidate mutations (Harness²).
- `harness-kit/core/scripts/harness-render.mjs`: Harness compiler & drift checker (H-03).
- `harness-kit/core/scripts/harness-resume.mjs`: Prints where the work on this checkout stands (branch, commits, tree, progress notes, last gate, last actions) so a fresh session or another runtime can pick it up in one call.
- `harness-kit/core/scripts/harness-ship.mjs`: Opens or updates the PR in one call: lesson -> commit -> gate (seal) -> --pr-block in body -> push -> gh pr create/edit.
- `harness-kit/core/scripts/harness-stop-tests.mjs`: Stop/TaskCompleted hook (GOZS-1162): runs only the specs related to the changed code; exit 2 when they fail.
- `harness-kit/core/scripts/harness-telemetry.mjs`: Aggregates guard telemetry (<git common dir>/harness/telemetry/events.jsonl) into a summary:
<!-- END GENERATED:HELPER_SCRIPTS -->
