---
paths:
  - "supabase/migrations/**"
---

# Migraciones de Supabase

- Solo se agregan archivos nuevos: una migración que ya está en `develop` o en `main` no se edita, no se renombra y no se borra (`db.append-only`), porque dev o producción ya la corrieron y el cambio no les llegaría. Mientras exista solo en tu rama se puede corregir.
- Si una migración ya mergeada a `develop` no aplica en dev, no la toques: avisale al dueño en la issue, que decide cómo se corrige.
- La versión tiene que ser mayor que la última de `main` y que la de los PR abiertos, para que el orden de aplicación sea el mismo en todos los entornos.
- Idempotente (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP ... IF EXISTS`): se reaplica en ramas y en CI.
- Toda tabla nueva lleva RLS y sus políticas en la misma migración; sin RLS queda abierta a cualquier usuario autenticado.
- Si la tabla nueva guarda datos de usuario, sumala a `scripts/backup-restore-gozs.mjs` y a `restaurar_filas_respaldo`; si no, el respaldo la pierde.
