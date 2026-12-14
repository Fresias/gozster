-- ============================================================================
-- GOZS-1522 · Limpiar los ejercicios creados por usuarios (creado_por no nulo)
--
-- Lo arma y lo corre scripts/limpiar-ejercicios-propios.mjs dentro de UNA transacción:
--   BEGIN; <carga: le_reemplazos> <este archivo> COMMIT|ROLLBACK;
-- El dry-run es la misma corrida terminada en ROLLBACK: la base queda igual y el reporte dice qué
-- se haría con cada ejercicio propio.
--
-- Propuesta por ejercicio:
-- - borrar: nada lo referencia (rutinas, series, sustituciones, dolor, ranking, alertas...).
-- - reemplazar: tiene uso y hay un ejercicio del catálogo (creado_por NULL) con el mismo nombre
--   normalizado (minúsculas, sin tildes ni signos, sin el sufijo « (Propio…)»/« (restaurado)»), o el
--   que Gabriel indicó en `le_reemplazos`. Se reapuntan TODAS las columnas con FK a ejercicios al
--   del catálogo y después se borra el propio.
-- - conservar: tiene uso y no hay equivalente, o reapuntarlo chocaría con series del ejercicio del
--   catálogo en la misma sesión (UNIQUE (sesion_id, ejercicio_id, numero_serie)).
-- Las FK se descubren en pg_catalog (no hay lista fija que se desactualice). Las tablas que
-- describen al ejercicio en sí (alternativas, relaciones) o son derivadas (marcas) no cuentan como
-- uso: se van con el ejercicio por ON DELETE CASCADE; las marcas las recalcula el trigger de series.
-- Idempotente: la segunda corrida ya no encuentra nada para borrar ni reemplazar.
-- ============================================================================

CREATE TEMP TABLE le_reporte (orden int NOT NULL, seccion text NOT NULL, detalle text NOT NULL, clave text NOT NULL DEFAULT '') ON COMMIT DROP;

-- Nombre normalizado para comparar contra el catálogo.
CREATE OR REPLACE FUNCTION pg_temp.le_norm(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT btrim(regexp_replace(
    translate(lower(regexp_replace(coalesce(t, ''), '\s*\((propio|restaurado)[^)]*\)\s*$', '', 'i')),
              'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'),
    '[^a-z0-9]+', ' ', 'g'))
$$;

-- ---------------------------------------------------------------------------
-- 1) Columnas que referencian a public.ejercicios
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE le_fk ON COMMIT DROP AS
SELECT format('%I.%I', n.nspname, cl.relname) AS tabla,
       a.attname::text AS columna,
       format('%I.%I', n.nspname, cl.relname) IN (
         'public.ejercicios_alternativas', 'public.ejercicios_relaciones', 'private.marcas_alumno_ejercicio'
       ) AS propia_del_ejercicio
FROM pg_constraint c
JOIN pg_class cl ON cl.oid = c.conrelid
JOIN pg_namespace n ON n.oid = cl.relnamespace
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f' AND c.confrelid = 'public.ejercicios'::regclass AND cardinality(c.conkey) = 1;

CREATE TEMP TABLE le_uso (ejercicio_id uuid NOT NULL, tabla text NOT NULL, columna text NOT NULL, n bigint NOT NULL) ON COMMIT DROP;
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT * FROM le_fk WHERE NOT propia_del_ejercicio ORDER BY tabla, columna LOOP
    EXECUTE format(
      'INSERT INTO le_uso SELECT t.%1$I, %2$L, %3$L, count(*) FROM %2$s t
        WHERE t.%1$I IN (SELECT id FROM public.ejercicios WHERE creado_por IS NOT NULL) GROUP BY t.%1$I',
      f.columna, f.tabla, f.columna);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2) Ejercicios propios con su uso y su equivalente en el catálogo
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE le_propio ON COMMIT DROP AS
SELECT e.id,
       e.nombre,
       pg_temp.le_norm(e.nombre) AS norm,
       CASE
         WHEN nullif(btrim(p.email), '') IS NULL THEN '(creador ' || left(e.creado_por::text, 8) || ')'
         ELSE left(split_part(lower(btrim(p.email)), '@', 1), 2) || '***@' || split_part(lower(btrim(p.email)), '@', 2)
       END AS creador_mask,
       (SELECT count(DISTINCT d.plan_id) FROM public.ejercicios_en_rutina er
          JOIN public.dias_rutina d ON d.id = er.dia_id WHERE er.ejercicio_id = e.id) AS rutinas,
       (SELECT count(*) FROM public.registro_series s WHERE s.ejercicio_id = e.id) AS series,
       coalesce((SELECT sum(u.n) FROM le_uso u WHERE u.ejercicio_id = e.id), 0) AS referencias,
       NULL::uuid AS catalogo_id,
       NULL::text AS via,
       NULL::text AS decision,
       NULL::text AS motivo
