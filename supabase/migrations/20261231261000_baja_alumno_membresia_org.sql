-- ============================================================================
-- GOZS-1824 (auditoría GOZS-1819, H3; decisión de Gabriel: opción a): la baja de un alumno marca su
-- membresía de org en BAJA y sella fecha_baja, como ya hace la baja de head coach (251000).
--
-- Hoy la baja de un alumno es `perfiles.estado_cuenta = BAJA_ADMINISTRATIVA` (Studio, ADR-001) y
-- `organizacion_miembros` quedaba ACTIVO: la org lo contaba como miembro activo.
--
-- 1) private.sincronizar_baja_alumno_membresia (AFTER UPDATE OF estado_cuenta en perfiles):
--    - baja: membresía ALUMNO ACTIVO → BAJA con fecha_baja = perfiles.fecha_baja (la sella
--      fn_sellar_fecha_baja_administrativa en el BEFORE), así ambas fechas coinciden;
--    - reactivación (sale de BAJA_ADMINISTRATIVA): membresía ALUMNO BAJA → ACTIVO, fecha_baja NULL.
--    Solo rol ALUMNO: la baja de head coach va por la votación (251000/260000) y la de coach no
--    está en el alcance. DEFINER porque escribir membresías es del superadmin; toca solo la fila del
--    perfil que ya pasó la RLS y los guards de perfiles. Es función de trigger: no queda expuesta.
-- 2) Visibilidad del historial sin cambios (decisión b): private.es_coach_de y private.mis_alumnos
--    exigían la membresía ACTIVO del alumno. Con la baja en la membresía, el coach asignado de la org
--    de origen dejaría de ver al alumno de baja. Ahora aceptan la membresía del alumno en BAJA dentro
--    de la misma org; para miembros que no son alumnos sigue exigiendo ACTIVO.
-- 3) Backfill idempotente: alumnos ya de baja con la membresía todavía ACTIVO.
--
-- Rollback: DROP TRIGGER trg_perfiles_zz_sync_baja_membresia_org ON public.perfiles;
--           DROP FUNCTION private.sincronizar_baja_alumno_membresia();
--           restaurar es_coach_de (246000) y mis_alumnos (254000). El backfill no se revierte
--           (la baja del perfil es la fuente de verdad).
-- ============================================================================
BEGIN;

-- 1) Trigger perfiles.estado_cuenta → organizacion_miembros (rol ALUMNO)
CREATE OR REPLACE FUNCTION private.sincronizar_baja_alumno_membresia()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF NEW.estado_cuenta = 'BAJA_ADMINISTRATIVA' THEN
    UPDATE public.organizacion_miembros
       SET estado = 'BAJA', fecha_baja = COALESCE(NEW.fecha_baja, now())
     WHERE perfil_id = NEW.id AND rol = 'ALUMNO' AND estado = 'ACTIVO';
  ELSIF OLD.estado_cuenta = 'BAJA_ADMINISTRATIVA' THEN
    UPDATE public.organizacion_miembros
       SET estado = 'ACTIVO', fecha_baja = NULL
     WHERE perfil_id = NEW.id AND rol = 'ALUMNO' AND estado = 'BAJA';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sincronizar_baja_alumno_membresia() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_perfiles_zz_sync_baja_membresia_org ON public.perfiles;
CREATE TRIGGER trg_perfiles_zz_sync_baja_membresia_org
  AFTER UPDATE OF estado_cuenta ON public.perfiles
  FOR EACH ROW
  WHEN (NEW.estado_cuenta IS DISTINCT FROM OLD.estado_cuenta)
  EXECUTE FUNCTION private.sincronizar_baja_alumno_membresia();

-- 2) El coach asignado sigue viendo al alumno de baja de su org (mismo cuerpo, filtro de estado)
CREATE OR REPLACE FUNCTION private.es_coach_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(private.mi_rol_org() IN ('HEAD_COACH', 'COACH'), false)
     AND EXISTS (
       SELECT 1
       FROM public.perfiles a
       JOIN public.organizacion_miembros ma ON ma.perfil_id = a.id
        AND (ma.estado = 'ACTIVO' OR ma.rol = 'ALUMNO')
       WHERE a.id = p_alumno_id
         AND ma.organizacion_id = private.mi_organizacion()
         AND (a.profesor_asignado_id = (SELECT auth.uid()) OR a.profesor_apoyo_id = (SELECT auth.uid()))
     );
$$;

CREATE OR REPLACE FUNCTION private.mis_alumnos()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id
  FROM public.perfiles p
  JOIN public.organizacion_miembros m ON m.perfil_id = p.id
  WHERE (p.profesor_asignado_id = (SELECT auth.uid()) OR p.profesor_apoyo_id = (SELECT auth.uid()))
    AND m.organizacion_id = (SELECT private.mi_organizacion())
    AND (m.estado = 'ACTIVO' OR m.rol = 'ALUMNO');
$$;

-- 3) Backfill idempotente (la segunda corrida no encuentra filas)
UPDATE public.organizacion_miembros m
   SET estado = 'BAJA', fecha_baja = COALESCE(p.fecha_baja, now())
  FROM public.perfiles p
 WHERE p.id = m.perfil_id
   AND p.estado_cuenta = 'BAJA_ADMINISTRATIVA'
   AND m.rol = 'ALUMNO'
   AND m.estado = 'ACTIVO';

COMMIT;
