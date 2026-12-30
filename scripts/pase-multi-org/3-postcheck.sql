-- GOZS-1835 · Pase multi-org a prod · 3) Verificación posterior (solo lectura, DESPUÉS de migrar).
-- Todas las filas tienen que dar ok = true. `detalle` de `superadmin` muestra el mail para
-- confirmarlo a ojo (tiene que ser el de Gabriel). Escenario 1a de GOZS-1835.
WITH gozs AS (SELECT id FROM public.organizaciones WHERE slug = 'gozs' AND deleted_at IS NULL),
miembros AS (SELECT m.* FROM public.organizacion_miembros m),
sin_org AS (
  SELECT c.table_name,
         (xpath('//n/text()', query_to_xml(format(
           'SELECT count(*) AS n FROM public.%I WHERE organizacion_id IS NULL%s', c.table_name,
           CASE WHEN c.table_name = 'ejercicios' THEN ' AND creado_por IS NOT NULL' ELSE '' END),
           false, false, '')))[1]::text::bigint AS n
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
   WHERE c.table_schema = 'public' AND c.column_name = 'organizacion_id' AND t.table_type = 'BASE TABLE'
     AND c.table_name NOT IN ('invitaciones')
)
SELECT 'una_sola_organizacion_gozs' AS chequeo,
       (SELECT count(*) FROM public.organizaciones WHERE deleted_at IS NULL) = 1
         AND (SELECT count(*) FROM gozs) = 1 AS ok,
       (SELECT string_agg(slug, ',' ORDER BY slug) FROM public.organizaciones WHERE deleted_at IS NULL) AS detalle
UNION ALL
SELECT 'gonzalo_head_coach_de_gozs',
       EXISTS (SELECT 1 FROM miembros WHERE perfil_id = 'f4819866-b758-424e-90b2-555b7887c601'
                 AND rol = 'HEAD_COACH' AND estado = 'ACTIVO' AND organizacion_id = (SELECT id FROM gozs))
         AND (SELECT count(*) FROM miembros WHERE rol = 'HEAD_COACH') = 1,
       (SELECT count(*) FROM miembros WHERE rol = 'HEAD_COACH')::text || ' head coach'
UNION ALL
SELECT 'superadmin',
       (SELECT count(*) FROM public.platform_admins) = 1
         AND NOT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = 'f4819866-b758-424e-90b2-555b7887c601'),
       (SELECT string_agg(coalesce(p.email, a.user_id::text), ',') FROM public.platform_admins a
          LEFT JOIN public.perfiles p ON p.id = a.user_id)
UNION ALL
SELECT 'sin_coaches', NOT EXISTS (SELECT 1 FROM miembros WHERE rol = 'COACH'),
       (SELECT count(*) FROM miembros WHERE rol = 'COACH')::text || ' COACH'
UNION ALL
SELECT 'demas_perfiles_alumno_de_gozs',
       (SELECT count(*) FROM public.perfiles p WHERE p.id <> 'f4819866-b758-424e-90b2-555b7887c601')
         = (SELECT count(*) FROM miembros WHERE rol = 'ALUMNO' AND organizacion_id = (SELECT id FROM gozs)),
       (SELECT count(*) FROM miembros WHERE rol = 'ALUMNO')::text || ' ALUMNO de '
         || (SELECT count(*) FROM public.perfiles)::text || ' perfiles'
UNION ALL
SELECT 'ningun_perfil_sin_organizacion',
       NOT EXISTS (SELECT 1 FROM public.perfiles p WHERE NOT EXISTS (SELECT 1 FROM miembros m WHERE m.perfil_id = p.id)),
       (SELECT count(*) FROM public.perfiles p WHERE NOT EXISTS (SELECT 1 FROM miembros m WHERE m.perfil_id = p.id))::text
UNION ALL
SELECT 'ningun_miembro_fuera_de_gozs',
       NOT EXISTS (SELECT 1 FROM miembros WHERE organizacion_id <> (SELECT id FROM gozs)), NULL
UNION ALL
SELECT 'filas_de_negocio_con_org_gozs',
       coalesce((SELECT sum(n) FROM sin_org), 0) = 0
         AND NOT EXISTS (SELECT 1 FROM sin_org WHERE n IS NULL)
         AND (SELECT count(*) FROM sin_org) >= 30,
       (SELECT count(*) FROM sin_org)::text || ' tablas; sin org: '
         || coalesce((SELECT string_agg(table_name || '=' || n, ',') FROM sin_org WHERE n > 0), 'ninguna');