FROM public.ejercicios e
LEFT JOIN public.perfiles p ON p.id = e.creado_por
WHERE e.creado_por IS NOT NULL;

-- Reemplazo indicado a mano (solo vale si el destino es del catálogo).
UPDATE le_propio p SET catalogo_id = r.catalogo_id, via = 'indicado'
FROM le_reemplazos r
JOIN public.ejercicios c ON c.id = r.catalogo_id AND c.creado_por IS NULL
WHERE r.propio_id = p.id;

-- Mismo nombre normalizado; con varios candidatos, el no archivado y después el menor id.
UPDATE le_propio p SET catalogo_id = (
    SELECT c.id FROM public.ejercicios c
    WHERE c.creado_por IS NULL AND pg_temp.le_norm(c.nombre) = p.norm
    ORDER BY (to_jsonb(c) ->> 'archivado') IS NOT DISTINCT FROM 'true', c.id LIMIT 1),
  via = 'nombre'
WHERE p.catalogo_id IS NULL AND p.norm <> '';
UPDATE le_propio SET via = NULL WHERE catalogo_id IS NULL;

-- Sin equivalente: el del catálogo con más palabras en común, solo como sugerencia para el reporte.
ALTER TABLE le_propio ADD COLUMN sugerido text;
UPDATE le_propio p SET sugerido = (
    SELECT c.nombre FROM public.ejercicios c
    CROSS JOIN LATERAL (
      SELECT count(*) AS comunes FROM (
        SELECT unnest(string_to_array(p.norm, ' '))
        INTERSECT
        SELECT unnest(string_to_array(pg_temp.le_norm(c.nombre), ' '))) x) k
    WHERE c.creado_por IS NULL AND k.comunes > 0
    ORDER BY k.comunes::numeric / greatest(cardinality(string_to_array(p.norm, ' ')),
                                           cardinality(string_to_array(pg_temp.le_norm(c.nombre), ' '))) DESC,
             c.nombre
    LIMIT 1)
WHERE p.catalogo_id IS NULL;

UPDATE le_propio p SET decision = CASE
    WHEN p.referencias = 0 THEN 'borrar'
    WHEN p.catalogo_id IS NULL THEN 'conservar'
    WHEN EXISTS (
      SELECT 1 FROM public.registro_series a
      JOIN public.registro_series b ON b.sesion_id = a.sesion_id AND b.numero_serie = a.numero_serie
      WHERE a.ejercicio_id = p.id AND b.ejercicio_id = p.catalogo_id) THEN 'conservar'
    ELSE 'reemplazar'
  END,
  motivo = CASE
    WHEN p.referencias = 0 THEN 'sin uso'
    WHEN p.catalogo_id IS NULL THEN 'sin equivalente en el catálogo'
    WHEN EXISTS (
      SELECT 1 FROM public.registro_series a
      JOIN public.registro_series b ON b.sesion_id = a.sesion_id AND b.numero_serie = a.numero_serie
      WHERE a.ejercicio_id = p.id AND b.ejercicio_id = p.catalogo_id) THEN 'choca con series del catálogo en la misma sesión'
    ELSE 'equivalente por ' || p.via
  END;

