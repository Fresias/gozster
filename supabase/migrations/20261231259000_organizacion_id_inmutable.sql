-- ============================================================================
-- GOZS-1821 (auditoría GOZS-1819, H1): organizacion_id inmutable en las tablas de negocio.
--
-- La RESTRICTIVE `<tabla>_aislamiento_org` (248000) deja pasar `alumno_id = auth.uid()` también en
-- el WITH CHECK: el alumno podía hacer `UPDATE ... SET organizacion_id = <otra org>` sobre sus
-- sesiones, series, conversaciones y molestias (datos de salud). La org de origen perdía la fila y
-- la otra la ganaba, en los dos sentidos.
--
-- Por qué un trigger y no solo el WITH CHECK: con WITH CHECK `organizacion_id = mi_organizacion()`
-- un alumno movido con mover_persona_org (mi_organizacion() ya es la org nueva) igual podía pasar
-- su historial a la org nueva. Con la org inmutable la fila queda donde se creó, con cualquier
-- org activa. Las políticas (y sus clones `_def` de 249000) no cambian: el alumno sigue leyendo y
-- editando lo suyo.
--
-- Quién puede cambiarla: sin usuario en sesión (service_role, cron, dueño de la base:
-- private.sin_usuario()) o el superadmin. Nadie del producto la reescribe hoy: la org de una
-- fila la pone private.completar_organizacion_id() al insertar.
--
-- Alcance: toda tabla de public con organizacion_id salvo organizacion_miembros (la mueve
-- mover_persona_org) y organizacion_features (su RLS propia, GOZS-1763). Es el mismo conjunto que
-- barre multi-org-aislamiento-gozs-1765.db.spec.ts; una tabla nueva con organizacion_id tiene que
-- sumar el trigger o ese spec falla.
--
-- Rollback: DROP TRIGGER organizacion_id_inmutable ON <cada tabla>;
--           DROP FUNCTION private.organizacion_id_inmutable();
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION private.organizacion_id_inmutable()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF (SELECT private.sin_usuario()) OR (SELECT private.es_superadmin()) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'La organización de una fila no se cambia (%.%)', TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = '42501';
END;
$$;
REVOKE ALL ON FUNCTION private.organizacion_id_inmutable() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  r record;
  v_n int := 0;
BEGIN
  FOR r IN
    SELECT c.relname AS tabla
    FROM pg_class c
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organizacion_id' AND NOT a.attisdropped
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
      AND c.relname NOT IN ('organizacion_miembros', 'organizacion_features')
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS organizacion_id_inmutable ON public.%I', r.tabla);
    EXECUTE format(
      'CREATE TRIGGER organizacion_id_inmutable BEFORE UPDATE OF organizacion_id ON public.%I '
      'FOR EACH ROW WHEN (OLD.organizacion_id IS DISTINCT FROM NEW.organizacion_id) '
      'EXECUTE FUNCTION private.organizacion_id_inmutable()',
      r.tabla);
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE 'GOZS-1821: tablas con organizacion_id inmutable=%', v_n;
END
$$;

COMMIT;
