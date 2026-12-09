# L-003 — Eficiencia, verificación mecánica y memoria del arnés (GOZS-985 / GOZS-1124)

- **Estado:** `completed` (abierta en `GOZS-1133`; cerrada antes de tiempo en `GOZS-1301` el `2026-12-09T00:24:41Z`)
- **Épicas:** `GOZS-985` (implementación, 27 sub-issues) y `GOZS-1124` (arreglos profundos antes de la ventana)
- **Hipótesis:** con el arnés de L-003 el gate baja a p90 < 300 s y la fricción del guard queda acotada (C4 total ≤ 1,5; C4 núcleo ≤ 0,40) sin empeorar cbfe ni TTFE de Antigravity respecto de L-002.
- **Ventana:** `2026-12-07T00:00:00Z` → `2026-12-14T00:00:00Z` (7 días corridos). Instaladores `claude-code` y `antigravity` reinstalados desde `main` (`f76d6ac4`) con `--check` en código 0 en `DESKTOP-S4P202B`.
- **Congelamiento:** `harness/`, `harness-kit/`, hooks y briefs, impuesto por `harness-merge-check` (`GOZS-1138`). Excepciones solo de seguridad, con label `harness-exception` y línea `exception:` en el PR; se copian al `caveat` de `LEDGER.json` al cierre.
- **Metas:** [`L-003-targets.json`](./L-003-targets.json), aprobadas por Gabriel en `GOZS-1146` (propuesta `GOZS-1150`, confirmada en `GOZS-1169`).
- **Cambios de modelo:** permitidos; cada uno se registra en `GOZS-1163` y el reporte separa por runtime y modelo.

## Comandos de medición

```bash
node harness-kit/core/scripts/harness-telemetry.mjs --since 2026-12-07T00:00:00Z --until 2026-12-14T00:00:00Z --idle-min 15 --min-schema 3 --json
node harness-kit/core/scripts/harness-telemetry.mjs --deep --since 2026-12-07T00:00:00Z --until 2026-12-14T00:00:00Z --idle-min 15 --min-schema 3 \
  --compare <l002-deep-dive.json> --targets docs/harness-library/L-003-targets.json
```

`c4_core`, el proxy de tokens y la recuperación de reglas promovidas (`offlineBaselines`) se calculan al cierre con los scripts adjuntos en `GOZS-1150` (`c4-core.mjs`, `points456.mjs`).

## Resultados

**Cierre anticipado** (`GOZS-1301`, decisión de Gabriel en `GOZS-1300`). Ventana medida `2026-12-07T00:00:00Z` → `2026-12-09T00:24:41Z`: 2,02 de 7 días. Las cifras son parciales y se comparan contra L-002 (5,45 días), regenerado con el mismo agregador y `--min-schema 3`. 131 sesiones, 7.351 acciones, 14.453 eventos. Respaldo de `events.jsonl`: sha256 `54c38267…8397938`.

**Veredicto: hipótesis refutada.** Las dos metas principales fallan con margen amplio.

### Metas (todas las sesiones)

| métrica | L-002 | L-003 | meta | estado |
|---|---|---|---|---|
| `harness-ship` p90 | 276 s | 529 s | < 300 s | no cumplida |
| C4 total (bloqueos comparables / sesión) | 0,41 | 2,41 | ≤ 1,5 | no cumplida |
| C4 núcleo (sin las 4 reglas de direccionamiento) | 0,41 | 0,81 | ≤ 0,40 | no cumplida |
| `git.repo-rewire` | 11 | 7 | ≤ 10 | cumplida |
| `npm run lint` (tsc duplicado) | 153 | 3 | 0 | no cumplida (casi) |
| Esperas `Get-CimInstance` | 32 | 51 | ≤ 5 | no cumplida |

C4 núcleo = (316 − 210) / 131. Las 210 son `shell.native-read` 85, `gh.prefer-pr-status` 81, `multica.prefer-ctx` 39 y `multica.agent-list` 5: dos tercios de los bloqueos comparables vienen de reglas que solo redirigen a otra herramienta.

El gate sellado en sí no es el problema: 26 sellos dan p90 de 243 s, y la capa `gate` es el 98 % del tiempo. El p90 de ship sube porque el gate se apila: 179 llamadas a `harness-ship` en 49 sesiones (p50 3 por sesión), y QA vuelve a correr el gate completo.

### Por runtime

| runtime | sesiones | llamadas p50 | llamadas antes de 1.ª edición p50 | TTFE p50 | C4 | C4 núcleo |
|---|---|---|---|---|---|---|
| claude-code | 109 | 28 (L-002: 24) | 17 (10) | 5,2 min (1,8) | 2,00 | 0,60 |
| antigravity | 22 | 96 (53) | 49,5 (27) | 6,9 min (4,9) | 4,45 | 1,86 |

- **claude-code:** 247 bloqueos; `shell.native-read` (85) y `gh.prefer-pr-status` (64) son el 60 %. Lectura nativa (`Read`/`Grep`/`Glob`) 77 % frente a 34 % en L-002: la regla cambió el hábito, pero a costo de un bloqueo por sesión.
- **antigravity:** muestra chica (22 sesiones) y con más varianza. Las metas obligatorias de cbfe (≤ 27) y TTFE (≤ 4,87 min) fallan. `multica.prefer-ctx` (39) y `guard.circuit-breaker` (17) dominan.

### Por modelo

El campo de modelo en la telemetría existe **solo desde 2026-12-05**: L-002 no tiene desglose por modelo y esta tabla no tiene contra qué compararse.

| runtime | modelo | sesiones | acciones / sesión | bloqueos / sesión |
|---|---|---|---|---|
| claude-code | claude-opus-5-5 | 44 | 69,3 | 2,8 |
| claude-code | claude-sonnet-5-5 | 65 | 30,4 | 1,9 |
| antigravity | gemini-4-neon-xhigh | 13 | 111,3 | 3,3 |
| antigravity | gemini-4-neon-high | 9 | 97,6 | 6,1 |

### Excepciones en ventana

Con `harness-exception`: #939 (`GOZS-1271`, merge-check conserva aprobaciones con merges de la base) y #961 (`GOZS-1294`, riesgo alto para `src/(middleware|proxy).ts`). Copiadas al `caveat` de `LEDGER.json`.

### Qué sigue

L-003B (`GOZS-1300`): las reglas de direccionamiento pasan a `observe`, ship reutiliza el sello vigente en lugar de correr otra vez el gate, y las metas se declaran antes de abrir la ventana. Los límites que sí frenan acciones peligrosas (`rm -rf` 19, `reset --hard` 6, `force-push` 4, polling 28) se quedan.
