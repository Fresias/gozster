-- ============================================================================
-- GOZS-1522 · Borrar los ejercicios creados por usuarios (creado_por no nulo)
--
-- Lo arma y lo corre scripts/limpiar-ejercicios-propios.mjs dentro de UNA transacción:
--   BEGIN; <este archivo> COMMIT|ROLLBACK;
-- El dry-run es la misma corrida terminada en ROLLBACK: la base queda igual y el reporte dice qué
-- se haría con cada ejercicio propio.
--
-- Decisión de Gabriel (2026-12-14): lo de la biblioteca queda y lo creado por una persona se borra,
-- sin reemplazos por el catálogo.
-- - borrar: se saca de las rutinas que lo usan (ejercicios_en_rutina), se cierran los huecos de
--   `orden` del día, una superserie que queda con un solo ejercicio pasa a ejercicio normal (misma
--   regla que guardar_rutina, GOZS-315) y después se borra el ejercicio.
-- - conservar: lo referencia historial (series, sustituciones, dolor, ranking, alertas...). No se
--   pierde historial: se reporta y la corrida sigue con el resto.
-- Las FK se descubren en pg_catalog. Las tablas que describen al ejercicio en sí (alternativas,
-- relaciones) o son derivadas (marcas) no cuentan como uso: se van por ON DELETE CASCADE.
-- Rutinas y días tocados llevan updated_at = now() para que los clientes vean el cambio.
-- Idempotente: la segunda corrida ya no encuentra ejercicios para borrar.
-- ============================================================================

CREATE TEMP TABLE le_reporte (orden int NOT NULL, seccion text NOT NULL, detalle text NOT NULL, clave text NOT NULL DEFAULT '') ON COMMIT DROP;

CREATE OR REPLACE FUNCTION pg_temp.le_mask(p_email text, p_id uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN nullif(btrim(p_email), '') IS NULL THEN '(' || left(p_id::text, 8) || ')'
    ELSE left(split_part(lower(btrim(p_email)), '@', 1), 2) || '***@' || split_part(lower(btrim(p_email)), '@', 2)
  END
$$;

-- ---------------------------------------------------------------------------
-- 1) Columnas que referencian a public.ejercicios y uso de cada propio como historial
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE le_fk ON COMMIT DROP AS
SELECT format('%I.%I', n.nspname, cl.relname) AS tabla,
       a.attname::text AS columna
FROM pg_constraint c
JOIN pg_class cl ON cl.oid = c.conrelid
JOIN pg_namespace n ON n.oid = cl.relnamespace
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f' AND c.confrelid = 'public.ejercicios'::regclass AND cardinality(c.conkey) = 1
  AND format('%I.%I', n.nspname, cl.relname) NOT IN (
    'public.ejercicios_en_rutina',
    'public.ejercicios_alternativas', 'public.ejercicios_relaciones', 'private.marcas_alumno_ejercicio');

CREATE TEMP TABLE le_historial (ejercicio_id uuid NOT NULL, tabla text NOT NULL, n bigint NOT NULL) ON COMMIT DROP;
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT * FROM le_fk ORDER BY tabla, columna LOOP
    EXECUTE format(
      'INSERT INTO le_historial SELECT t.%1$I, %2$L, count(*) FROM %3$s t
        WHERE t.%1$I IN (SELECT id FROM public.ejercicios WHERE creado_por IS NOT NULL) GROUP BY t.%1$I',
      f.columna, f.tabla || '.' || f.columna, f.tabla);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2) Ejercicios propios, rutinas de las que salen y decisión
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE le_propio ON COMMIT DROP AS
SELECT e.id,
       e.nombre,
       pg_temp.le_mask(p.email, e.creado_por) AS creador_mask,
       (SELECT string_agg(h.tabla || ' ' || h.n, ', ' ORDER BY h.tabla) FROM le_historial h WHERE h.ejercicio_id = e.id) AS historial
FROM public.ejercicios e
LEFT JOIN public.perfiles p ON p.id = e.creado_por
WHERE e.creado_por IS NOT NULL;

ALTER TABLE le_propio ADD COLUMN decision text;
UPDATE le_propio SET decision = CASE WHEN historial IS NULL THEN 'borrar' ELSE 'conservar' END;

