---
paths:
  - "supabase/migrations/**"
---

# Migraciones de Supabase

- Solo se agregan archivos nuevos: una migración ya aplicada no se edita (`db.append-only`), porque producción ya la corrió y el cambio no le llegaría.
- La versión tiene que ser mayor que la última de `main` y que la de los PR abiertos, para que el orden de aplicación sea el mismo en todos los entornos.
- Idempotente (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP ... IF EXISTS`): se reaplica en ramas y en CI.
- Toda tabla nueva lleva RLS y sus políticas en la misma migración; sin RLS queda abierta a cualquier usuario autenticado.
- Si la tabla nueva guarda datos de usuario, sumala a `scripts/backup-restore-gozs.mjs` y a `restaurar_filas_respaldo`; si no, el respaldo la pierde.
