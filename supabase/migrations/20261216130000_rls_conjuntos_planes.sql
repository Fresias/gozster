-- T-30b (roadmap de rendimiento, ADR-006, patrón P-22): RLS orientada a conjuntos — planes (planes_entrenamiento, dias_rutina, ejercicios_en_rutina y sustituciones_ejercicios) (GOZS-1451).
--
-- Mismo patrón que T-30a (20261215120000): cada `private.es_entrenador_de(alumno_id)` por fila pasa a
-- `alumno_id IN (SELECT private.mis_alumnos())`, que Postgres resuelve una vez por consulta (hashed
-- SubPlan) en lugar de un EXISTS sobre perfiles por fila. El resto de cada predicado queda igual,
-- carácter por carácter: no cambia qué ve cada rol, solo cómo se calcula (lo comprueba
-- `src/__tests__/rls-conjuntos-planes.spec.ts`, que compara lectura, update, delete e insert de cada rol antes y después).
-- `es_entrenador_de` no se borra: lo siguen usando las RPC que validan un alumno puntual.
-- Idempotente: CREATE OR REPLACE y ALTER POLICY.
--
-- `plan_compartido_conmigo(id)` queda igual: solo se evalúa en plantillas (alumno_id NULL), que son pocas.

BEGIN;

ALTER POLICY "dias_rutina_insert_entrenador" ON public.dias_rutina
  WITH CHECK ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin)))))));

ALTER POLICY "dias_rutina_select_acceso_plan" ON public.dias_rutina
  USING ((EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.alumno_id = ( SELECT auth.uid() AS uid)) OR (p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NULL) AND private.plan_compartido_conmigo(p.id)) OR ((p.alumno_id IS NOT NULL) AND (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin))))));

ALTER POLICY "dias_rutina_update_entrenador" ON public.dias_rutina
  USING ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin)))))))
  WITH CHECK ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin)))))));

ALTER POLICY "ejercicios_en_rutina_insert_entrenador" ON public.ejercicios_en_rutina
  WITH CHECK ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin)))))));

ALTER POLICY "ejercicios_en_rutina_select_acceso_plan" ON public.ejercicios_en_rutina
  USING ((EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND (((p.alumno_id = ( SELECT auth.uid() AS uid)) AND (NOT (EXISTS ( SELECT 1
           FROM public.perfiles perf
          WHERE ((perf.id = ( SELECT auth.uid() AS uid)) AND ((perf.estado_membresia = 'VENCIDA'::public.estado_membresia) OR (perf.estado_cuenta = 'BAJA_ADMINISTRATIVA'::text))))))) OR (p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NULL) AND public.plan_compartido_conmigo(p.id)) OR ((p.alumno_id IS NOT NULL) AND (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT public.es_admin() AS es_admin))))));

ALTER POLICY "ejercicios_en_rutina_update_entrenador" ON public.ejercicios_en_rutina
  USING ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin)))))))
  WITH CHECK ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin)))))));

ALTER POLICY "planes_insert_entrenador_o_admin" ON public.planes_entrenamiento
  WITH CHECK ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.es_admin() AS es_admin)) AND ((alumno_id IS NULL) OR (alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR (profesor_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.es_admin() AS es_admin))));

ALTER POLICY "planes_select_alumno_o_entrenador" ON public.planes_entrenamiento
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (profesor_id = ( SELECT auth.uid() AS uid)) OR ((alumno_id IS NULL) AND private.plan_compartido_conmigo(id)) OR ((alumno_id IS NOT NULL) AND (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "planes_update_entrenador_o_admin" ON public.planes_entrenamiento
  USING ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR (alumno_id = ( SELECT auth.uid() AS uid)) OR ((alumno_id IS NOT NULL) AND (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin))))
  WITH CHECK ((( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR (alumno_id = ( SELECT auth.uid() AS uid)) OR ((alumno_id IS NOT NULL) AND (alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))) OR ( SELECT private.es_admin() AS es_admin))));

ALTER POLICY "sustituciones_ejercicios_insert" ON public.sustituciones_ejercicios
  WITH CHECK ((( SELECT private.es_admin() AS es_admin) OR (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento pe
  WHERE ((pe.id = sustituciones_ejercicios.plan_id) AND ((pe.profesor_id = ( SELECT auth.uid() AS uid)) OR (pe.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))))))));

ALTER POLICY "sustituciones_ejercicios_select" ON public.sustituciones_ejercicios
  USING (((EXISTS ( SELECT 1
   FROM public.planes_entrenamiento pe
  WHERE ((pe.id = sustituciones_ejercicios.plan_id) AND ((pe.alumno_id = ( SELECT auth.uid() AS uid)) OR (pe.profesor_id = ( SELECT auth.uid() AS uid)) OR (pe.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin))))) OR (responsable_id = ( SELECT auth.uid() AS uid)) OR ( SELECT private.es_admin() AS es_admin)));

COMMIT;
