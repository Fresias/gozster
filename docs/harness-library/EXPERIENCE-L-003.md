# L-003 — Eficiencia, verificación mecánica y memoria del arnés (GOZS-985 / GOZS-1124)

- **Estado:** `blocked` (ventana abierta en `GOZS-1133`; medición y cierre al terminar la ventana)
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

Pendiente: se completa al cierre de la ventana.
