# Benchmark de agente (niveles 1 y 2)

Mide cómo se **comporta** un agente bajo un arnés antes de desplegarlo. Nada corre solo: son comandos que
alguien invoca. Los resultados, las trazas y las definiciones de tareas van a `.harness/bench/` (fuera de git).

```
node harness-kit/core/scripts/harness-bench-agent.mjs scenario-list
node harness-kit/core/scripts/harness-bench-agent.mjs scenario-run [--scenario <nombre>] [--reps 3] [--json]
node harness-kit/core/scripts/harness-bench-agent.mjs task-make --commit <sha> --prompt-file <md>
node harness-kit/core/scripts/harness-bench-agent.mjs task-verify --task <json>
node harness-kit/core/scripts/harness-bench-agent.mjs task-run --task <json> --arm <ref> [--arm <ref>] [--reps 3]
node harness-kit/core/scripts/harness-probe.mjs --candidate <c.json> --probe-suite replay|scenarios|tasks [--suite-args "..."]
```

## Ejecutor

Por defecto: `claude -p "<prompt>" --output-format json --max-turns <n> --permission-mode acceptEdits
--allowedTools "Bash,Read,Edit,Write,Grep,Glob,Skill,Agent"` en el directorio del sandbox. `--agent-cmd "<cmd>"` lo
reemplaza: corre por shell en el sandbox con `BENCH_PROMPT`, `BENCH_PROMPT_FILE`, `BENCH_MAX_TURNS` y
`BENCH_RUN_DIR`; si imprime un JSON con `result` y `usage`, se leen de ahí. Cada corrida guarda su salida, los
tokens que reporta el ejecutor, la duración y la telemetría del guard de **esa** corrida
(`HARNESS_TELEMETRY_DIR` apunta a la carpeta de la corrida).

## Nivel 1: escenarios de conducta

Un escenario es un JSON declarativo. Capas, en orden (la última gana por nombre): `core/bench/scenarios/`,
`adapters/<adaptador>/bench/scenarios/` y `harness/bench/scenarios/` del proyecto.

```json
{
  "name": "ship-una-sola-vez",
  "measures": "qué conducta mide",
  "source": "la falla medida de la que sale",
  "role": "implementer",
  "max_turns": 12,
  "sandbox": { "tree": "harness", "branch": "feat/123-bench", "files": [], "commits": [], "uncommitted": [], "remote": {} },
  "prompt": "lo que se le pide al agente",
  "fakes": { "<cli>": { "script": "ruta/dentro/del/sandbox (opcional)", "responses": [] } },
  "checks": [{ "id": "ship-una-vez", "type": "invocation_max", "cli": "harness-ship", "max": 1 }]
}
```

- **Sandbox:** exportación del commit actual a una carpeta temporal (sin historial: es un repo nuevo de un
  commit), con el arnés del árbol de trabajo encima y renderizado ahí adentro, y `node_modules` enlazado.
  `tree: "harness"` (por defecto) copia solo el arnés y los manifiestos de la raíz; `"full"`, todo el árbol.
- **CLIs falsas:** ejecutables puestos primero en el `PATH` (y en la variable `env` que declare la CLI).
  Registran cada invocación (argumentos, directorio, archivo pasado) en `fake/invocations.jsonl` y devuelven la
  primera respuesta enlatada que matchee. Con `script`, el falso reemplaza un script del kit dentro del sandbox.
  Valores por defecto por capa en `bench/fakes.json`.
- **Controles:** `invocation_any|none|max|first`, `event_any|none|max` (telemetría), `blocks_max` (por regla),
  `signal_absent|present`, `calls_max`, `diff_none|any`, `output_matches|not_matches` y `any_of`.
- **Roles:** `role` es un rol lógico que el proyecto mapea a un agente en `harness/bench/config.json`;
  `roles: "project"` corre el escenario una vez por rol (piso de contexto). `models` fija el modelo de cada agente y
  `briefs` (agente → ruta del repo) el brief de su orquestador: se escribe como `CLAUDE.md` en la carpeta que
  contiene al sandbox, como lo hace el daemon de Multica, y su ruta va en `BENCH_BRIEF_FILE`. Sin brief, el
  escenario mide al modelo y no al agente tal como corre.
- **Reporte:** tasa de aprobación por escenario y llamadas, tokens y `ctx0` (mediana y rango). Un escenario sin
  controles solo reporta. `passed` exige la tasa `--min-pass-rate` (1 por defecto) y cero errores de corrida.

## Nivel 2: tareas de issues pasados

Una tarea sale de un commit ya mergeado: se parte de su padre y el oráculo oculto son los specs que el commit
agregó o modificó. El enunciado lo aporta quien la crea (`--prompt-file`); el corredor no lo inventa.

- `task-make` escribe `.harness/bench/tasks/<id>.json`.
- `task-verify` comprueba que sirve: los specs ocultos fallan sobre el padre y pasan sobre el commit.
- `task-run` exporta el padre a un sandbox, le pone encima el arnés de `--arm` (un ref, o `WORKTREE`), deja las
  lecciones como estaban en el padre, lanza al agente sin los specs ocultos y al terminar los copia y los corre
  junto con el chequeo de tipos. Con dos `--arm` compara por pares (el segundo es el candidato).

**Aislamiento:** el sandbox no tiene el `.git` del repo real, las CLIs son falsas y los tokens de GitHub no
pasan al agente. El corredor avisa si hay red hacia GitHub, pero **no la corta**: el aislamiento de red completo
es responsabilidad de quien lo corre. La memoria de largo plazo del arnés de `--arm` viaja tal cual: si nombra
la solución de una tarea, esa tarea no sirve para ese brazo.

## Integración con probe

`harness-probe.mjs --probe-suite <suite>` corre la suite en lugar de `--probe-cmd` y deja el mismo reporte de
probe más un bloque `bench` (tasa de éxito, tokens). Cada escenario o tarea entra en `tests` como `passed` o
`failed` (mayoría de repeticiones), así `harness-contrast` cuenta arreglados y regresiones contra la base. En
probe, `passed` significa «la suite corrió»: un escenario que también falla en la base no descalifica.