CREATE TEMP TABLE le_rutina ON COMMIT DROP AS
SELECT DISTINCT er.ejercicio_id, pl.id AS plan_id,
       pl.nombre || ' (' || CASE WHEN pl.alumno_id IS NULL THEN 'plantilla'
                                 ELSE 'alumno ' || pg_temp.le_mask(al.email, pl.alumno_id) END || ')' AS etiqueta
FROM public.ejercicios_en_rutina er
JOIN le_propio lp ON lp.id = er.ejercicio_id
JOIN public.dias_rutina d ON d.id = er.dia_id
JOIN public.planes_entrenamiento pl ON pl.id = d.plan_id
LEFT JOIN public.perfiles al ON al.id = pl.alumno_id;

INSERT INTO le_reporte (orden, seccion, detalle, clave)
SELECT 2, upper(p.decision),
       p.nombre || ' · ' || p.creador_mask ||
       CASE WHEN p.decision = 'conservar' THEN ' · tiene historial: ' || p.historial ELSE '' END ||
       ' · sale de ' || (SELECT count(*) FROM le_rutina r WHERE r.ejercicio_id = p.id) || ' rutinas' ||
       coalesce(': ' || (SELECT string_agg(r.etiqueta, '; ' ORDER BY r.etiqueta) FROM le_rutina r WHERE r.ejercicio_id = p.id), '') ||
       ' · id ' || p.id,
       p.decision || p.nombre
FROM le_propio p;

-- ---------------------------------------------------------------------------
-- 3) Sacar de las rutinas, ordenar y borrar
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE le_dia ON COMMIT DROP AS
SELECT DISTINCT er.dia_id
FROM public.ejercicios_en_rutina er
JOIN le_propio p ON p.id = er.ejercicio_id AND p.decision = 'borrar';

CREATE TEMP TABLE le_quitadas (n bigint NOT NULL) ON COMMIT DROP;
WITH q AS (
  DELETE FROM public.ejercicios_en_rutina er USING le_propio p
  WHERE er.ejercicio_id = p.id AND p.decision = 'borrar'
  RETURNING 1)
INSERT INTO le_quitadas SELECT count(*) FROM q;

-- Huecos de `orden` en los días tocados: 1..n en el mismo orden relativo.
UPDATE public.ejercicios_en_rutina er SET orden = x.nuevo
FROM (
  SELECT e.id, row_number() OVER (PARTITION BY e.dia_id ORDER BY e.orden, e.id) AS nuevo
  FROM public.ejercicios_en_rutina e JOIN le_dia d ON d.dia_id = e.dia_id) x
WHERE x.id = er.id AND er.orden <> x.nuevo;

-- Superserie que quedó con un solo ejercicio en el día: pasa a ejercicio normal.
UPDATE public.ejercicios_en_rutina e
SET es_superserie = false, grupo_superserie = NULL
WHERE e.es_superserie
  AND e.dia_id IN (SELECT dia_id FROM le_dia)
  AND (SELECT count(*) FROM public.ejercicios_en_rutina o
       WHERE o.dia_id = e.dia_id AND o.es_superserie AND o.grupo_superserie = e.grupo_superserie) < 2;

UPDATE public.dias_rutina d SET updated_at = now() WHERE d.id IN (SELECT dia_id FROM le_dia);
UPDATE public.planes_entrenamiento p SET updated_at = now()
WHERE p.id IN (SELECT d.plan_id FROM public.dias_rutina d JOIN le_dia x ON x.dia_id = d.id);

DELETE FROM public.ejercicios e USING le_propio p
WHERE e.id = p.id AND p.decision = 'borrar';

-- ---------------------------------------------------------------------------
-- 4) Resumen
-- ---------------------------------------------------------------------------
INSERT INTO le_reporte (orden, seccion, detalle)
SELECT 1, 'Resumen', format('%s ejercicios propios: %s a borrar, %s a conservar por historial · %s filas de rutina quitadas en %s rutinas',
  count(*), count(*) FILTER (WHERE decision = 'borrar'), count(*) FILTER (WHERE decision = 'conservar'),
  (SELECT n FROM le_quitadas),
  (SELECT count(DISTINCT d.plan_id) FROM public.dias_rutina d JOIN le_dia x ON x.dia_id = d.id))
FROM le_propio;

INSERT INTO le_reporte (orden, seccion, detalle)
SELECT 5, 'Después', format('%s ejercicios propios quedan', count(*))
FROM public.ejercicios e WHERE e.creado_por IS NOT NULL;
