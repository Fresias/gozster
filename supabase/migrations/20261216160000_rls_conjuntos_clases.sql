-- T-30b (roadmap de rendimiento, ADR-006, patrón P-22): RLS orientada a conjuntos — clases (reservas y feedback_clase) (GOZS-1451).
--
-- Mismo patrón que T-30a (20261215120000): cada `private.es_entrenador_de(alumno_id)` por fila pasa a
-- `alumno_id IN (SELECT private.mis_alumnos())`, que Postgres resuelve una vez por consulta (hashed
-- SubPlan) en lugar de un EXISTS sobre perfiles por fila. El resto de cada predicado queda igual,
-- carácter por carácter: no cambia qué ve cada rol, solo cómo se calcula (lo comprueba
-- `src/__tests__/rls-conjuntos-clases.spec.ts`, que compara lectura, update, delete e insert de cada rol antes y después).
-- `es_entrenador_de` no se borra: lo siguen usando las RPC que validan un alumno puntual.
-- Idempotente: CREATE OR REPLACE y ALTER POLICY.
--
-- `es_profesor_de_clase(clase_id)` queda igual: las clases de un profesor son pocas y el benchmark no
-- lo muestra en el camino caliente.

BEGIN;

ALTER POLICY "feedback_clase_select" ON public.feedback_clase
  USING ((( SELECT private.es_admin() AS es_admin) OR (EXISTS ( SELECT 1
   FROM public.reservas r
  WHERE ((r.id = feedback_clase.reserva_id) AND ((r.alumno_id = ( SELECT auth.uid() AS uid)) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND ((r.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR private.es_profesor_de_clase(r.clase_id)))))))));

ALTER POLICY "reservas_select_alumno_o_entrenador" ON public.reservas
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR private.es_profesor_de_clase(clase_id)));

COMMIT;
