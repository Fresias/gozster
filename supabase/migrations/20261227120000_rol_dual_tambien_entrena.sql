-- GOZS-1530: rol dual formal. Un ENTRENADOR o ADMIN que también entrena deja de depender del atajo
-- `profesor_asignado_id IS NOT NULL` y pasa a tener una bandera explícita `perfiles.tambien_entrena`.
--
--   1. Columna `tambien_entrena` (sin segundo rol en el enum). Backfill: staff con titular → true
--      (los perfiles de prod configurados por SQL quedan activos sin intervención manual).
--   2. Un único predicado "es alumno": `public.es_alumno(rol, tambien_entrena)` = rol ALUMNO o también entrena.
--      Reemplaza `rol = 'ALUMNO'` y el atajo en directorio, Gestión de alumnos, contadores, KPIs,
--      Cobros (v_estado_alumno), ranking y dataset de Studio (agenda).
--   3. Solo un admin o el propio usuario activa/desactiva la bandera; el propio entrenador puede elegir
--      su titular al activarla (RPC `configurar_tambien_entrena`).
--
-- El vínculo sigue siendo directo (`profesor_asignado_id`): si A también entrena con B de titular, B ve
-- a A, no a los alumnos de A (es_entrenador_de y mis_alumnos no son transitivos).
-- Append-only e idempotente: columna con IF NOT EXISTS, reescrituras con guarda.

BEGIN;

-- 1. Columna + backfill (solo cuando la columna es nueva: reaplicar no reactiva a quien la apagó).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'perfiles' AND column_name = 'tambien_entrena'
  ) THEN
    ALTER TABLE public.perfiles ADD COLUMN tambien_entrena boolean NOT NULL DEFAULT false;
    UPDATE public.perfiles
       SET tambien_entrena = true
     WHERE rol IN ('ENTRENADOR', 'ADMIN')
       AND profesor_asignado_id IS NOT NULL;
  END IF;
END;
$$;

COMMENT ON COLUMN public.perfiles.tambien_entrena IS
  'GOZS-1530: entrenador o admin que también entrena como alumno (titular en profesor_asignado_id).';

-- 2. Predicado único "es alumno". IMMUTABLE y en SQL: el planificador lo incrusta en la consulta.
CREATE OR REPLACE FUNCTION public.es_alumno(p_rol public.rol_usuario, p_tambien_entrena boolean)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT p_rol = 'ALUMNO'::public.rol_usuario OR COALESCE(p_tambien_entrena, false);
$$;

