-- T-02 (roadmap de rendimiento, patrón P-20): helpers de RLS fijos por request envueltos en (SELECT …).
--
-- `private.es_admin()`, `private.es_entrenador_o_admin()` y `private.tiene_acceso_financiero()` no
-- dependen de la fila: son SECURITY DEFINER STABLE con un EXISTS sobre `perfiles` por `auth.uid()`.
-- Llamados directo en una policy, Postgres los ejecuta por cada fila evaluada; envueltos en
-- `(SELECT …)` pasan a InitPlan y se ejecutan una vez por consulta. El linter `auth_rls_initplan`
-- no lo marca porque solo mira `auth.*()`. Ya se hizo a mano para `auditoria_cambios`
-- (20261212010000, GOZS-1413); acá se completa el resto: 68 policies en 24 tablas, 115 llamadas.
--
-- El predicado de cada policy es el vigente, tal como lo devuelve `pg_get_expr` con search_path
-- vacío (por eso todos los nombres van calificados); lo único que cambia es el envoltorio. El spec
-- `src/__tests__/rls-helpers-fijos-initplan.spec.ts` compara policy por policy antes y después.
--
-- No toca los helpers que dependen de la fila (`es_entrenador_de`, `es_entrenador_financiero_de`,
-- `es_profesor_de_clase`, `plan_compartido_conmigo`): no se pueden envolver y van en T-30.
-- Medido con 500.000 series en PGlite: esta migración sola rinde entre 1,0× y 1,8× según la consulta.
-- Idempotente: ALTER POLICY reemplaza la expresión. No cambia tipos ni el esquema.

ALTER POLICY "alertas_entrenador_delete" ON public.alertas_entrenador
  USING (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND (profesor_id = ( SELECT auth.uid() AS uid)))));

ALTER POLICY "alertas_entrenador_insert" ON public.alertas_entrenador
  WITH CHECK (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_de(alumno_id)) OR ((alumno_id = ( SELECT auth.uid() AS uid)) AND (severidad = ANY (ARRAY['BAJA'::text, 'MEDIA'::text])) AND (estado = 'PENDIENTE'::text))));

ALTER POLICY "alertas_entrenador_select" ON public.alertas_entrenador
  USING (((profesor_id = ( SELECT auth.uid() AS uid)) OR (alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "alertas_entrenador_update" ON public.alertas_entrenador
  USING (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id)))))
  WITH CHECK (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id)))));

ALTER POLICY "alumno_actividades_delete_staff" ON public.alumno_actividades
  USING (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_de(alumno_id))));

ALTER POLICY "alumno_actividades_insert_staff" ON public.alumno_actividades
  WITH CHECK (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_de(alumno_id))));

ALTER POLICY "alumno_actividades_select" ON public.alumno_actividades
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "alumno_actividades_update_staff" ON public.alumno_actividades
  USING (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_de(alumno_id))))
  WITH CHECK (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_de(alumno_id))));

ALTER POLICY "alumno_cuestionario_inicial_delete" ON public.alumno_cuestionario_inicial
  USING ((SELECT private.es_admin()));

ALTER POLICY "alumno_cuestionario_inicial_insert" ON public.alumno_cuestionario_inicial
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())));

ALTER POLICY "alumno_cuestionario_inicial_select" ON public.alumno_cuestionario_inicial
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "alumno_cuestionario_inicial_update" ON public.alumno_cuestionario_inicial
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())))
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())));

ALTER POLICY "alumno_historial_dolor_delete" ON public.alumno_historial_dolor
  USING ((private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "alumno_historial_dolor_insert" ON public.alumno_historial_dolor
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "alumno_historial_dolor_select" ON public.alumno_historial_dolor
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "alumno_historial_dolor_update" ON public.alumno_historial_dolor
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())))
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "clases_fijas_select_alumno_o_staff" ON public.clases_fijas
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_entrenador_o_admin())));

ALTER POLICY "cobros_insert_entrenador_o_admin" ON public.cobros
  WITH CHECK (((estado = 'PENDIENTE'::text) AND ((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_financiero_de(alumno_id)))));

