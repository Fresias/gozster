-- GOZS-1673 (épica GOZS-1566, patrón P6 de ADR-006): RLS por conjuntos en `auditoria_cambios`.
--
-- 20261216170000 dejó un EXISTS por entidad y por fila en `auditoria_cambios_select_staff`, y cada
-- EXISTS vuelve a pasar por la RLS de la tabla que mira. Acá cada rama pasa a
-- `entidad_id IN (SELECT private.mis_...())`, que Postgres resuelve una vez por consulta (hashed
-- SubPlan) y solo si la página trae filas de esa entidad.
--
-- Equivalencia (no cambia qué ve cada rol, solo cómo se calcula). Lo visible hoy es la condición de la
-- policy Y la RLS de la tabla mirada, porque el EXISTS corre como quien consulta. Los helpers son
-- SECURITY DEFINER, así que esa RLS tiene que quedar escrita adentro:
--   - Planes con alumno: el alumno está en mis_alumnos(). Ser autor del plan (profesor_id) no alcanza.
--   - Plantillas (alumno_id NULL): solo las propias o las compartidas conmigo, que es lo que deja ver
--     `planes_select_alumno_o_entrenador`. Devolver toda plantilla abriría las de otros entrenadores.
--   - Días y ejercicios: los de esos planes. Una entidad borrada no está en ningún conjunto.
--   - Conversaciones: mis_alumnos(). Ser responsable_id no alcanza.
--   - Contrataciones: mis_alumnos_finanzas() (exige permiso financiero), no mis_alumnos().
-- El ADMIN no entra en los conjuntos: la policy ya tiene `(SELECT private.es_admin())` al lado.
--
-- No cambia `vista_auditoria` ni ninguna otra policy. Lo comprueba `src/__tests__/rls-conjuntos-auditoria.spec.ts`.
-- Idempotente: CREATE OR REPLACE y ALTER POLICY. Vuelta atrás: migración nueva con el ALTER POLICY de
-- 20261216170000.

BEGIN;

CREATE OR REPLACE FUNCTION private.mis_contrataciones()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id
  FROM public.contrataciones c
  WHERE c.alumno_id IN (SELECT private.mis_alumnos_finanzas());
$$;

CREATE OR REPLACE FUNCTION private.mis_conversaciones()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT conv.id
  FROM public.conversaciones conv
  WHERE conv.alumno_id IN (SELECT private.mis_alumnos());
$$;

CREATE OR REPLACE FUNCTION private.mis_planes()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id
  FROM public.planes_entrenamiento p
  WHERE p.alumno_id IN (SELECT private.mis_alumnos())
     OR (p.alumno_id IS NULL AND p.profesor_id = (SELECT auth.uid()))
     OR (p.alumno_id IS NULL AND p.id IN (SELECT private.planes_compartidos_conmigo()));
$$;

CREATE OR REPLACE FUNCTION private.mis_dias_rutina()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT d.id
  FROM public.dias_rutina d
  WHERE d.plan_id IN (SELECT private.mis_planes());
$$;

CREATE OR REPLACE FUNCTION private.mis_ejercicios_en_rutina()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT er.id
  FROM public.ejercicios_en_rutina er
  WHERE er.dia_id IN (SELECT private.mis_dias_rutina());
$$;

REVOKE ALL ON FUNCTION private.mis_contrataciones() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.mis_conversaciones() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.mis_planes() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.mis_dias_rutina() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.mis_ejercicios_en_rutina() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.mis_contrataciones() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.mis_conversaciones() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.mis_planes() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.mis_dias_rutina() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.mis_ejercicios_en_rutina() TO authenticated, service_role;

ALTER POLICY "auditoria_cambios_select_staff" ON public.auditoria_cambios
  USING (
    (SELECT private.es_admin())
    OR (
      (SELECT private.es_entrenador_o_admin())
      AND (
        (entidad = 'contrataciones' AND entidad_id IN (SELECT private.mis_contrataciones()))
        OR (entidad = 'conversaciones' AND entidad_id IN (SELECT private.mis_conversaciones()))
        OR (entidad = 'planes_entrenamiento' AND entidad_id IN (SELECT private.mis_planes()))
        OR (entidad = 'dias_rutina' AND entidad_id IN (SELECT private.mis_dias_rutina()))
        OR (entidad = 'ejercicios_en_rutina' AND entidad_id IN (SELECT private.mis_ejercicios_en_rutina()))
        OR autorizado_por = (SELECT auth.uid())
        OR usuario_id = (SELECT auth.uid())
      )
    )
  );

COMMIT;
