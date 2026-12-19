-- OPT-16 (GOZS-1647, épica GOZS-1566, patrón P6 de ADR-006): RLS por conjuntos en clases.
--
-- 20261216160000 dejó `private.es_profesor_de_clase(clase_id)` por fila en las dos policies de
-- lectura de clases. Para el alumno y el admin se evalúa en casi todas las filas (medido-local:
-- `count(*) FROM reservas` 286 a 534 ms). Acá pasa a `clase_id IN (SELECT private.mis_clases())`,
-- que Postgres resuelve una vez por consulta.
--
-- Equivalencia: `es_profesor_de_clase(p)` = `es_admin() OR EXISTS (clases_profesores de p con
-- profesor_id = auth.uid())`. En `reservas` se separa en `clase_id IN mis_clases()` y
-- `(SELECT es_admin())`. En `feedback_clase` el admin ya entra por el primer término.
-- `mis_clases()` NO filtra por rol (escenario trampa): un ALUMNO listado en `clases_profesores`
-- sigue viendo las reservas de esa clase (decisión de Gabriel, 2026-12-19) y sigue sin ver los
-- feedbacks ajenos, porque esa rama exige `es_entrenador_o_admin()`.
--
-- `feedback_clase` usa una subconsulta escalar con `LIMIT 1` en lugar de `EXISTS`: con `EXISTS` el
-- planner arma un hashed SubPlan que recorre todas las reservas visibles en cada lectura (leer 12
-- feedbacks pasa de 108 a 389 buffers, medido-local). Con `LIMIT 1` evalúa por fila con la PK.
--
-- No toca las policies de escritura ni `private.es_profesor_de_clase(uuid)`, que siguen usando las
-- RPC que validan una clase puntual. Lo comprueba `src/__tests__/rls-conjuntos-clases-profesor.spec.ts`.
-- Idempotente: CREATE OR REPLACE y ALTER POLICY. Vuelta atrás: migración nueva con los dos
-- ALTER POLICY de 20261216160000.

BEGIN;

CREATE OR REPLACE FUNCTION private.mis_clases()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT cp.clase_id
  FROM public.clases_profesores cp
  WHERE cp.profesor_id = (SELECT auth.uid());
$$;

REVOKE ALL ON FUNCTION private.mis_clases() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.mis_clases() TO authenticated, service_role;

ALTER POLICY "reservas_select_alumno_o_entrenador" ON public.reservas
  USING (
    alumno_id = (SELECT auth.uid())
    OR alumno_id IN (SELECT private.mis_alumnos())
    OR clase_id IN (SELECT private.mis_clases())
    OR (SELECT private.es_admin())
  );

ALTER POLICY "feedback_clase_select" ON public.feedback_clase
  USING (
    (SELECT private.es_admin())
    OR COALESCE((
      SELECT true
      FROM public.reservas r
      WHERE r.id = feedback_clase.reserva_id
        AND (
          r.alumno_id = (SELECT auth.uid())
          OR (
            (SELECT private.es_entrenador_o_admin())
            AND (
              r.alumno_id IN (SELECT private.mis_alumnos())
              OR r.clase_id IN (SELECT private.mis_clases())
            )
          )
        )
      LIMIT 1
    ), false)
  );

COMMIT;
