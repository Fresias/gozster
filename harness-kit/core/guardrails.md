# Límites

## Siempre
- Leé el archivo antes de editarlo, para no romper lo que no se ve en el diff.
- Cambios mínimos y acotados a la tarea (Karpathy): un diff chico se revisa y se revierte fácil.
- El gate sellado corre una vez (`harness-ship`, o `harness-gate.sh` sin PR); correrlo antes en crudo duplica minutos sin sumar evidencia.
- Un test inestable no se tapa con `sleep`/`waitForTimeout`/`retries` ni `.skip`/`.only`/`.todo`: esconde el bug (excepción: `// harness-allow: <motivo>`).

## Consultar antes
- Agregar una dependencia externa al manifiesto (Ponytail).
- Cambiar APIs públicas o esquemas fuera del alcance.
- En corridas desatendidas, preguntá al PM en un comentario y seguí con lo que no dependa de la respuesta.

## Lo hace cumplir el guard
- El guard bloquea comandos destructivos, secretos, bloatware, lecturas sin cota, cambios al arnés y PRs sin sello, con `ruleId` y acción sugerida (reglas: `git.force-push`, `fs.env-leak`, `fs.bloatware`, `read.oversize`, `fs.protected`, `pr.requires-seal`).
