-- OPT-17 (GOZS-1648, épica GOZS-1566): RLS por conjuntos en planes (parte A1) y alcance del estado de
-- cuota (parte B). Cambia cómo se calcula, no qué ve cada rol: lo comprueban
-- `src/__tests__/rls-conjuntos-planes-compartidos.spec.ts` y `src/__tests__/rls-conjuntos-estado-cuota.spec.ts`.
--
-- A1. `planes_select_alumno_o_entrenador` llamaba a `private.plan_compartido_conmigo(id)` por cada
--     plantilla. Pasa a `id IN (SELECT private.planes_compartidos_conmigo())`, que se resuelve una vez por
--     consulta. Misma regla: solo staff (es_entrenador_o_admin) y solo filas con profesor_id = auth.uid(),
--     así un ALUMNO listado en `planes_compartidos` sigue sin ver la plantilla.
-- B.  `private.perfiles_estado_cuota_visibles()` (alcance de `v_estado_alumno`) llamaba a
--     `private.es_entrenador_financiero_de(p.id)` por cada perfil. Esa función equivale a
--     `es_admin() OR p.id IN mis_alumnos_finanzas()` (mis_alumnos_finanzas ya exige permiso financiero y
--     tiene_acceso_financiero es verdadero para el admin). Misma firma y columnas: la vista no se toca.
--
-- Fuera de esta migración (spec OPT-17, recomendación de no aplicarlas ahora): A2 (`dias_rutina` y
-- `ejercicios_en_rutina`, empeora la lectura de 1 plan y `sync_alumno`) y la policy de `ejercicios`.
-- `plan_compartido_conmigo(uuid)` no se borra: lo siguen usando las policies de días y ejercicios.
-- Idempotente: CREATE OR REPLACE y ALTER POLICY. Sin cambios de datos.

BEGIN;

-- ===================== A1: planes_entrenamiento =====================

CREATE OR REPLACE FUNCTION private.planes_compartidos_conmigo()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT pc.plan_id
  FROM public.planes_compartidos pc
  WHERE pc.profesor_id = (SELECT auth.uid())
    AND (SELECT private.es_entrenador_o_admin());
$$;

REVOKE ALL ON FUNCTION private.planes_compartidos_conmigo() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.planes_compartidos_conmigo() TO authenticated, service_role;

ALTER POLICY "planes_select_alumno_o_entrenador" ON public.planes_entrenamiento
  USING (
    alumno_id = (SELECT auth.uid())
    OR profesor_id = (SELECT auth.uid())
    OR (alumno_id IS NULL AND id IN (SELECT private.planes_compartidos_conmigo()))
    OR (alumno_id IS NOT NULL AND alumno_id IN (SELECT private.mis_alumnos()))
    OR (SELECT private.es_admin())
  );

-- ===================== B: alcance del estado de cuota =====================

CREATE OR REPLACE FUNCTION private.perfiles_estado_cuota_visibles()
RETURNS TABLE (id uuid, es_alumno boolean, profesor_asignado_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id, public.es_alumno(p.rol, p.tambien_entrena), p.profesor_asignado_id
  FROM public.perfiles p
  WHERE (SELECT auth.uid()) IS NULL
     OR p.id = (SELECT auth.uid())
     OR (SELECT private.es_admin())
     OR p.id IN (SELECT private.mis_alumnos_finanzas());
$$;

REVOKE ALL ON FUNCTION private.perfiles_estado_cuota_visibles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.perfiles_estado_cuota_visibles() TO authenticated, service_role;

COMMIT;
