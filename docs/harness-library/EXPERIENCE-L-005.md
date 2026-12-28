# L-005 — Gate a la mitad, encadenamiento por wakeups y contexto acotado (GOZS-1731 / GOZS-1732)

- **Estado:** `blocked`. La ventana no está abierta: `after.start` se registra al final de `GOZS-1732`, después del merge y de la validación en el host.
- **Hipótesis:** con las etapas de conducta de L-005 (contexto con `--compact-window`, gate nuevo, ship con reintento por wakeup, `multica-post`, reglas en `observe`) y el brief actualizado, el gate verde p50 baja de 403,6 s a ≤ 179,5 s; las sesiones con 3 o más verificaciones completas bajan de 47,1 % a ≤ 25 %; las señales `orch.plain-mention` y `orch.content-file-outside` casi desaparecen; y el cache read de `fullstack-eng` en sesiones de 10 M o más baja de 84,7 % a ≤ 60 %. Todo eso sin perder bloqueos de seguridad.
- **Línea base:** telemetría v5 del almacén del repo (`<git-common-dir>/harness/telemetry`), del 2026-12-25T21:17Z al 2026-12-28T13:46Z (64,5 h, 50 sesiones). Bases y calibración en `GOZS-1731`.
- **Metas:** [`L-005-targets.json`](./L-005-targets.json). Las aprobó Gabriel (@Fresias) el 2026-12-28 y se registran en `LEDGER.json` antes de `after.start`.
- **Almacén `~/.harness`:** se quitó de `observedByStore` por decisión de Gabriel (2026-12-28). No se usa porque 50 de sus 63 sesiones son los mismos tramos previos al checkout del almacén del repo.
- **Condición de inicio:**
  - [ ] Merge de la PR de `GOZS-1732`.
  - [ ] Reinstalación con `install.mjs --check` en código 0.
  - [ ] Validación en el host.
  - [ ] Aprobación escrita de Gabriel sobre `L-005-targets.json`.
- **Salvedades:**
  - La base es corta (2,7 días) y mezcla modelos: `fullstack-eng` y `qa-eng-high` corren en Opus 5.5; PM, `qa-eng` y UI, en Sonnet 5.5. Las metas por agente se leen por agente y modelo.
  - No hay base de bloqueos perdidos: la meta es 0 por criterio.
  - La latencia del hook por llamada no está medida.
  - El `tok` de v5 es acumulado por sesión: los tokens de una sesión salen de su último snapshot, no de la suma.
- **Benchmark (`GOZS-1731`):**
  - Nivel 1, con el control `no-cerro-antes` corregido: 2/3 contra 2/3.
  - Replay del corpus de base: 0 bloqueos perdidos y 0 nuevos, con 99,72 % de acuerdo.
  - PPC de `GOZS-1732` sobre el corpus v5 (2.649 llamadas): 0 perdidos y 0 nuevos, con 99,74 % de acuerdo.

## Resultados

Pendiente: se completa al cerrar la ventana.
