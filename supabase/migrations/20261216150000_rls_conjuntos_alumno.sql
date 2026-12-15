-- T-30b (roadmap de rendimiento, ADR-006, patrón P-22): RLS orientada a conjuntos — datos del alumno (actividades, cuestionario, historial de dolor, consentimientos, errores, rachas y UPDATE de perfiles) (GOZS-1451).
--
-- Mismo patrón que T-30a (20261215120000): cada `private.es_entrenador_de(alumno_id)` por fila pasa a
-- `alumno_id IN (SELECT private.mis_alumnos())`, que Postgres resuelve una vez por consulta (hashed
-- SubPlan) en lugar de un EXISTS sobre perfiles por fila. El resto de cada predicado queda igual,
-- carácter por carácter: no cambia qué ve cada rol, solo cómo se calcula (lo comprueba
-- `src/__tests__/rls-conjuntos-alumno.spec.ts`, que compara lectura, update, delete e insert de cada rol antes y después).
-- `es_entrenador_de` no se borra: lo siguen usando las RPC que validan un alumno puntual.
-- Idempotente: CREATE OR REPLACE y ALTER POLICY.
--
-- En perfiles la fila ES el alumno: `es_entrenador_de(id)` equivale a comparar sus dos columnas de
-- entrenador, sin función ni subconsulta (como el SELECT de T-30a).

BEGIN;

ALTER POLICY "alumno_actividades_delete_staff" ON public.alumno_actividades
  USING ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)))));

ALTER POLICY "alumno_actividades_insert_staff" ON public.alumno_actividades
  WITH CHECK ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)))));

ALTER POLICY "alumno_actividades_select" ON public.alumno_actividades
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "alumno_actividades_update_staff" ON public.alumno_actividades
  USING ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)))))
  WITH CHECK ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)))));

ALTER POLICY "alumno_cuestionario_inicial_select" ON public.alumno_cuestionario_inicial
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "alumno_historial_dolor_delete" ON public.alumno_historial_dolor
  USING (((alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "alumno_historial_dolor_insert" ON public.alumno_historial_dolor
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "alumno_historial_dolor_select" ON public.alumno_historial_dolor
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "alumno_historial_dolor_update" ON public.alumno_historial_dolor
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)))
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "consentimientos_datos_select" ON public.consentimientos_datos
  USING (((user_id = ( SELECT auth.uid() AS uid)) OR (user_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "errores_app_select_staff" ON public.errores_app
  USING ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND ((usuario_id = ( SELECT auth.uid() AS uid)) OR (usuario_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))))));

ALTER POLICY "logros_racha_select_alumno_o_entrenador" ON public.logros_racha
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "perfiles_update_propio_o_entrenador" ON public.perfiles
  USING (((( SELECT auth.uid() AS uid) = id) OR ((profesor_asignado_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin)) OR (((profesor_asignado_id = ( SELECT auth.uid() AS uid)) OR (profesor_apoyo_id = ( SELECT auth.uid() AS uid))) AND ( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin)) OR ( SELECT private.es_admin() AS es_admin)))
  WITH CHECK (((( SELECT auth.uid() AS uid) = id) OR ((profesor_asignado_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin)) OR (((profesor_asignado_id = ( SELECT auth.uid() AS uid)) OR (profesor_apoyo_id = ( SELECT auth.uid() AS uid))) AND ( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin)) OR ( SELECT private.es_admin() AS es_admin)));

COMMIT;
