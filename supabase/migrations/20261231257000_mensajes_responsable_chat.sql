-- GOZS-1783 (revisión QA ronda 1): el responsable del chat lee y escribe sus mensajes.
--
-- Desde 20261231256000 la transferencia de un COACH solo cambia `conversaciones.responsable_id`
-- (no lo vuelve titular). `conversaciones_*_participantes` y `marcar_mensajes_leidos` ya reconocían a
-- `responsable_id`, pero las tres políticas de `mensajes` solo miraban al alumno, `mis_alumnos()`
-- (titular o apoyo) o `es_admin()`: el coach que recibía el chat veía la conversación y 0 mensajes, y
-- contestar daba 42501.
--
-- Se suma `c.responsable_id = auth.uid()` a las tres políticas, sin tocar el resto del predicado.
-- La RESTRICTIVE por org de `mensajes` (20261231248000) sigue acotando todo, y la RPC de transferencia
-- solo acepta como destino a un miembro ACTIVO de la org de la conversación. No abre `perfiles`.
-- Idempotente: ALTER POLICY.

BEGIN;

ALTER POLICY "mensajes_insert_participantes" ON public.mensajes
  WITH CHECK (((remitente_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR (c.responsable_id = ( SELECT auth.uid() AS uid)) OR (c.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin)))))));

ALTER POLICY "mensajes_select_participantes" ON public.mensajes
  USING ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR (c.responsable_id = ( SELECT auth.uid() AS uid)) OR (c.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin))))));

ALTER POLICY "mensajes_update_participantes" ON public.mensajes
  USING ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR (c.responsable_id = ( SELECT auth.uid() AS uid)) OR (c.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM public.conversaciones c
  WHERE ((c.id = mensajes.conversacion_id) AND ((c.alumno_id = ( SELECT auth.uid() AS uid)) OR (c.responsable_id = ( SELECT auth.uid() AS uid)) OR (c.alumno_id IN ( SELECT private.mis_alumnos() AS mis_alumnos)) OR ( SELECT private.es_admin() AS es_admin))))));

COMMIT;
