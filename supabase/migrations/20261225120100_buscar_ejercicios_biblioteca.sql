-- GOZS-1501: búsqueda paginada de la Biblioteca de ejercicios (pestaña Ejercicios de Studio).
--
-- Una sola RPC devuelve la página pedida, el total filtrado y las facetas bloque → patrón leídas de
-- los datos (no de una lista fija: sigue funcionando antes y después de la recategorización GOZS-1520).
-- Filtros: bloque (patrón), patrón fino, enfoques (lista de valores crudos de `enfoque`), grupo
-- muscular y equipamiento. La búsqueda replica `coincideBusquedaEjercicio` y el ranking de GOZS-1486
-- (`nivelCoincidenciaNombre`): nombre exacto, empieza con, contiene y el resto; sin mayúsculas ni tildes.
--
-- SECURITY INVOKER: corre con el JWT de quien llama, así que la RLS de `ejercicios` (GOZS-1521)
-- decide qué filas existen. Solo lee. Página acotada a 1..100 filas.
-- Sin cambios de esquema. Idempotente: CREATE OR REPLACE + REVOKE/GRANT.

CREATE OR REPLACE FUNCTION public.normalizar_busqueda_ejercicio(p_texto text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT btrim(regexp_replace(
    translate(lower(coalesce(p_texto, '')), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'),
    '\s+', ' ', 'g'
  ));
$$;

REVOKE ALL ON FUNCTION public.normalizar_busqueda_ejercicio(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.normalizar_busqueda_ejercicio(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.buscar_ejercicios_biblioteca(
  p_busqueda text DEFAULT NULL,
  p_bloque_num smallint DEFAULT NULL,
  p_patron text DEFAULT NULL,
  p_enfoques text[] DEFAULT NULL,
  p_grupo text DEFAULT NULL,
  p_equipamiento text DEFAULT NULL,
  p_limite integer DEFAULT 48,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH q AS (
    SELECT public.normalizar_busqueda_ejercicio(p_busqueda) AS texto
  ),
  palabras AS (
    SELECT array_remove(string_to_array((SELECT texto FROM q), ' '), '') AS lista
  ),
  activos AS (
    SELECT e.*
    FROM public.ejercicios e
    WHERE NOT e.archivado
  ),
  filtrados AS (
    SELECT
      a.*,
      CASE
        WHEN (SELECT texto FROM q) = '' THEN 3
        WHEN public.normalizar_busqueda_ejercicio(a.nombre) = (SELECT texto FROM q) THEN 0
        WHEN starts_with(public.normalizar_busqueda_ejercicio(a.nombre), (SELECT texto FROM q)) THEN 1
        WHEN strpos(public.normalizar_busqueda_ejercicio(a.nombre), (SELECT texto FROM q)) > 0 THEN 2
        ELSE 3
      END AS rango_busqueda
    FROM activos a
    WHERE (p_bloque_num IS NULL OR a.bloque_num = p_bloque_num)
      AND (p_patron IS NULL OR a.patron_movimiento = p_patron)
      AND (p_enfoques IS NULL OR cardinality(p_enfoques) = 0 OR a.enfoque = ANY (p_enfoques))
      AND (p_grupo IS NULL OR p_grupo = ANY (a.grupo_muscular_macro))
      AND (p_equipamiento IS NULL OR p_equipamiento = ANY (a.equipamiento_tags))
      AND NOT EXISTS (
        SELECT 1
        FROM unnest((SELECT lista FROM palabras)) AS w(palabra)
        WHERE strpos(
          public.normalizar_busqueda_ejercicio(concat_ws(' ',
            a.codigo,
            a.nombre,
            array_to_string(a.alias_busqueda, ' '),
            array_to_string(a.musculos_principales, ' '),
            array_to_string(a.grupo_muscular_macro, ' '),
            a.familia
          )),
          w.palabra
        ) = 0
      )
  ),
  pagina AS (
    SELECT f.*
    FROM filtrados f
    ORDER BY f.rango_busqueda, f.nombre, f.id
    LIMIT least(greatest(coalesce(p_limite, 48), 1), 100)
    OFFSET greatest(coalesce(p_offset, 0), 0)
  ),
  facetas AS (
    SELECT a.bloque_num, a.bloque, a.patron_movimiento, count(*) AS total
    FROM activos a
    WHERE a.bloque_num IS NOT NULL
    GROUP BY a.bloque_num, a.bloque, a.patron_movimiento
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM filtrados),
    'items', coalesce(
      (SELECT jsonb_agg(to_jsonb(p) - 'rango_busqueda' ORDER BY p.rango_busqueda, p.nombre, p.id) FROM pagina p),
      '[]'::jsonb
    ),
    'facetas', coalesce(
      (SELECT jsonb_agg(jsonb_build_object(
          'bloque_num', f.bloque_num,
          'bloque', f.bloque,
          'patron_movimiento', f.patron_movimiento,
          'total', f.total
        ) ORDER BY f.bloque_num, f.patron_movimiento)
       FROM facetas f),
      '[]'::jsonb
    )
  );
$$;

REVOKE ALL ON FUNCTION public.buscar_ejercicios_biblioteca(text, smallint, text, text[], text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.buscar_ejercicios_biblioteca(text, smallint, text, text[], text, text, integer, integer) TO authenticated, service_role;
