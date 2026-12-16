-- T-30b (roadmap de rendimiento, ADR-006, patrón P-22): RLS orientada a conjuntos — chat y alertas (conversaciones, mensajes y alertas_entrenador) (GOZS-1451).
--
-- Mismo patrón que T-30a (20261215120000): cada `private.es_entrenador_de(alumno_id)` por fila pasa a
-- `alumno_id IN (SELECT private.mis_alumnos())`, que Postgres resuelve una vez por consulta (hashed
-- SubPlan) en lugar de un EXISTS sobre perfiles por fila. El resto de cada predicado queda igual,
-- carácter por carácter: no cambia qué ve cada rol, solo cómo se calcula (lo comprueba
-- `src/__tests__/rls-conjuntos-comunicacion.spec.ts`, que compara lectura, update, delete e insert de cada rol antes y después).
-- `es_entrenador_de` no se borra: lo siguen usando las RPC que validan un alumno puntual.
-- Idempotente: CREATE OR REPLACE y ALTER POLICY.

BEGIN;

ALTER POLICY "alertas_entrenador_insert" ON public.alertas_entrenador
  WITH CHECK ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ((alumno_id = ( SELECT auth.uid() AS uid)) AND (severidad = ANY (ARRAY['BAJA'::text, 'MEDIA'::text])) AND (estado = 'PENDIENTE'::text))));

ALTER POLICY "alertas_entrenador_select" ON public.alertas_entrenador
  USING (((profesor_id = ( SELECT auth.uid() AS uid)) OR (alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "alertas_entrenador_update" ON public.alertas_entrenador
  USING ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))))))
  WITH CHECK ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))))));

ALTER POLICY "conversaciones_insert_participantes" ON public.conversaciones
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "conversaciones_select_participantes" ON public.conversaciones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (responsable_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "conversaciones_update_participantes" ON public.conversaciones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (responsable_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)))
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (responsable_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "mensajes_insert_participantes" ON public.mensajes
  WITH CHECK (((remitente_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR (c.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)))))));

ALTER POLICY "mensajes_select_participantes" ON public.mensajes
  USING ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR (c.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin))))));

ALTER POLICY "mensajes_update_participantes" ON public.mensajes
  USING ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR (c.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR (c.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin))))));

COMMIT;
