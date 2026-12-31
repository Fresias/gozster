-- GOZS-1835 · Pase multi-org a prod · 2) Foto de datos (solo lectura). Correr ANTES y DESPUÉS de migrar
-- y comparar las dos salidas fila a fila (exportar a CSV desde el SQL Editor).
-- Una fila por tabla de negocio (schemas public y private): cantidad de filas y md5 del contenido.
-- La huella excluye las dos columnas que agregan las migraciones del pase a tablas existentes
-- (`organizacion_id` en 246000 y `dias_rutina.repetible` en 255000): así la misma tabla da la misma
-- huella antes y después si ningún valor previo cambió. Las tablas nuevas aparecen solo en "después".
-- Más abajo, una fila por alumno y tabla (sesiones y series) con la misma huella (escenario 1b).
-- No devuelve valores de filas: solo nombres de tabla, ids de alumno, conteos y md5.
SELECT 'tabla' AS tipo,
       t.table_schema || '.' || t.table_name AS clave,
       (x.r ->> 'n')::bigint AS filas,
       x.r ->> 'h' AS huella
  FROM information_schema.tables t
 CROSS JOIN LATERAL (
   SELECT to_jsonb(q) AS r FROM (
     SELECT (xpath('//n/text()', d))[1]::text AS n, (xpath('//h/text()', d))[1]::text AS h
       FROM query_to_xml(format(
         'SELECT count(*) AS n, md5(coalesce(string_agg(x, %L ORDER BY x), %L)) AS h
            FROM (SELECT (to_jsonb(t) - %L - %L)::text AS x FROM %I.%I t) s',
         E'\n', '', 'organizacion_id', 'repetible', t.table_schema, t.table_name), false, false, '') AS d
   ) q
 ) x
 WHERE t.table_schema IN ('public', 'private') AND t.table_type = 'BASE TABLE'
UNION ALL
SELECT 'alumno:registro_sesiones', s.alumno_id::text, count(*),
       md5(string_agg((to_jsonb(s) - 'organizacion_id')::text, E'\n' ORDER BY s.id))
  FROM public.registro_sesiones s GROUP BY s.alumno_id
UNION ALL
SELECT 'alumno:registro_series', r.alumno_id::text, count(*),
       md5(string_agg((to_jsonb(r) - 'organizacion_id')::text, E'\n' ORDER BY r.id))
  FROM public.registro_series r GROUP BY r.alumno_id
ORDER BY 1, 2;
