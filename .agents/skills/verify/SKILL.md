---
name: verify
description: Ejecuta verificación funcional reproducible (gate del proyecto, claim-check y smoke E2E selectivo) y reporta evidencia real sin suposiciones.
autotrigger: vas a cerrar un cambio y necesitás evidencia antes del PR
---

# verify

Skill agnóstica para verificar cambios con evidencia mecánica real antes de abrir o actualizar una PR.

## Reglas

- Nunca afirmar que algo pasa sin ejecutar el comando en la revisión actual (`HEAD` + árbol limpio).
- Nunca enmascarar fallos con `.skip`, `.only`, `.todo`, `retries` ni esperas arbitrarias (`sleep` / `waitForTimeout`).
- Reportar conteos, códigos de salida, capas verificadas y tiempos reales observados.

## Procedimiento

1. **Descubrir configuración del proyecto:** lee `harness/project.json` para obtener `gate`, `default_base_branch` y, si existen, `e2e_smoke_cmd` y `e2e_paths`.
2. **Evaluar alcance del diff:** inspecciona los archivos modificados contra la rama base (`git diff --name-only <base>...HEAD` y `git status -s`) para confirmar qué capas aplican:
   - Cambios en código/tests/harness → `gate` completo + `harness-claim-check.mjs`.
   - Cambios que tocan `e2e_paths` → además se ejecuta la capa selectiva `e2e-smoke` después del build.
   - Cambios fuera de `e2e_paths` → `0 s` de overhead E2E (`e2e-smoke: "skipped"`).
3. **Iteración rápida:** durante el desarrollo, ejecuta únicamente el spec afectado (`npx vitest run <ruta/al/spec.ts>`).
4. **Verificación final y sello (una sola vez):** si vas a abrir o actualizar una PR, `harness-ship.mjs` corre el gate después de commitear la lección; no lo corras antes por tu cuenta, porque el commit de la lección invalida ese sello y el gate se repite. Sin PR, commiteá todo (lección incluida) y ejecutá el gate desde la raíz del repo:

   ```bash
   bash harness-kit/core/scripts/harness-gate.sh --base origin/<base>
   ```

   El gate valida migraciones append-only, drift de `harness-render.mjs --check`, lección del issue, PPC (si toca el arnés), `harness-claim-check.mjs`, el comando `gate` y, si el diff toca `e2e_paths`, corre `e2e_smoke_cmd` sobre el build generado.
5. **Smoke E2E manual (cuando corresponda):**
   - Usa `E2E_SERVER=start` tras `npm run build` para reutilizar el build sin levantar el servidor de desarrollo en frío.
   - Si el puerto por defecto del stub entra en conflicto (por ejemplo en Windows con rangos excluidos), sobrescribe `E2E_STUB_URL=http://localhost:<puerto>` o `STUB_PORT=<puerto>`.
6. **Inspeccionar evidencia del sello:** revisa `.harness/complete.json` (`fingerprint`, `worktree_clean`, `claim_check`, `verified_layers`, `layers_ms`, `duration_ms`) y verifica que `bash harness-kit/core/scripts/harness-gate.sh --verify` devuelva `seal_valid: true`.
