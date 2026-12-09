## Resumen

Closes #

## Protocolo Selection (6 niveles)

Completar cada nivel con ✅ / ❌ y su evidencia. Definición: `harness-kit/core/templates/review-selection.md`. QA juzga los niveles 2 a 4; los niveles 1, 5 y 6 salen de `harness-merge-check` y CI. Si un nivel falla, el PR se devuelve citando el número de nivel.

| # | Nivel | Check | Evidencia | Resultado (✅/❌) | Evidencia aportada |
|---|---|---|---|---|---|
| 1 | Delivery | El PR existe, está vinculado al issue y la rama cumple `<tipo>/<n>-<slug>` (`<n>` = ID Multica `GOZS-<n>`, según `AGENTS.md`) | `harness-merge-check` / `harness-pr-status` | | |
| 2 | Conformance | Cada GIVEN/WHEN/THEN del issue tiene un test o una evidencia | Tabla AC → test | | |
| 3 | Fidelity | `git diff --stat` solo toca archivos del alcance (Karpathy); sin dependencias nuevas no aprobadas (Ponytail) | Salida de `--stat` | | |
| 4 | Internal Consistency | `render --check` limpio; types regenerados si cambió el schema; docs y ADR actualizados si cambió un contrato | Salida | | |
| 5 | Operational Fitness | Gate local verde (sello del head) y CI verde | `harness-pr-status` (sello + checks) | | |
| 6 | Finish | Sin `.skip`/`.todo`/aserciones relajadas (claim-check del sello); sello válido; comentario de cierre en el issue | `harness-merge-check` | | |
