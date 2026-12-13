-- T-30b (roadmap de rendimiento, ADR-006, patrón P-22): RLS orientada a conjuntos — finanzas (cobros, contrataciones, pagos y auditoria_cambios) (GOZS-1451).
--
-- Mismo patrón que T-30a (20261215120000): cada `private.es_entrenador_de(alumno_id)` por fila pasa a
-- `alumno_id IN (SELECT private.mis_alumnos())`, que Postgres resuelve una vez por consulta (hashed
-- SubPlan) en lugar de un EXISTS sobre perfiles por fila. El resto de cada predicado queda igual,
-- carácter por carácter: no cambia qué ve cada rol, solo cómo se calcula (lo comprueba
-- `src/__tests__/rls-conjuntos-finanzas.spec.ts`, que compara lectura, update, delete e insert de cada rol antes y después).
-- `es_entrenador_de` no se borra: lo siguen usando las RPC que validan un alumno puntual.
-- Idempotente: CREATE OR REPLACE y ALTER POLICY.
--
-- El acceso financiero necesita su propio conjunto: `private.mis_alumnos_finanzas()` es la regla de
-- `es_entrenador_financiero_de` (GOZS-1412) expresada como conjunto: con permiso financiero, los
-- alumnos donde soy titular o apoyo, más los alumnos del ADMIN que me tiene asignado (auxiliar). La
-- rama "soy ADMIN" de ese helper no entra en el conjunto porque toda policy que lo usaba ya tiene
-- `OR (SELECT private.es_admin())` al lado.

BEGIN;

CREATE OR REPLACE FUNCTION private.mis_alumnos_finanzas()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id
  FROM public.perfiles p
  WHERE (SELECT private.tiene_acceso_financiero())
    AND (
      p.profesor_asignado_id = (SELECT auth.uid())
      OR p.profesor_apoyo_id = (SELECT auth.uid())
      OR p.profesor_asignado_id IN (
        SELECT adm.id
        FROM public.perfiles yo
        JOIN public.perfiles adm
          ON adm.id = yo.profesor_asignado_id
         AND adm.rol = 'ADMIN'::public.rol_usuario
        WHERE yo.id = (SELECT auth.uid())
      )
    );
$$;

REVOKE ALL ON FUNCTION private.mis_alumnos_finanzas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.mis_alumnos_finanzas() TO authenticated, service_role;

ALTER POLICY "auditoria_cambios_select_staff" ON public.auditoria_cambios
  USING ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (((entidad = 'contrataciones'::text) AND (EXISTS ( SELECT 1
   FROM public.contrataciones c
  WHERE ((c.id = auditoria_cambios.entidad_id) AND (c.alumno_id IN ( SELECT private.mis_alumnos_finanzas() AS mis_alumnos_finanzas)))))) OR ((entidad = 'conversaciones'::text) AND (EXISTS ( SELECT 1
   FROM public.conversaciones conv
  WHERE ((conv.id = auditoria_cambios.entidad_id) AND (conv.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)))))) OR ((entidad = 'planes_entrenamiento'::text) AND (EXISTS ( SELECT 1
   FROM public.planes_entrenamiento p
  WHERE ((p.id = auditoria_cambios.entidad_id) AND ((p.alumno_id IS NULL) OR (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))))))) OR ((entidad = 'dias_rutina'::text) AND (EXISTS ( SELECT 1
   FROM (public.dias_rutina d
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = auditoria_cambios.entidad_id) AND ((p.alumno_id IS NULL) OR (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))))))) OR ((entidad = 'ejercicios_en_rutina'::text) AND (EXISTS ( SELECT 1
   FROM ((public.ejercicios_en_rutina er
     JOIN public.dias_rutina d ON ((d.id = er.dia_id)))
     JOIN public.planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((er.id = auditoria_cambios.entidad_id) AND ((p.alumno_id IS NULL) OR (p.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos))))))) OR (autorizado_por = ( SELECT auth.uid() AS uid)) OR (usuario_id = ( SELECT auth.uid() AS uid))))));

ALTER POLICY "cobros_insert_entrenador_o_admin" ON public.cobros
  WITH CHECK (((estado = 'PENDIENTE'::text) AND (( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos_finanzas() AS mis_alumnos_finanzas))))));

ALTER POLICY "cobros_select_alumno_o_entrenador" ON public.cobros
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos_finanzas() AS mis_alumnos_finanzas)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "contrataciones_insert_entrenador_o_admin" ON public.contrataciones
  WITH CHECK ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos_finanzas() AS mis_alumnos_finanzas)))));

ALTER POLICY "contrataciones_select_alumno_o_entrenador" ON public.contrataciones
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos_finanzas() AS mis_alumnos_finanzas)) OR ( SELECT private.es_admin() AS es_admin)));

ALTER POLICY "contrataciones_update_entrenador_o_admin" ON public.contrataciones
  USING ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos_finanzas() AS mis_alumnos_finanzas)))))
  WITH CHECK ((( SELECT private.es_admin() AS es_admin) OR (( SELECT private.es_entrenador_o_admin() AS es_entrenador_o_admin) AND (alumno_id IN ( SELECT private.mis_alumnos_finanzas() AS mis_alumnos_finanzas)))));

ALTER POLICY "pagos_select_alumno_o_entrenador" ON public.pagos
  USING (((alumno_id = ( SELECT auth.uid() AS uid)) OR (alumno_id IN ( SELECT private.mis_alumnos_finanzas() AS mis_alumnos_finanzas)) OR ( SELECT private.es_admin() AS es_admin)));

COMMIT;