ALTER POLICY "cobros_select_alumno_o_entrenador" ON public.cobros
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_financiero_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "consentimientos_datos_select" ON public.consentimientos_datos
  USING (((user_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(user_id) OR (SELECT private.es_admin())));

ALTER POLICY "contrataciones_insert_entrenador_o_admin" ON public.contrataciones
  WITH CHECK (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_financiero_de(alumno_id))));

ALTER POLICY "contrataciones_select_alumno_o_entrenador" ON public.contrataciones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_financiero_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "contrataciones_update_entrenador_o_admin" ON public.contrataciones
  USING (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_financiero_de(alumno_id))))
  WITH CHECK (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND private.es_entrenador_financiero_de(alumno_id))));

ALTER POLICY "conversaciones_delete_solo_admin" ON public.conversaciones
  USING ((SELECT private.es_admin()));

ALTER POLICY "conversaciones_insert_participantes" ON public.conversaciones
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "conversaciones_select_participantes" ON public.conversaciones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (responsable_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "conversaciones_update_participantes" ON public.conversaciones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (responsable_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())))
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (responsable_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "dias_rutina_delete_entrenador" ON public.dias_rutina
  USING (((SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())))))));

ALTER POLICY "dias_rutina_insert_entrenador" ON public.dias_rutina
  WITH CHECK (((SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND private.es_entrenador_de(p.alumno_id)) OR (SELECT private.es_admin())))))));

ALTER POLICY "dias_rutina_select_acceso_plan" ON public.dias_rutina
  USING ((EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.alumno_id = ( SELECT auth.uid() AS uid)) OR (p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NULL) AND private.plan_compartido_conmigo(p.id)) OR ((p.alumno_id IS NOT NULL) AND private.es_entrenador_de(p.alumno_id)) OR (SELECT private.es_admin()))))));

ALTER POLICY "dias_rutina_update_entrenador" ON public.dias_rutina
  USING (((SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND private.es_entrenador_de(p.alumno_id)) OR (SELECT private.es_admin())))))))
  WITH CHECK (((SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = dias_rutina.plan_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND private.es_entrenador_de(p.alumno_id)) OR (SELECT private.es_admin())))))));

ALTER POLICY "ejercicios_delete_entrenador_o_admin" ON public.ejercicios
  USING ((SELECT private.es_entrenador_o_admin()));

ALTER POLICY "ejercicios_insert_entrenador_o_admin" ON public.ejercicios
  WITH CHECK ((SELECT private.es_entrenador_o_admin()));

ALTER POLICY "ejercicios_update_entrenador_o_admin" ON public.ejercicios
  USING ((SELECT private.es_entrenador_o_admin()))
  WITH CHECK ((SELECT private.es_entrenador_o_admin()));

ALTER POLICY "ejercicios_en_rutina_delete_entrenador" ON public.ejercicios_en_rutina
  USING (((SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())))))));

ALTER POLICY "ejercicios_en_rutina_insert_entrenador" ON public.ejercicios_en_rutina
  WITH CHECK (((SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND private.es_entrenador_de(p.alumno_id)) OR (SELECT private.es_admin())))))));

ALTER POLICY "ejercicios_en_rutina_select_acceso_plan" ON public.ejercicios_en_rutina
  USING ((EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND (((p.alumno_id = ( SELECT auth.uid() AS uid)) AND (NOT (EXISTS ( SELECT 1
           FROM public.perfiles perf
          WHERE ((perf.id = ( SELECT auth.uid() AS uid)) AND ((perf.estado_membresia = 'VENCIDA'::public.estado_membresia) OR (perf.estado_cuenta = 'BAJA_ADMINISTRATIVA'::text))))))) OR (p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NULL) AND public.plan_compartido_conmigo(p.id)) OR ((p.alumno_id IS NOT NULL) AND public.es_entrenador_de(p.alumno_id)) OR (SELECT public.es_admin()))))));