REVOKE ALL ON FUNCTION public.es_alumno(public.rol_usuario, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.es_alumno(public.rol_usuario, boolean) TO authenticated, service_role;

-- 3. Quién cambia la bandera: admin, service_role o el propio usuario (no su titular).
CREATE OR REPLACE FUNCTION public.fn_proteger_tambien_entrena()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.tambien_entrena IS NOT DISTINCT FROM OLD.tambien_entrena THEN
    RETURN NEW;
  END IF;
  IF auth.role() IS NULL OR auth.role() = 'service_role' OR public.es_admin() OR OLD.id = auth.uid() THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Solo un administrador o el propio entrenador puede cambiar «También entrena»'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.fn_proteger_tambien_entrena() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_proteger_tambien_entrena ON public.perfiles;
CREATE TRIGGER trg_proteger_tambien_entrena
  BEFORE UPDATE OF tambien_entrena ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_proteger_tambien_entrena();

-- 4. fn_proteger_campos_perfil: el propio entrenador/admin que también entrena puede elegir su titular
--    (hoy solo lo cambia el titular vigente). No abre apoyo ni permiso financiero.
DO $$
DECLARE
  v_def text := pg_get_functiondef('public.fn_proteger_campos_perfil()'::regprocedure);
  v_viejo CONSTANT text := 'AND OLD.profesor_asignado_id = auth.uid()';
BEGIN
  IF position('GOZS-1530' IN v_def) > 0 THEN
    RETURN; -- ya aplicada
  END IF;
  IF position(v_viejo IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1530: fn_proteger_campos_perfil no contiene la condición de titular esperada';
  END IF;
  v_def := replace(v_def, v_viejo, v_viejo || '
  ) AND NOT (
    -- GOZS-1530: el propio staff que también entrena elige su titular
    OLD.id = auth.uid()
    AND OLD.rol IN (''ENTRENADOR'', ''ADMIN'')
    AND NEW.tambien_entrena
    AND NEW.profesor_apoyo_id IS NOT DISTINCT FROM OLD.profesor_apoyo_id
    AND NEW.apoyo_acceso_financiero IS NOT DISTINCT FROM OLD.apoyo_acceso_financiero');
  EXECUTE v_def;
END;
$$;

-- 5. Activar/desactivar desde la ficha. SECURITY INVOKER: la RLS de perfiles y los guards deciden;
--    acá se validan las entradas con mensajes claros. Al desactivar, el titular queda como está
--    (en un auxiliar es el ADMIN que lo creó y sostiene su acceso financiero, GOZS-1412).
CREATE OR REPLACE FUNCTION public.configurar_tambien_entrena(
  p_perfil_id uuid,
  p_activo boolean,
  p_titular_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rol public.rol_usuario;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF p_perfil_id IS NULL OR p_activo IS NULL THEN
    RAISE EXCEPTION 'Faltan datos: perfil y estado' USING ERRCODE = '22023';
  END IF;
  IF p_perfil_id <> v_uid AND NOT private.es_admin() THEN
    RAISE EXCEPTION 'Solo un administrador o el propio entrenador puede cambiar «También entrena»'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.rol INTO v_rol FROM public.perfiles p WHERE p.id = p_perfil_id;
  IF v_rol IS NULL THEN
    RAISE EXCEPTION 'Perfil no encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF v_rol NOT IN ('ENTRENADOR', 'ADMIN') THEN
    RAISE EXCEPTION '«También entrena» es solo para entrenadores y administradores' USING ERRCODE = '22023';
  END IF;

  IF NOT p_activo THEN
    UPDATE public.perfiles SET tambien_entrena = false WHERE id = p_perfil_id;
    RETURN;
  END IF;

  IF p_titular_id IS NULL THEN
    RAISE EXCEPTION 'Elegí el entrenador titular' USING ERRCODE = '22023';
  END IF;
  IF p_titular_id <> p_perfil_id AND NOT EXISTS (
    SELECT 1 FROM public.listar_entrenadores_staff() s WHERE s.id = p_titular_id
  ) THEN
    RAISE EXCEPTION 'El titular tiene que ser un entrenador o administrador activo' USING ERRCODE = '22023';
  END IF;

  UPDATE public.perfiles
     SET tambien_entrena = true,
         profesor_asignado_id = p_titular_id
   WHERE id = p_perfil_id;
END;
$$;

REVOKE ALL ON FUNCTION public.configurar_tambien_entrena(uuid, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.configurar_tambien_entrena(uuid, boolean, uuid) TO authenticated, service_role;

-- 6. Reemplazo del predicado en las funciones vigentes. Se reescribe solo el fragmento del cuerpo
--    vigente (mismo OID: grants y firmas intactos); falla si un fragmento ya no está.
DO $$
DECLARE
  r record;
  v_fn text;
  v_def text;
BEGIN
  FOR v_fn IN
    SELECT DISTINCT t.fn FROM (VALUES
      ('public.vista_alumnos(jsonb,integer,jsonb)'),
      ('public.contar_alumnos(jsonb)'),
      ('public.obtener_dataset_studio()'),
      ('public.obtener_kpis_negocio(date,date)'),
      ('public.obtener_metricas_retencion(uuid)'),
      ('public.vista_ranking(uuid,uuid,jsonb,integer)'),
      ('public.obtener_ranking_funcional_alumno(uuid)')
    ) AS t(fn)
  LOOP
    v_def := pg_get_functiondef(v_fn::regprocedure);
    CONTINUE WHEN position('public.es_alumno(' IN v_def) > 0; -- ya aplicada

    FOR r IN
      SELECT x.viejo, x.nuevo FROM (VALUES
        -- Directorio y Gestión de alumnos (vista_alumnos / contar_alumnos)
        ('public.vista_alumnos(jsonb,integer,jsonb)', 1,
          '($6::text IS NULL OR p.nombre_completo ILIKE $6',
          'public.es_alumno(p.rol, p.tambien_entrena)
          AND ($6::text IS NULL OR p.nombre_completo ILIKE $6'),
        ('public.vista_alumnos(jsonb,integer,jsonb)', 2,
          '(p.rol = ''ALUMNO'' OR p.profesor_asignado_id IS NOT NULL)',
          'public.es_alumno(p.rol, p.tambien_entrena)'),
        ('public.vista_alumnos(jsonb,integer,jsonb)', 3,
          '(NOT $9 OR (p.rol = ''ALUMNO'' AND',
          '(NOT $9 OR (public.es_alumno(p.rol, p.tambien_entrena) AND'),
        ('public.vista_alumnos(jsonb,integer,jsonb)', 4,
          'p.sexo, p.nombre_preferido,',
          'p.sexo, p.nombre_preferido, p.tambien_entrena,'),
        ('public.contar_alumnos(jsonb)', 1,
          'WHERE v_rol = ''ENTRENADOR'' AND p.profesor_asignado_id = v_uid',
          'WHERE v_rol = ''ENTRENADOR'' AND p.profesor_asignado_id = v_uid AND public.es_alumno(p.rol, p.tambien_entrena)'),
        ('public.contar_alumnos(jsonb)', 2,
          'WHERE v_rol = ''ENTRENADOR'' AND p.profesor_apoyo_id = v_uid',
          'WHERE v_rol = ''ENTRENADOR'' AND p.profesor_apoyo_id = v_uid AND public.es_alumno(p.rol, p.tambien_entrena)'),
        ('public.contar_alumnos(jsonb)', 3,
          '(p.rol = ''ALUMNO'' OR p.profesor_asignado_id IS NOT NULL)',
          'public.es_alumno(p.rol, p.tambien_entrena)'),
        ('public.contar_alumnos(jsonb)', 4,
          '(a.rol = ''ALUMNO'' AND a.estado_membresia',
          '(public.es_alumno(a.rol, a.tambien_entrena) AND a.estado_membresia'),
        -- Dataset de Studio (Inicio, agenda, chat)
        ('public.obtener_dataset_studio()', 1,
          'WHEN v_rol = ''ENTRENADOR'' THEN p.profesor_asignado_id = v_uid OR p.profesor_apoyo_id = v_uid',
          'WHEN v_rol = ''ENTRENADOR'' THEN (p.profesor_asignado_id = v_uid OR p.profesor_apoyo_id = v_uid) AND public.es_alumno(p.rol, p.tambien_entrena)'),
        ('public.obtener_dataset_studio()', 2,
          'ELSE p.rol::text = ''ALUMNO'' OR p.profesor_asignado_id IS NOT NULL',
          'ELSE public.es_alumno(p.rol, p.tambien_entrena)'),
        ('public.obtener_dataset_studio()', 3,
          'p.sexo, p.nombre_preferido',
          'p.sexo, p.nombre_preferido, p.tambien_entrena'),
        -- KPIs de negocio (activos, al día, cobros) y métricas de retención
        ('public.obtener_kpis_negocio(date,date)', 1,
          'a.rol = ''ALUMNO''', 'public.es_alumno(a.rol, a.tambien_entrena)'),
        ('public.obtener_kpis_negocio(date,date)', 2,
          'p.rol = ''ALUMNO''', 'public.es_alumno(p.rol, p.tambien_entrena)'),
        ('public.obtener_metricas_retencion(uuid)', 1,
          'p.rol = ''ALUMNO''', 'public.es_alumno(p.rol, p.tambien_entrena)'),
        -- Ranking: compite quien entrena; el resto del staff queda afuera
        ('public.vista_ranking(uuid,uuid,jsonb,integer)', 1,
          'WHERE p.rol <> ''ALUMNO''::public.rol_usuario',
          'WHERE NOT public.es_alumno(p.rol, p.tambien_entrena)'),
        ('public.obtener_ranking_funcional_alumno(uuid)', 1,
          'p.rol = ''ALUMNO''', 'public.es_alumno(p.rol, p.tambien_entrena)')
      ) AS x(fn, orden, viejo, nuevo)
      WHERE x.fn = v_fn
      ORDER BY x.orden
    LOOP
      IF position(r.viejo IN v_def) = 0 THEN
        RAISE EXCEPTION 'GOZS-1530: % no contiene el fragmento esperado: %', v_fn, r.viejo;
      END IF;
      v_def := replace(v_def, r.viejo, r.nuevo);
    END LOOP;

    EXECUTE v_def;
  END LOOP;
END;
$$;

-- 7. Cobros (v_estado_alumno): el alcance devuelve "es alumno" en vez del rol. Misma regla de
--    visibilidad que GOZS-1412; mismas columnas de la vista.
CREATE OR REPLACE FUNCTION private.perfiles_estado_cuota_visibles()
RETURNS TABLE (id uuid, es_alumno boolean, profesor_asignado_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id, public.es_alumno(p.rol, p.tambien_entrena), p.profesor_asignado_id
  FROM public.perfiles p
  WHERE (SELECT auth.uid()) IS NULL
     OR p.id = (SELECT auth.uid())
     OR private.es_entrenador_financiero_de(p.id);
$$;

REVOKE ALL ON FUNCTION private.perfiles_estado_cuota_visibles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.perfiles_estado_cuota_visibles() TO authenticated, service_role;

CREATE OR REPLACE VIEW public.v_estado_alumno
WITH (security_invoker = true)
AS
WITH hoy AS (
  SELECT ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires'::text))::date AS d
), referencia AS (
  SELECT DISTINCT ON (c.alumno_id) c.alumno_id,
    c.id,
    c.estado,
    c.fecha_fin,
    c.dias_aviso_previo
  FROM public.contrataciones c
  ORDER BY c.alumno_id, c.fecha_fin DESC, c.created_at DESC
), deuda AS (
  SELECT cb.alumno_id,
    (count(*) FILTER (
      WHERE (cb.estado <> 'PAGADO'::text) AND (cb.fecha_vencimiento < hoy.d)
    ))::integer AS cobros_vencidos,
    (count(*) FILTER (
      WHERE (cb.estado = 'PENDIENTE'::text) AND (cb.fecha_vencimiento >= hoy.d)
    ))::integer AS cobros_pendientes,
    min(cb.fecha_vencimiento) FILTER (
      WHERE (cb.estado <> 'PAGADO'::text) AND (cb.fecha_vencimiento < hoy.d)
    ) AS primer_vencimiento_impago
  FROM public.cobros cb
  CROSS JOIN hoy
  WHERE (cb.estado <> 'PAGADO'::text)
  GROUP BY cb.alumno_id
), estado AS (
  SELECT p.id AS alumno_id,
    p.profesor_asignado_id,
    r.id AS contratacion_id,
    r.estado AS estado_contratacion,
    r.fecha_fin AS fecha_vencimiento,
    COALESCE(d.cobros_vencidos, 0) AS cobros_vencidos,
    d.primer_vencimiento_impago,
    CASE
      WHEN (r.id IS NULL) THEN 'SIN_CONTRATACION'::text
      WHEN (r.estado = 'EN_PAUSA'::text) THEN 'EN_PAUSA'::text
      WHEN ((COALESCE(d.cobros_vencidos, 0) > 0) OR (r.estado = 'VENCIDA'::text) OR (r.fecha_fin < hoy.d)) THEN 'VENCIDA'::text
      WHEN ((r.estado = 'PENDIENTE_RENOVACION'::text) OR (COALESCE(d.cobros_pendientes, 0) > 0)) THEN 'PENDIENTE'::text
      WHEN ((r.fecha_fin - hoy.d) <= r.dias_aviso_previo) THEN 'POR_VENCER'::text
      ELSE 'AL_DIA'::text
    END AS estado
  FROM (((private.perfiles_estado_cuota_visibles() p
    CROSS JOIN hoy)
    LEFT JOIN referencia r ON ((r.alumno_id = p.id)))
    LEFT JOIN deuda d ON ((d.alumno_id = p.id)))
  WHERE (p.es_alumno OR (r.id IS NOT NULL))
)
SELECT alumno_id,
  profesor_asignado_id,
  contratacion_id,
  estado_contratacion,
  fecha_vencimiento,
  cobros_vencidos,
  primer_vencimiento_impago,
  estado,
  (estado = ANY (ARRAY['AL_DIA'::text, 'POR_VENCER'::text])) AS al_dia
FROM estado;

-- La vista ya no la usa: se borra para no dejar dos fuentes del mismo alcance.
DROP FUNCTION IF EXISTS private.alumnos_estado_cuota_visibles();

COMMIT;
