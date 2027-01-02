# L-006 — Gate con todos los proyectos medido por tipo, menos ruido de orquestación y contexto acotado (GOZS-1895 / GOZS-1904)

- **Estado:** `blocked` hasta `t0` y abierta desde ahí. Se cierra con la PR de cierre de L-006 (`closed_at` en `LEDGER.json`).
- **Ventana:** `t0` = 2027-01-02T01:47:22Z (`GOZS-1904`: fin del pre-checklist). Cierre previsto el 2027-01-09T01:47:22Z si hay volumen mínimo (30 sesiones claude-code y 20 corridas del gate); si no, se extiende de a un día hasta el 2027-01-16T01:47:22Z. Un cierre anticipado exige una decisión escrita de Gabriel. `after.start` está registrado en `LEDGER.json`.
- **Hipótesis:** con el gate de PR 1 y PR 2 de L-006 (`GOZS-1896`, `GOZS-1897`: tipos de gate medidos, capas con `layers_ms` y fallas de infraestructura separadas de las de código), el gate verde p50 queda en ≤ 529,8 s (calibrado con el gate completo de hoy, no con la meta de 179,5 s de L-005), la proporción de fallas de infraestructura entre los rojos baja de 48,8 % a ≤ 10 %, el cache read de `fullstack-eng` en sesiones de 10 M o más queda en ≤ 55 % y las sesiones con 3 o más verificaciones completas bajan de 23,3 % a ≤ 20 %. Todo eso sin perder bloqueos de seguridad.
- **Línea base:** ventana after de L-005, del 2026-12-29T14:31:58Z al 2027-01-01T17:56:06Z (137 sesiones claude-code y 143 corridas del gate, 61 verdes).
- **Metas:** [`L-006-targets.json`](./L-006-targets.json). Todas llevan `path` explícito contra el deep-dive, así que `harness-telemetry.mjs --deep --compare` da un número para cada una. `lost_blocks` se mide fuera de la telemetría, con el replay de `harness-bench` (`offlineMetrics`). Las aprueba Gabriel con la etiqueta `harness-authorized` en la PR de `GOZS-1904`.
- **Calibración de `gate_green_p50`:** p50 de las corridas verdes de las 2 smoke de `harness-gate.sh --all` sobre `main` post-PR 2 (`b9211f17`): 1 roja por plazo (560,8 s, con el gate de otra issue en paralelo) y 1 verde (529,8 s). Detalle en `calibration` de los targets. El gate completo corre todos los proyectos, incluido `harness` aparte con 2 workers.
- **Condición de inicio (pre-checklist de `GOZS-1904`):**
  - [x] `install.mjs --check` en código 0 en el host, antes y después de reinstalar hooks y plugins (claude-code y antigravity).
  - [x] Ningún `--every` activo en chats (el PM auditó el suyo: vacío). Wakeups de issue: 54 issues escaneadas (las abiertas y las 100 más recientes), 44 wakeups y 0 recurrentes activos. El único `continuous` (`GOZS-1732`) está deshabilitado desde el 2026-12-30.
  - [x] 2 corridas smoke de `harness-gate.sh` con `layers_ms` poblado y `rpc_timeout=false`: 560,8 s (código 124 por plazo) y 529,8 s (verde).
- **Congelamiento:** mientras la ventana esté abierta, `harness-merge-check` congela toda PR que toque `harness/`, `harness-kit/`, hooks o briefs (salvo con la etiqueta `harness-exception` de Gabriel, `Fresias` en GitHub, puesta después del último push).
- **Salvedades:**
  - El gate completo queda cerca del plazo de 560 s: con otro gate en paralelo, la parte `harness` se corta por plazo (smoke 1: código 124). Esos rojos cuentan como infraestructura (`deadline`) en `gate_infra_red_pct`.
  - La base mezcla modelos: `fullstack-eng` y `qa-eng-high` en Opus 5.5; PM, `qa-eng` y UI en Sonnet 5.5.
  - `clean.refused` y las sesiones de `pm-gozster` de 10 M o más solo se observan: no tienen meta.
