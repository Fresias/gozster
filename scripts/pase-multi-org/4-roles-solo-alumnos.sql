-- GOZS-1835 · Pase multi-org a prod · 4) Alta de roles (SOLO si 1-precheck-prod dio
-- entrenadores_sin_gonzalo > 0). Decisión de Gabriel (2026-12-30): en prod, Gonzalo es el único
-- HEAD_COACH, Gabriel es superadmin y todos los demás son ALUMNO de GOZS.
-- El backfill (20261231247000) deja a cada ENTRENADOR como COACH; esto los pasa a ALUMNO y deja a
-- sus alumnos asignados a Gonzalo (si no, quedarían a cargo de un alumno). Idempotente: si no hay
-- COACH, no cambia nada. El espejo de rol (20261231248000) actualiza perfiles.rol y el JWT.
-- Rollback: UPDATE public.organizacion_miembros SET rol = 'COACH' WHERE perfil_id IN (<ids guardados>);
-- y restaurar profesor_asignado_id / profesor_apoyo_id con la foto 2-foto.sql previa.
BEGIN;
CREATE TEMP TABLE coaches_a_alumno ON COMMIT DROP AS
  SELECT m.perfil_id FROM public.organizacion_miembros m
   WHERE m.rol = 'COACH'
     AND m.organizacion_id = (SELECT id FROM public.organizaciones WHERE slug = 'gozs');

UPDATE public.perfiles
   SET profesor_asignado_id = 'f4819866-b758-424e-90b2-555b7887c601'
 WHERE profesor_asignado_id IN (SELECT perfil_id FROM coaches_a_alumno)
    OR (id IN (SELECT perfil_id FROM coaches_a_alumno) AND profesor_asignado_id IS NULL);
UPDATE public.perfiles
   SET profesor_apoyo_id = NULL
 WHERE profesor_apoyo_id IN (SELECT perfil_id FROM coaches_a_alumno);
UPDATE public.organizacion_miembros
   SET rol = 'ALUMNO', ve_finanzas = false
 WHERE perfil_id IN (SELECT perfil_id FROM coaches_a_alumno);

SELECT count(*) AS coaches_pasados_a_alumno FROM coaches_a_alumno;
COMMIT;
