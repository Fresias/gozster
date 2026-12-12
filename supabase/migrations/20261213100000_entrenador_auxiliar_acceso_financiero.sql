-- GOZS-1412: entrenador auxiliar y permiso financiero por perfil.
--
-- Modelo (decisión de Gabriel, 2026-12-11):
--   * ADMIN: ve todo, montos incluidos.
--   * Entrenador auxiliar: perfil ENTRENADOR que da de alta el ADMIN desde el alta de alumno
--     (Edge Function alta-alumno-directa). Queda vinculado al ADMIN que lo creó por
--     perfiles.profesor_asignado_id, así aparece en el directorio del ADMIN y su ficha es el
--     lugar donde el ADMIN le habilita o revoca el permiso.
--   * Permiso financiero: perfiles.acceso_financiero, apagado por defecto. Solo el ADMIN lo
--     cambia. Con permiso, el ENTRENADOR ve cobros, cuotas y pagos de sus alumnos y los
--     totales del negocio igual que el ADMIN; sin permiso, los montos no salen de la base (RLS filtra las filas de
--     contrataciones/cobros/pagos, v_estado_alumno no devuelve filas, obtener_kpis_negocio
--     devuelve NULL en los campos monetarios y obtener_dataset_studio devuelve precio NULL).
--   * Reemplaza al permiso por alumno perfiles.apoyo_acceso_financiero (GOZS-758): queda
--     inerte (siempre false) y nadie lo lee. Los ENTRENADOR existentes arrancan sin permiso
--     (no hay traspaso de datos: el default apagado es lo pedido).
--
-- Idempotente: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE, DROP TRIGGER IF EXISTS y la
-- reescritura de obtener_kpis_negocio se salta si ya está aplicada.

-- 1. Columna del permiso.
ALTER TABLE public.perfiles
  ADD COLUMN IF NOT EXISTS acceso_financiero BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.perfiles.acceso_financiero IS
  'GOZS-1412: el ENTRENADOR ve montos (cobros, cuotas, pagos y totales del negocio). Solo lo cambia un ADMIN. Default apagado.';
COMMENT ON COLUMN public.perfiles.apoyo_acceso_financiero IS
  'Obsoleta desde GOZS-1412: reemplazada por perfiles.acceso_financiero. Siempre false.';

-- 2. Retiro del permiso por alumno: todos arrancan sin permiso.
UPDATE public.perfiles SET apoyo_acceso_financiero = false WHERE apoyo_acceso_financiero;

-- 3. Quién ve montos: ADMIN, o ENTRENADOR con el permiso. DEFINER en `private` (no expuesto
--    por PostgREST) y envoltorio INVOKER en public, igual que los helpers de GOZS-1369.
CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.tiene_acceso_financiero()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.es_admin() OR EXISTS (
    SELECT 1
    FROM public.perfiles
    WHERE id = (SELECT auth.uid())
      AND rol = 'ENTRENADOR'::public.rol_usuario
      AND acceso_financiero
  );
$$;

REVOKE ALL ON FUNCTION private.tiene_acceso_financiero() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.tiene_acceso_financiero() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.tiene_acceso_financiero()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.tiene_acceso_financiero() $$;

REVOKE ALL ON FUNCTION public.tiene_acceso_financiero() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tiene_acceso_financiero() TO authenticated, service_role;

