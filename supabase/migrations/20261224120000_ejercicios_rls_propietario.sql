-- GOZS-1521: RLS de `ejercicios` por propietario (etapa 1, sin organizaciones).
--
-- Antes: cualquier autenticado veía todos los ejercicios y cualquier entrenador editaba o borraba
-- cualquiera, incluido el catálogo global (las policies solo chequeaban el rol).
--
-- Regla:
--   * Catálogo global (`creado_por` nulo): lo ven todos; solo un admin lo crea, edita o borra.
--   * Ejercicio propio: lo ve, edita y borra solo su creador (y un admin).
--   * Además, un ejercicio propio se lee si el usuario ve una fila de `ejercicios_en_rutina` o de
--     `registro_series` que lo usa. Esos EXISTS corren con la RLS de esas tablas, así que heredan
--     quién puede ver el plan (alumno asignado, entrenadores del alumno, plantilla compartida) y
--     el historial: la rutina del alumno y su progreso siguen mostrando nombre y video.
--   * INSERT de entrenador fuerza `creado_por = auth.uid()`; UPDATE no puede transferir el
--     ejercicio a otro ni volverlo global.
--
-- Helpers fijos por request envueltos en (SELECT …) para InitPlan. Índices usados por los
-- predicados ya existen (20261123070000): ejercicios(creado_por), ejercicios_en_rutina(ejercicio_id),
-- registro_series(ejercicio_id).
-- Idempotente: DROP POLICY IF EXISTS (nombres viejos y nuevos) + CREATE POLICY.

BEGIN;

DROP POLICY IF EXISTS "ejercicios_select_autenticados" ON public.ejercicios;
DROP POLICY IF EXISTS "ejercicios_insert_entrenador_o_admin" ON public.ejercicios;
DROP POLICY IF EXISTS "ejercicios_update_entrenador_o_admin" ON public.ejercicios;
DROP POLICY IF EXISTS "ejercicios_delete_entrenador_o_admin" ON public.ejercicios;

DROP POLICY IF EXISTS "ejercicios_select_global_propio_o_en_uso" ON public.ejercicios;
CREATE POLICY "ejercicios_select_global_propio_o_en_uso"
  ON public.ejercicios
  FOR SELECT
  TO authenticated
  USING (
    creado_por IS NULL
    OR creado_por = (SELECT auth.uid())
    OR (SELECT private.es_admin())
    OR EXISTS (SELECT 1 FROM public.ejercicios_en_rutina er WHERE er.ejercicio_id = ejercicios.id)
    OR EXISTS (SELECT 1 FROM public.registro_series rs WHERE rs.ejercicio_id = ejercicios.id)
  );

DROP POLICY IF EXISTS "ejercicios_insert_propio_o_admin" ON public.ejercicios;
CREATE POLICY "ejercicios_insert_propio_o_admin"
  ON public.ejercicios
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT private.es_admin())
    OR ((SELECT private.es_entrenador_o_admin()) AND creado_por = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "ejercicios_update_propio_o_admin" ON public.ejercicios;
CREATE POLICY "ejercicios_update_propio_o_admin"
  ON public.ejercicios
  FOR UPDATE
  TO authenticated
  USING (
    (SELECT private.es_admin())
    OR ((SELECT private.es_entrenador_o_admin()) AND creado_por = (SELECT auth.uid()))
  )
  WITH CHECK (
    (SELECT private.es_admin())
    OR ((SELECT private.es_entrenador_o_admin()) AND creado_por = (SELECT auth.uid()))
  );

DROP POLICY IF EXISTS "ejercicios_delete_propio_o_admin" ON public.ejercicios;
CREATE POLICY "ejercicios_delete_propio_o_admin"
  ON public.ejercicios
  FOR DELETE
  TO authenticated
  USING (
    (SELECT private.es_admin())
    OR ((SELECT private.es_entrenador_o_admin()) AND creado_por = (SELECT auth.uid()))
  );

COMMIT;
