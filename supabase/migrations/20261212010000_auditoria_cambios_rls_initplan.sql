-- GOZS-1413: «Historial de cambios» (/studio/auditoria) lento.
--
-- Medido en gozster-dev el 2026-12-11 (edge logs): GET /rest/v1/auditoria_cambios tuvo un p50 de 131 ms
-- en el upstream, contra 7–45 ms del resto de las tablas, con solo 383 filas. La misma consulta con la
-- política escrita en línea corre en 7,7 ms. El costo está en la RLS: `private.es_admin()` y
-- `private.es_entrenador_o_admin()` (SECURITY DEFINER con SET search_path) se evaluaban en cada fila.
--
-- Cambio: las dos funciones sin argumentos van envueltas en `(SELECT ...)` y el planner las resuelve
-- una sola vez por consulta (InitPlan). El predicado es el mismo que dejó 20261123160000 (con los
-- helpers en `private`, GOZS-1369): cada coach ve exactamente los mismos registros.
-- Idempotente: ALTER POLICY reemplaza la expresión.

ALTER POLICY "auditoria_cambios_select_staff" ON public.auditoria_cambios
  USING (
    (SELECT private.es_admin())
    OR (
      (SELECT private.es_entrenador_o_admin())
      AND (
        (entidad = 'contrataciones' AND EXISTS (
          SELECT 1 FROM public.contrataciones c
          WHERE c.id = auditoria_cambios.entidad_id AND private.es_entrenador_financiero_de(c.alumno_id)
        ))
        OR (entidad = 'conversaciones' AND EXISTS (
          SELECT 1 FROM public.conversaciones conv
          WHERE conv.id = auditoria_cambios.entidad_id AND private.es_entrenador_de(conv.alumno_id)
        ))
        OR (entidad = 'planes_entrenamiento' AND EXISTS (
          SELECT 1 FROM public.planes_entrenamiento p
          WHERE p.id = auditoria_cambios.entidad_id
            AND (p.alumno_id IS NULL OR private.es_entrenador_de(p.alumno_id))
        ))
        OR (entidad = 'dias_rutina' AND EXISTS (
          SELECT 1 FROM public.dias_rutina d
          JOIN public.planes_entrenamiento p ON p.id = d.plan_id
          WHERE d.id = auditoria_cambios.entidad_id
            AND (p.alumno_id IS NULL OR private.es_entrenador_de(p.alumno_id))
        ))
        OR (entidad = 'ejercicios_en_rutina' AND EXISTS (
          SELECT 1 FROM public.ejercicios_en_rutina er
          JOIN public.dias_rutina d ON d.id = er.dia_id
          JOIN public.planes_entrenamiento p ON p.id = d.plan_id
          WHERE er.id = auditoria_cambios.entidad_id
            AND (p.alumno_id IS NULL OR private.es_entrenador_de(p.alumno_id))
        ))
        OR autorizado_por = (SELECT auth.uid())
        OR usuario_id = (SELECT auth.uid())
      )
    )
  );
