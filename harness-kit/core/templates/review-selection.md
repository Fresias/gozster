# Protocolo Selection de 6 niveles

Cada nivel es un check binario con evidencia. QA juzga los niveles 2 a 4. Los niveles 1, 5 y 6 los verifica la máquina: `harness-merge-check` (rama `<tipo>/<n>-<slug>`, lección del issue y sello del head con claim-check) y los checks requeridos de CI; QA solo los marca citando esa salida y no vuelve a correr el gate si el sello vale para el head y CI está en verde. El PM confirma los 6 antes del merge.

| # | Nivel | Check | Evidencia | Resultado (✅/❌) | Evidencia aportada |
|---|---|---|---|---|---|
| 1 | Delivery | El PR existe, está vinculado al issue y la rama cumple `<tipo>/<n>-<slug>` (`<n>` = ID Multica `GOZS-<n>`, según `AGENTS.md`) | `harness-merge-check` / `harness-pr-status` | | |
| 2 | Conformance | Cada GIVEN/WHEN/THEN del issue tiene un test o una evidencia | Tabla AC → test | | |
| 3 | Fidelity | `git diff --stat` solo toca archivos del alcance (Karpathy); sin dependencias nuevas no aprobadas (Ponytail) | Salida de `--stat` | | |
| 4 | Internal Consistency | `render --check` limpio; types regenerados si cambió el schema; docs y ADR actualizados si cambió un contrato | Salida | | |
| 5 | Operational Fitness | Gate local verde (sello del head) y CI verde | `harness-pr-status` (sello + checks) | | |
| 6 | Finish | Sin `.skip`/`.todo`/aserciones relajadas (claim-check del sello); sello válido; comentario de cierre en el issue | `harness-merge-check` | | |

Si un nivel falla, el PR se devuelve citando el número de nivel.