ALTER POLICY "ejercicios_en_rutina_update_entrenador" ON public.ejercicios_en_rutina
  USING (((SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND private.es_entrenador_de(p.alumno_id)) OR (SELECT private.es_admin())))))))
  WITH CHECK (((SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR ((p.alumno_id IS NOT NULL) AND private.es_entrenador_de(p.alumno_id)) OR (SELECT private.es_admin())))))));

ALTER POLICY "errores_app_select_staff" ON public.errores_app
  USING (((SELECT private.es_admin()) OR ((SELECT private.es_entrenador_o_admin()) AND ((usuario_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(usuario_id)))));

ALTER POLICY "feedback_clase_select" ON public.feedback_clase
  USING (((SELECT private.es_admin()) OR (EXISTS ( SELECT 1
   FROM public.reservas r
  WHERE ((r.id = feedback_clase.reserva_id) AND ((r.alumno_id = ( SELECT auth.uid() AS uid)) OR ((SELECT private.es_entrenador_o_admin()) AND (private.es_entrenador_de(r.alumno_id) OR private.es_profesor_de_clase(r.clase_id)))))))));

ALTER POLICY "logros_racha_select_alumno_o_entrenador" ON public.logros_racha
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "mensajes_delete_autor_o_admin" ON public.mensajes
  USING (((remitente_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())));

ALTER POLICY "mensajes_insert_participantes" ON public.mensajes
  WITH CHECK (((remitente_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(c.alumno_id) OR (SELECT private.es_admin())))))));

ALTER POLICY "mensajes_select_participantes" ON public.mensajes
  USING ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(c.alumno_id) OR (SELECT private.es_admin()))))));

ALTER POLICY "mensajes_update_participantes" ON public.mensajes
  USING ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(c.alumno_id) OR (SELECT private.es_admin()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(c.alumno_id) OR (SELECT private.es_admin()))))));

ALTER POLICY "pagos_select_alumno_o_entrenador" ON public.pagos
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_financiero_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "perfiles_delete_solo_admin" ON public.perfiles
  USING ((SELECT private.es_admin()));

ALTER POLICY "perfiles_insert_propio_o_admin" ON public.perfiles
  WITH CHECK (((( SELECT auth.uid() AS uid) = id) OR (SELECT private.es_admin())));

ALTER POLICY "perfiles_select_propio_o_entrenador" ON public.perfiles
  USING (((( SELECT auth.uid() AS uid) = id) OR (profesor_asignado_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(id) OR (SELECT private.es_admin())));

ALTER POLICY "perfiles_update_propio_o_entrenador" ON public.perfiles
  USING (((( SELECT auth.uid() AS uid) = id) OR ((profesor_asignado_id = ( SELECT auth.uid() AS uid)) AND (SELECT private.es_entrenador_o_admin())) OR (private.es_entrenador_de(id) AND (SELECT private.es_entrenador_o_admin())) OR (SELECT private.es_admin())))
  WITH CHECK (((( SELECT auth.uid() AS uid) = id) OR ((profesor_asignado_id = ( SELECT auth.uid() AS uid)) AND (SELECT private.es_entrenador_o_admin())) OR (private.es_entrenador_de(id) AND (SELECT private.es_entrenador_o_admin())) OR (SELECT private.es_admin())));

ALTER POLICY "planes_compartidos_delete_autor" ON public.planes_compartidos
  USING (((SELECT private.es_admin()) OR (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = planes_compartidos.plan_id) AND (p.profesor_id = ( SELECT auth.uid() AS uid)))))));

ALTER POLICY "planes_compartidos_insert_autor" ON public.planes_compartidos
  WITH CHECK (((compartido_por = ( SELECT auth.uid() AS uid)) AND (SELECT private.es_entrenador_o_admin()) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = planes_compartidos.plan_id) AND (p.alumno_id IS NULL) AND ((p.profesor_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())))))));

ALTER POLICY "planes_compartidos_select" ON public.planes_compartidos
  USING (((profesor_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin()) OR (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = planes_compartidos.plan_id) AND (p.profesor_id = ( SELECT auth.uid() AS uid)))))));

ALTER POLICY "planes_delete_entrenador_o_admin" ON public.planes_entrenamiento
  USING (((SELECT private.es_entrenador_o_admin()) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin()))));

