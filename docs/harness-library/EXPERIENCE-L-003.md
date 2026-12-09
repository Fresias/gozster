# L-003 — Eficiencia, verificación mecánica y memoria del arnés (GOZS-985 / GOZS-1124)

- **Estado:** `completed` (cierre anticipado en `GOZS-1301`; hipótesis refutada)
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

**Cierre anticipado** (`GOZS-1301`, padre `GOZS-1300`, decisión de Gabriel): ventana medida `2026-12-07T00:00:00Z` → `2026-12-09T00:24:41Z` (2,02 días de 7). Estado final: `completed`, **hipótesis refutada**.

| Meta | L-002 | L-003 | Meta | Estado |
|---|---|---|---|---|
| harness-ship p90 | 276 s | 529 s | < 300 s | no cumplida |
| C4 total (bloqueos comparables por sesión) | 0,41 | 2,41 | ≤ 1,5 | no cumplida |
| `git.repo-rewire` | 11 | 7 | ≤ 10 | cumplida |
| `npm run lint` (tsc duplicado) | 153 | 3 | 0 | no cumplida |
| Esperas `Get-CimInstance` | 32 | 51 | ≤ 5 | no cumplida |
| Llamadas antes de 1.ª edición p50 (Antigravity) | 27 | 49,5 | ≤ 27 | no cumplida |
| TTFE p50 (Antigravity) | 292 s | 411 s | ≤ 292 s | no cumplida |

**Precaución de lectura:** la ventana no es solo Claude. Hay 22 sesiones de Antigravity/Gemini (2.325 llamadas) además de 109 de Claude Code (65 Sonnet 5.5, 44 Opus 5.5; 5.009 llamadas). El campo `model` existe recién desde 2026-12-05, así que L-001 y L-002 no se pueden separar por modelo.

### Claude Code (109 sesiones)

- **Fricción por direccionamiento:** 149 de 247 bloqueos (60 %) son `shell.native-read` (85) y `gh.prefer-pr-status` (64): reglas de estilo, no de seguridad. Explican el salto de C4.
- **Verificación apilada:** 26 de 44 sesiones con `harness-ship` corrieron además su propio gate; 22 de 42 sesiones de QA volvieron a correr el gate completo; 35 de 109 sesiones hicieron ≥ 3 verificaciones completas. `harness-ship --help` se llamó 31 veces.
- **Reglas sin uso:** wrappers `multica-ctx`/`multica-post`, 3 usos contra 611 llamadas al CLI directo. Carga de skills por la herramienta `Skill`: 0.
- **Límites que sí trabajan:** `shell.rm-rf` 15, `git.repo-rewire` 7, `git.reset-hard` 6, `git.force-push` 4, `shell.env-leak` 4, `shell.polling` 28. Se conservan.
- **Hook `Stop`:** 106 corridas, 3 bloqueos (2,8 %), mediana 21 s.

### Siguiente

L-003B: unhobbling del arnés (direccionamiento a `observe`, gate una sola vez por commit, poda de reglas sin uso) con metas nuevas declaradas antes de abrir la ventana.
