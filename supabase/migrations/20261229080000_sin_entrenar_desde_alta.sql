-- ============================================================================
-- GOZS-1570 (B5 de T08b): "Sin entrenar +7 días" cuenta desde max(última sesión, fecha de alta).
--
-- Un alumno dado de alta hace minutos que nunca entrenó contaba en el KPI del Inicio y en la marca
-- del directorio. Decisión de Gabriel (2026-12-16): los días se cuentan desde la fecha más reciente
-- entre su última sesión y su alta.
--
-- Regla única (la misma en todos los lugares):
--   GREATEST(ultimo_entreno_at, created_at) < now() - interval '7 days'
-- `perfiles.created_at` es la fecha de alta (NOT NULL; la que el directorio ya usa para «Nuevos»).
-- GREATEST ignora el NULL de "nunca entrenó", así que el `IS NULL OR ...` desaparece.
--
-- Funciones que la aplican:
--   * `obtener_kpis_negocio` → `sin_entrenar_7d_ids` (KPI del Inicio y bloque `kpis_mes` de `sync_studio`).
--   * `vista_alumnos` → filtro `sin_entrenar` y pestaña «Inactivos».
--   * `contar_alumnos` → filtro `sin_entrenar` y contador/pestaña «Inactivos».
--
-- Reescribe solo el predicado en el cuerpo vigente (mismo OID: grants, firma y SECURITY intactos).
-- Idempotente: se salta la función que ya tiene la regla; falla si el predicado viejo no aparece
-- las veces esperadas. Costo: una comparación escalar por fila en lugar de dos (sin cambios de plan).
-- ============================================================================

DO $$
DECLARE
  r record;
  v_def text;
  v_patron constant text := '([pa])\.ultimo_entreno_at IS NULL\s+OR \1\.ultimo_entreno_at < now\(\) - ';
  v_n integer;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('public.obtener_kpis_negocio(date,date)', 1),
      ('public.vista_alumnos(jsonb,integer,jsonb)', 2),
      ('public.contar_alumnos(jsonb)', 2)
    ) AS t(fn, esperadas)
  LOOP
    v_def := pg_get_functiondef(r.fn::regprocedure);
    CONTINUE WHEN v_def ~ 'GREATEST\([pa]\.ultimo_entreno_at, [pa]\.created_at\)'; -- ya aplicada

    SELECT count(*) INTO v_n FROM regexp_matches(v_def, v_patron, 'g');
    IF v_n <> r.esperadas THEN
      RAISE EXCEPTION 'GOZS-1570: % tiene % predicados de sin entrenar (esperados %)', r.fn, v_n, r.esperadas;
    END IF;

    EXECUTE regexp_replace(v_def, v_patron, 'GREATEST(\1.ultimo_entreno_at, \1.created_at) < now() - ', 'g');
  END LOOP;
END;
$$;