-- Reemplazos indicados que no se pudieron usar (id inexistente o que no es del catálogo).
INSERT INTO le_reporte (orden, seccion, detalle, clave)
SELECT 3, 'Reemplazo indicado ignorado', r.propio_id || ' → ' || r.catalogo_id ||
       CASE WHEN NOT EXISTS (SELECT 1 FROM le_propio p WHERE p.id = r.propio_id) THEN ' (el primero no es un ejercicio propio)'
            ELSE ' (el segundo no es del catálogo)' END, r.propio_id::text
FROM le_reemplazos r
WHERE NOT EXISTS (SELECT 1 FROM le_propio p WHERE p.id = r.propio_id AND p.via = 'indicado');

-- Reporte por ejercicio (antes de tocar nada).
INSERT INTO le_reporte (orden, seccion, detalle, clave)
SELECT 2, upper(p.decision),
       p.nombre || ' · ' || p.creador_mask || ' · rutinas ' || p.rutinas || ' · series ' || p.series ||
       ' · otras refs ' || (p.referencias - p.series - coalesce((SELECT sum(u.n) FROM le_uso u
                              WHERE u.ejercicio_id = p.id AND u.tabla = 'public.ejercicios_en_rutina'), 0)) ||
       CASE WHEN p.catalogo_id IS NOT NULL THEN ' · catálogo: ' || (SELECT c.nombre FROM public.ejercicios c WHERE c.id = p.catalogo_id)
            WHEN p.sugerido IS NOT NULL THEN ' · más parecido: ' || p.sugerido
            ELSE '' END ||
       ' · ' || p.motivo || ' · id ' || p.id,
       p.decision || p.nombre
FROM le_propio p;

-- ---------------------------------------------------------------------------
-- 3) Reapuntar y borrar
-- ---------------------------------------------------------------------------
-- La serie reapuntada no es una molestia nueva: que no dispare alertas de dolor.
SELECT set_config('app.skip_serie_pain_alert', 'true', true);

CREATE TEMP TABLE le_reapuntadas (tabla text NOT NULL, columna text NOT NULL, n bigint NOT NULL) ON COMMIT DROP;
DO $$
DECLARE
  f record;
  v_n bigint;
BEGIN
  FOR f IN SELECT * FROM le_fk WHERE NOT propia_del_ejercicio ORDER BY tabla, columna LOOP
    EXECUTE format(
      'UPDATE %1$s t SET %2$I = p.catalogo_id FROM le_propio p WHERE p.decision = ''reemplazar'' AND t.%2$I = p.id',
      f.tabla, f.columna);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    IF v_n > 0 THEN INSERT INTO le_reapuntadas VALUES (f.tabla, f.columna, v_n); END IF;
  END LOOP;
END $$;

DELETE FROM public.ejercicios e USING le_propio p
WHERE e.id = p.id AND p.decision IN ('borrar', 'reemplazar');

-- ---------------------------------------------------------------------------
-- 4) Resumen
-- ---------------------------------------------------------------------------
INSERT INTO le_reporte (orden, seccion, detalle)
SELECT 1, 'Resumen', format('%s ejercicios propios: %s a borrar, %s a reemplazar por el catálogo, %s a conservar',
  count(*), count(*) FILTER (WHERE decision = 'borrar'), count(*) FILTER (WHERE decision = 'reemplazar'),
  count(*) FILTER (WHERE decision = 'conservar'))
FROM le_propio;

INSERT INTO le_reporte (orden, seccion, detalle, clave)
SELECT 4, 'Filas reapuntadas', tabla || '.' || columna || ': ' || n, tabla || columna FROM le_reapuntadas;

INSERT INTO le_reporte (orden, seccion, detalle)
SELECT 5, 'Después', format('%s ejercicios propios quedan (%s sin uso)',
  count(*),
  count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM le_propio p WHERE p.id = e.id AND p.referencias > 0)))
FROM public.ejercicios e WHERE e.creado_por IS NOT NULL;