-- 4. Regla financiera de las políticas (contrataciones, cobros, pagos, auditoría) y de las RPC
--    de cobro: ADMIN, o entrenador del alumno (titular o apoyo) con el permiso del perfil. Las
--    filas siguen acotadas a sus alumnos (aislamiento entre entrenadores); los totales del
--    negocio los da obtener_kpis_negocio. Mismo OID: las políticas toman el cuerpo nuevo.
CREATE OR REPLACE FUNCTION private.es_entrenador_financiero_de(p_alumno_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.tiene_acceso_financiero()
    AND (private.es_admin() OR private.es_entrenador_de(p_alumno_id));
$$;

-- Envoltorio público INVOKER (GOZS-1369), por si una reaplicación de GOZS-758 lo pisó.
CREATE OR REPLACE FUNCTION public.es_entrenador_financiero_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_entrenador_financiero_de(p_alumno_id) $$;

-- 5. Solo el ADMIN cambia el permiso (también por update directo a la API). Corre como
--    trigger propio para no reescribir fn_proteger_campos_perfil.
CREATE OR REPLACE FUNCTION public.fn_proteger_acceso_financiero()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (
    (TG_OP = 'INSERT' AND NEW.acceso_financiero)
    OR (TG_OP = 'UPDATE' AND NEW.acceso_financiero IS DISTINCT FROM OLD.acceso_financiero)
    -- El permiso por alumno retirado tampoco se puede volver a encender.
    OR NEW.apoyo_acceso_financiero
  ) AND NOT (auth.role() IS NULL OR auth.role() = 'service_role' OR public.es_admin()) THEN
    RAISE EXCEPTION 'Solo un administrador puede otorgar o revocar el permiso financiero'
      USING ERRCODE = '42501';
  END IF;

  -- El permiso solo tiene sentido en un ENTRENADOR (el ADMIN ya ve todo).
  IF NEW.rol IS DISTINCT FROM 'ENTRENADOR'::rol_usuario THEN
    NEW.acceso_financiero := false;
  END IF;
  -- Permiso por alumno retirado.
  NEW.apoyo_acceso_financiero := false;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_proteger_acceso_financiero() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_perfiles_proteger_acceso_financiero ON public.perfiles;
CREATE TRIGGER trg_perfiles_proteger_acceso_financiero
  BEFORE INSERT OR UPDATE ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_proteger_acceso_financiero();

-- 6. v_estado_alumno (security_invoker): el estado de cuota solo lo ve quien ve montos, o el
--    propio alumno. Sin sesión (jobs con service_role) se mantiene visible. Mismas columnas.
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
  FROM (((public.perfiles p
    CROSS JOIN hoy)
    LEFT JOIN referencia r ON ((r.alumno_id = p.id)))
    LEFT JOIN deuda d ON ((d.alumno_id = p.id)))
  WHERE ((p.rol = 'ALUMNO'::rol_usuario) OR (r.id IS NOT NULL))
    AND (
      (SELECT auth.uid()) IS NULL
      OR p.id = (SELECT auth.uid())
      OR (SELECT public.tiene_acceso_financiero())
    )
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

-- 7. obtener_kpis_negocio: los campos monetarios se calculan para quien ve montos (antes solo
--    ADMIN). Se reescribe el cuerpo vigente (GOZS-1109) cambiando solo esa asignación.
DO $$
DECLARE
  v_def TEXT := pg_get_functiondef('public.obtener_kpis_negocio(date,date)'::regprocedure);
BEGIN
  IF position('v_es_admin := public.tiene_acceso_financiero();' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position('v_es_admin := public.es_admin();' IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1412: obtener_kpis_negocio no contiene la asignación esperada de v_es_admin';
  END IF;
  EXECUTE replace(v_def, 'v_es_admin := public.es_admin();', 'v_es_admin := public.tiene_acceso_financiero();');
END;
$$;

-- 8. obtener_dataset_studio (GOZS-1407): suma el permiso del que llama, el permiso de cada
--    perfil (para el interruptor del ADMIN) y oculta el precio del catálogo sin permiso.
--    Contrataciones, cobros y estados ya llegan filtrados por RLS (SECURITY INVOKER).
CREATE OR REPLACE FUNCTION public.obtener_dataset_studio()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text;
  v_financiero boolean;
  v_alumnos jsonb;
  v_ids uuid[];
  v_staff jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  SELECT p.rol::text INTO v_rol FROM public.perfiles p WHERE p.id = v_uid;
  v_financiero := public.tiene_acceso_financiero();

  -- Alumnos: mismo alcance por rol que queryAlumnosPerfiles.
  SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.nombre_completo), '[]'::jsonb),
         COALESCE(array_agg(a.id), '{}')
    INTO v_alumnos, v_ids
  FROM (
    SELECT p.id, p.email, p.nombre_completo, p.rol, p.estado_membresia, p.profesor_asignado_id,
           p.profesor_apoyo_id, p.apoyo_acceso_financiero, p.acceso_financiero, p.fecha_baja,
           p.created_at, p.updated_at, p.telefono, p.fecha_vencimiento_cuota, p.ultimo_entreno_at,
           p.estado_cuenta, p.nivel_vista_alumno, p.peso_corporal_kg, p.sexo, p.nombre_preferido
    FROM public.perfiles p
    WHERE CASE
      WHEN v_rol = 'ALUMNO' THEN p.id = v_uid
      WHEN v_rol = 'ENTRENADOR' THEN p.profesor_asignado_id = v_uid OR p.profesor_apoyo_id = v_uid
      ELSE p.rol::text = 'ALUMNO' OR p.profesor_asignado_id IS NOT NULL
    END
  ) a;

  IF v_rol IS DISTINCT FROM 'ALUMNO' THEN
    BEGIN
      SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb) INTO v_staff
      FROM public.listar_entrenadores_staff() s;
    EXCEPTION WHEN insufficient_privilege THEN
      v_staff := '[]'::jsonb;
    END;
  END IF;

  RETURN jsonb_build_object(
    'rol', v_rol,
    'acceso_financiero', v_financiero,
    'alumnos', v_alumnos,
    'planes', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT pl.id, pl.profesor_id, pl.alumno_id, pl.nombre, pl.estado, pl.comentarios, pl.created_at,
               pl.updated_at, pl.fecha_inicio, pl.fecha_fin, pl.tipo, pl.etiqueta, pl.plan_origen_id, pl.tags
        FROM public.planes_entrenamiento pl
        WHERE CASE
          WHEN v_rol = 'ALUMNO' THEN pl.alumno_id = v_uid
          ELSE pl.alumno_id IS NULL OR pl.profesor_id = v_uid OR pl.alumno_id = ANY (v_ids)
        END
      ) x), '[]'::jsonb),
    'alumno_actividades', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) - 'created_at' ORDER BY x.created_at)
      FROM (
        SELECT aa.id, aa.alumno_id, aa.actividad, aa.veces_por_semana, aa.pase_libre, aa.created_at
        FROM public.alumno_actividades aa
        WHERE aa.alumno_id = ANY (v_ids)
      ) x), '[]'::jsonb),
    'contrataciones', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) - 'created_at' ORDER BY x.created_at DESC)
      FROM (
        SELECT ct.id, ct.alumno_id, ct.tipo_servicio, ct.estado, ct.dia_vencimiento, ct.fecha_inicio,
               ct.fecha_fin, ct.plan_membresia_id, ct.actividad, ct.precio_pactado, ct.created_at
        FROM public.contrataciones ct
        WHERE ct.alumno_id = ANY (v_ids)
      ) x), '[]'::jsonb),
    'planes_membresia', COALESCE((
      -- `orden` mantiene el orden por precio sin devolverlo: se quita del JSON.
      SELECT jsonb_agg(to_jsonb(x) - 'orden' ORDER BY x.orden)
      FROM (
        SELECT pm.id, pm.nombre, pm.limite_semanal, pm.cantidad_actividades, pm.duracion_meses,
               CASE WHEN v_financiero THEN pm.precio END AS precio, pm.activo, pm.notas,
               pm.precio AS orden
        FROM public.planes_membresia pm
      ) x), '[]'::jsonb),
    'cobros', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.fecha_vencimiento DESC)
      FROM (
        SELECT co.id, co.contratacion_id, co.alumno_id, co.monto, co.fecha_vencimiento, co.estado,
               co.concepto, co.notas
        FROM public.cobros co
        WHERE co.alumno_id = ANY (v_ids)
      ) x), '[]'::jsonb),
    'estados_alumno', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.alumno_id)
      FROM (
        SELECT ve.alumno_id, ve.estado, ve.al_dia, ve.fecha_vencimiento, ve.cobros_vencidos
        FROM public.v_estado_alumno ve
        WHERE ve.alumno_id = ANY (v_ids)
      ) x), '[]'::jsonb),
    'planes_compartidos', CASE WHEN v_rol = 'ALUMNO' THEN '[]'::jsonb ELSE COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT pc.id, pc.plan_id, pc.profesor_id, pc.compartido_por, pc.created_at
        FROM public.planes_compartidos pc
      ) x), '[]'::jsonb) END,
    'entrenadores_staff', v_staff
  );
END;
$$;

REVOKE ALL ON FUNCTION public.obtener_dataset_studio() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_dataset_studio() TO authenticated, service_role;