ALTER POLICY "planes_insert_entrenador_o_admin" ON public.planes_entrenamiento
  WITH CHECK (((SELECT private.es_entrenador_o_admin()) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())) AND ((alumno_id IS NULL) OR (alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (profesor_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin()))));

ALTER POLICY "planes_select_alumno_o_entrenador" ON public.planes_entrenamiento
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (profesor_id = ( SELECT auth.uid() AS uid)) OR ((alumno_id IS NULL) AND private.plan_compartido_conmigo(id)) OR ((alumno_id IS NOT NULL) AND private.es_entrenador_de(alumno_id)) OR (SELECT private.es_admin())));

ALTER POLICY "planes_update_entrenador_o_admin" ON public.planes_entrenamiento
  USING (((SELECT private.es_entrenador_o_admin()) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR (alumno_id = ( SELECT auth.uid() AS uid)) OR ((alumno_id IS NOT NULL) AND private.es_entrenador_de(alumno_id)) OR (SELECT private.es_admin()))))
  WITH CHECK (((SELECT private.es_entrenador_o_admin()) AND ((profesor_id = ( SELECT auth.uid() AS uid)) OR (alumno_id = ( SELECT auth.uid() AS uid)) OR ((alumno_id IS NOT NULL) AND private.es_entrenador_de(alumno_id)) OR (SELECT private.es_admin()))));

ALTER POLICY "planes_membresia_precios_insert_admin" ON public.planes_membresia_precios
  WITH CHECK ((SELECT private.es_admin()));

ALTER POLICY "registro_series_delete_propio_alumno" ON public.registro_series
  USING ((EXISTS ( SELECT 1
   FROM public.registro_sesiones s
  WHERE ((s.id = registro_series.sesion_id) AND ((s.alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin()))))));

ALTER POLICY "registro_series_insert_propio_alumno" ON public.registro_series
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.registro_sesiones s
  WHERE ((s.id = registro_series.sesion_id) AND ((s.alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin()))))));

ALTER POLICY "registro_series_select_alumno_o_entrenador" ON public.registro_series
  USING ((EXISTS ( SELECT 1
   FROM public.registro_sesiones s
  WHERE ((s.id = registro_series.sesion_id) AND ((s.alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(s.alumno_id) OR (SELECT private.es_admin()))))));

ALTER POLICY "registro_series_update_propio_alumno" ON public.registro_series
  USING ((EXISTS ( SELECT 1
   FROM public.registro_sesiones s
  WHERE ((s.id = registro_series.sesion_id) AND ((s.alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin()))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.registro_sesiones s
  WHERE ((s.id = registro_series.sesion_id) AND ((s.alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin()))))));

ALTER POLICY "registro_sesiones_delete_propio_alumno" ON public.registro_sesiones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())));

ALTER POLICY "registro_sesiones_insert_propio_alumno" ON public.registro_sesiones
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())));

ALTER POLICY "registro_sesiones_select_alumno_o_entrenador" ON public.registro_sesiones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(alumno_id) OR (SELECT private.es_admin())));

ALTER POLICY "registro_sesiones_update_propio_alumno" ON public.registro_sesiones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())))
  WITH CHECK (((alumno_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())));

ALTER POLICY "sustituciones_ejercicios_insert" ON public.sustituciones_ejercicios
  WITH CHECK (((SELECT private.es_admin()) OR (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento pe
  WHERE ((pe.id = sustituciones_ejercicios.plan_id) AND ((pe.profesor_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(pe.alumno_id)))))));

ALTER POLICY "sustituciones_ejercicios_select" ON public.sustituciones_ejercicios
  USING (((EXISTS ( SELECT 1
   FROM public.planes_entrenamiento pe
  WHERE ((pe.id = sustituciones_ejercicios.plan_id) AND ((pe.alumno_id = ( SELECT auth.uid() AS uid)) OR (pe.profesor_id = ( SELECT auth.uid() AS uid)) OR private.es_entrenador_de(pe.alumno_id) OR (SELECT private.es_admin()))))) OR (responsable_id = ( SELECT auth.uid() AS uid)) OR (SELECT private.es_admin())));
