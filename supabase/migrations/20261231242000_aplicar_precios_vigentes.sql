-- ============================================================================
-- Planes: el precio nuevo se aplica en su fecha, al plan y a quienes ya lo tienen.
--
-- Antes un precio con fecha futura quedaba en planes_membresia_precios y nada lo
-- aplicaba: el plan se seguía ofreciendo al precio viejo y nadie cambiaba de arancel.
--
-- Regla (decisión del dueño, 24/12/2026): en la fecha de vigencia el precio pasa al plan
-- y cambia el arancel de quienes ya lo tienen.
--   - Quien paga el precio de lista pasa al precio nuevo.
--   - Quien paga otro monto cambia en la misma proporción, redondeado a $100.
--   - Una beca de $0 sigue en $0. Si el precio anterior es $0, no se calcula y no cambia.
--   - También cambia el arancel de quien está en pausa o de baja: no se le cobra mientras tanto y, si vuelve,
--     vuelve al precio de ese momento.
--   - No cambia una contratación VENCIDA sin deuda de quien hoy tiene otra: quedó reemplazada.
--   - Si el precio baja, la cuenta es la misma: una baja no le sube a nadie.
--   - No cambia cuotas ya generadas, cobradas ni vencidas.
--
-- Solo se aplican los precios marcados como PROGRAMADO. Los que se carguen desde esta
-- migración quedan marcados solos; los ANTERIORES no, porque se cargaron con otra regla:
-- cada uno espera programar_precio_plan(id). Así activar esto no cambia ningún arancel.
--
-- Registro para volver atrás: auditoria_cambios guarda por contratación el arancel
-- anterior y el nuevo; planes_precios_aplicacion guarda el precio anterior del plan.
--
-- pg_cron: 03:05 UTC = 00:05 en Argentina, antes del job que genera las cuotas (06:05 UTC).
-- Idempotente. Sin pg_cron (PGlite) la agenda se omite con un NOTICE.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.planes_precios_aplicacion (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  precio_id UUID NOT NULL UNIQUE REFERENCES public.planes_membresia_precios(id) ON DELETE RESTRICT,
  -- OMITIDO: se confirmó tarde, cuando ya se había aplicado otro posterior.
  estado TEXT NOT NULL DEFAULT 'PROGRAMADO' CHECK (estado IN ('PROGRAMADO', 'APLICADO', 'OMITIDO')),
  -- Precio del plan antes de este; al aplicar queda el que tenía en ese momento.
  precio_anterior NUMERIC(12, 2),
  contrataciones_cambiadas INT,
  aplicado_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.planes_precios_aplicacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.planes_precios_aplicacion FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.planes_precios_aplicacion TO authenticated;
GRANT ALL ON public.planes_precios_aplicacion TO service_role;

DROP POLICY IF EXISTS "planes_precios_aplicacion_select_financiero" ON public.planes_precios_aplicacion;
CREATE POLICY "planes_precios_aplicacion_select_financiero"
  ON public.planes_precios_aplicacion FOR SELECT TO authenticated
  USING ((SELECT private.tiene_acceso_financiero()));

-- Un precio nuevo queda programado. El nombre ordena este trigger antes que
-- trg_planes_membresia_precios_sync, que puede pisar el precio del plan.
CREATE OR REPLACE FUNCTION public.programar_precio_nuevo()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.vigente_desde > '-infinity'::date THEN
    INSERT INTO public.planes_precios_aplicacion (precio_id, precio_anterior)
    SELECT NEW.id, pm.precio FROM public.planes_membresia pm WHERE pm.id = NEW.plan_membresia_id
    ON CONFLICT (precio_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.programar_precio_nuevo() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_planes_membresia_precios_programar ON public.planes_membresia_precios;
CREATE TRIGGER trg_planes_membresia_precios_programar
  AFTER INSERT ON public.planes_membresia_precios
  FOR EACH ROW EXECUTE FUNCTION public.programar_precio_nuevo();

-- Arancel después de un cambio de precio. Es la única cuenta: la usan el proceso y la vista previa.
-- Devuelve NULL si no se puede calcular (sin arancel o con precio anterior $0).
CREATE OR REPLACE FUNCTION private.arancel_nuevo(p_arancel NUMERIC, p_anterior NUMERIC, p_nuevo NUMERIC)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_arancel = 0 THEN 0
    WHEN p_arancel IS NULL OR COALESCE(p_anterior, 0) = 0 THEN NULL
    WHEN p_arancel = p_anterior THEN p_nuevo
    -- El redondeo no puede dar vuelta el cambio: si sube no baja a nadie, y al revés.
    WHEN p_nuevo >= p_anterior THEN GREATEST(p_arancel, round(p_arancel * p_nuevo / p_anterior, -2))
    ELSE LEAST(p_arancel, round(p_arancel * p_nuevo / p_anterior, -2))
  END;
$$;
REVOKE ALL ON FUNCTION private.arancel_nuevo(NUMERIC, NUMERIC, NUMERIC) FROM PUBLIC, anon, authenticated;

-- Contrataciones alcanzadas y lo que pagan hoy: el pactado o, si falta, su última cuota (como el job de cuotas).
CREATE OR REPLACE FUNCTION private.contrataciones_para_precio(p_plan_id UUID)
RETURNS TABLE (contratacion_id UUID, alumno_id UUID, pactado NUMERIC, arancel NUMERIC, activa BOOLEAN)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT c.id, c.alumno_id, c.precio_pactado, COALESCE(c.precio_pactado, (
    SELECT cb.monto FROM public.cobros cb WHERE cb.contratacion_id = c.id ORDER BY cb.periodo DESC LIMIT 1
  )), c.estado IN ('VIGENTE', 'POR_VENCER', 'PENDIENTE_RENOVACION') OR (c.estado = 'VENCIDA' AND d.debe)
  FROM public.contrataciones c
  CROSS JOIN LATERAL (
    SELECT EXISTS (SELECT 1 FROM public.cobros cb WHERE cb.contratacion_id = c.id AND cb.estado <> 'PAGADO') AS debe
  ) d
  WHERE c.plan_membresia_id = p_plan_id
    AND (
      c.estado <> 'VENCIDA'
      OR d.debe
      OR NOT EXISTS (
        SELECT 1 FROM public.contrataciones otra
        WHERE otra.alumno_id = c.alumno_id AND otra.id <> c.id AND otra.estado <> 'VENCIDA'
      )
    );
$$;
REVOKE ALL ON FUNCTION private.contrataciones_para_precio(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.aplicar_precios_vigentes(
  p_fecha DATE DEFAULT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  r RECORD;
  v_precio_plan NUMERIC;
  v_anterior NUMERIC;
  v_cambiadas INT;
  v_planes INT := 0;
  v_contrataciones INT := 0;
BEGIN
  -- Una corrida a la vez: dos juntas aplicarían dos veces la misma proporción.
  PERFORM pg_advisory_xact_lock(hashtext('gozster_aplicar_precios_vigentes'));

  -- En orden de fecha: si el proceso no corrió unos días, dos aumentos se aplican uno después del otro.
  FOR r IN
    SELECT ap.id AS aplicacion_id, ap.precio_anterior, pr.id AS precio_id, pr.plan_membresia_id, pr.precio,
           pr.vigente_desde, pr.creado_por
    FROM public.planes_precios_aplicacion ap
    JOIN public.planes_membresia_precios pr ON pr.id = ap.precio_id
    WHERE ap.estado = 'PROGRAMADO' AND pr.vigente_desde <= p_fecha
    ORDER BY pr.plan_membresia_id, pr.vigente_desde
  LOOP
    IF EXISTS (
      SELECT 1
      FROM public.planes_membresia_precios pr2
      JOIN public.planes_precios_aplicacion ap2 ON ap2.precio_id = pr2.id AND ap2.estado = 'APLICADO'
      WHERE pr2.plan_membresia_id = r.plan_membresia_id AND pr2.vigente_desde > r.vigente_desde
    ) THEN
      UPDATE public.planes_precios_aplicacion SET estado = 'OMITIDO', aplicado_at = now() WHERE id = r.aplicacion_id;
      CONTINUE;
    END IF;

    SELECT pm.precio INTO v_precio_plan FROM public.planes_membresia pm WHERE pm.id = r.plan_membresia_id FOR UPDATE;
    -- Si el plan ya tiene el precio (se cargó con fecha de hoy), vale el anterior guardado al programarlo.
    v_anterior := CASE WHEN v_precio_plan = r.precio THEN COALESCE(r.precio_anterior, v_precio_plan) ELSE v_precio_plan END;

    UPDATE public.planes_membresia SET precio = r.precio
    WHERE id = r.plan_membresia_id AND precio IS DISTINCT FROM r.precio;

    WITH cambian AS (
      SELECT x.contratacion_id, x.pactado, private.arancel_nuevo(x.arancel, v_anterior, r.precio) AS nuevo
      FROM private.contrataciones_para_precio(r.plan_membresia_id) x
      WHERE private.arancel_nuevo(x.arancel, v_anterior, r.precio) IS DISTINCT FROM x.arancel
    ),
    hechas AS (
      UPDATE public.contrataciones c SET precio_pactado = x.nuevo
      FROM cambian x WHERE c.id = x.contratacion_id AND x.nuevo IS NOT NULL
      RETURNING c.id, x.pactado, x.nuevo
    )
    INSERT INTO public.auditoria_cambios (
      entidad, entidad_id, accion, motivo, autorizado_por, usuario_id, valores_anteriores, valores_nuevos
    )
    SELECT 'contrataciones', h.id, 'UPDATE',
      format('Precio nuevo del plan «%s» desde el %s',
        (SELECT pm.nombre FROM public.planes_membresia pm WHERE pm.id = r.plan_membresia_id), to_char(r.vigente_desde, 'DD/MM/YYYY')),
      r.creado_por, r.creado_por,
      jsonb_build_object('precio_pactado', h.pactado),
      jsonb_build_object('precio_pactado', h.nuevo, 'precio_id', r.precio_id)
    FROM hechas h;
    GET DIAGNOSTICS v_cambiadas = ROW_COUNT;

    UPDATE public.planes_precios_aplicacion
    SET estado = 'APLICADO', precio_anterior = v_anterior, contrataciones_cambiadas = v_cambiadas, aplicado_at = now()
    WHERE id = r.aplicacion_id;
    v_planes := v_planes + 1;
    v_contrataciones := v_contrataciones + v_cambiadas;
  END LOOP;

  RETURN jsonb_build_object('planes', v_planes, 'contrataciones', v_contrataciones);
END;
$$;
REVOKE ALL ON FUNCTION public.aplicar_precios_vigentes(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aplicar_precios_vigentes(DATE) TO service_role;
COMMENT ON FUNCTION public.aplicar_precios_vigentes(DATE) IS
  'pg_cron gozster_aplicar_precios_vigentes: aplica los precios PROGRAMADO cuya fecha llegó, al plan y al arancel de sus contrataciones.';

-- Confirma un precio cargado antes de esta migración: entra en la próxima corrida, o en su fecha si es futura.
CREATE OR REPLACE FUNCTION public.programar_precio_plan(p_precio_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.planes_precios_aplicacion (precio_id, precio_anterior)
  SELECT pr.id, pm.precio
  FROM public.planes_membresia_precios pr
  JOIN public.planes_membresia pm ON pm.id = pr.plan_membresia_id
  WHERE pr.id = p_precio_id AND pr.vigente_desde > '-infinity'::date
  ON CONFLICT (precio_id) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ese precio no existe o ya estaba programado' USING ERRCODE = 'P0002';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.programar_precio_plan(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.programar_precio_plan(UUID) TO service_role;

-- Vista previa del formulario. SECURITY DEFINER: el cambio alcanza a alumnos de otros entrenadores, así que
-- los cuenta; el nombre y el arancel se devuelven solo de los alumnos que quien pregunta ya puede ver.
-- Si antes de p_desde hay otros cambios programados, la cuenta pasa por ellos, como va a pasar en la base.
CREATE OR REPLACE FUNCTION public.impacto_precio_plan(p_plan_id UUID, p_precio NUMERIC, p_desde DATE)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_lista NUMERIC;
  v_escalones NUMERIC[];
  v_res JSONB;
BEGIN
  IF NOT COALESCE((SELECT private.tiene_acceso_financiero()), false) THEN
    RAISE EXCEPTION 'No tenés permiso para ver los aranceles' USING ERRCODE = '42501';
  END IF;
  SELECT pm.precio INTO v_lista FROM public.planes_membresia pm WHERE pm.id = p_plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No encontramos ese plan' USING ERRCODE = 'P0002';
  END IF;

  SELECT v_lista || COALESCE(array_agg(pr.precio ORDER BY pr.vigente_desde), '{}'::numeric[]) || p_precio INTO v_escalones
  FROM public.planes_precios_aplicacion ap
  JOIN public.planes_membresia_precios pr ON pr.id = ap.precio_id
  WHERE ap.estado = 'PROGRAMADO' AND pr.plan_membresia_id = p_plan_id AND pr.vigente_desde < p_desde;

  WITH RECURSIVE pasos AS (
    SELECT x.contratacion_id, x.alumno_id, x.activa, x.arancel, x.arancel AS nuevo, true AS calculado, '[]'::jsonb AS cuenta, 1 AS n
    FROM private.contrataciones_para_precio(p_plan_id) x
    UNION ALL
    SELECT p.contratacion_id, p.alumno_id, p.activa, p.arancel, COALESCE(q.nuevo, p.nuevo), p.calculado AND q.nuevo IS NOT NULL,
      -- De dónde sale cada arancel proporcional: el monto exacto y con cuánto queda después de redondear.
      CASE
        WHEN p.nuevo = 0 OR p.nuevo = v_escalones[p.n] OR q.nuevo IS NULL THEN p.cuenta
        ELSE p.cuenta || jsonb_build_object(
          'arancel', p.nuevo, 'lista_antes', v_escalones[p.n], 'lista_despues', v_escalones[p.n + 1],
          'exacto', round(p.nuevo * v_escalones[p.n + 1] / v_escalones[p.n], 2), 'queda', q.nuevo)
      END,
      p.n + 1
    FROM pasos p
    CROSS JOIN LATERAL (SELECT private.arancel_nuevo(p.nuevo, v_escalones[p.n], v_escalones[p.n + 1]) AS nuevo) q
    WHERE p.n < cardinality(v_escalones)
  ),
  filas AS (
    SELECT p.activa, p.arancel, p.nuevo, p.calculado, p.cuenta, pf.nombre_completo,
      p.nuevo IS DISTINCT FROM p.arancel AS cambia,
      p.arancel IS DISTINCT FROM v_lista OR NOT p.calculado AS especial,
      ((SELECT private.es_admin()) OR p.alumno_id IN (SELECT private.mis_alumnos_finanzas())) AS propio
    FROM pasos p
    JOIN public.perfiles pf ON pf.id = p.alumno_id
    WHERE p.n = cardinality(v_escalones)
  )
  SELECT jsonb_build_object(
    'cambian', count(*) FILTER (WHERE activa AND cambia),
    'de_otros', count(*) FILTER (WHERE activa AND cambia AND NOT propio),
    'especiales_de_otros', count(*) FILTER (WHERE activa AND especial AND NOT propio),
    'especiales', COALESCE(
      jsonb_agg(
        jsonb_build_object('alumno', nombre_completo, 'arancel', arancel, 'nuevo', nuevo, 'calculado', calculado, 'cuenta', cuenta)
        ORDER BY arancel, nombre_completo
      ) FILTER (WHERE activa AND especial AND propio), '[]'::jsonb),
    'inactivos', count(*) FILTER (WHERE NOT activa AND cambia)
  ) INTO v_res
  FROM filas;
  RETURN v_res;
END;
$$;
REVOKE ALL ON FUNCTION public.impacto_precio_plan(UUID, NUMERIC, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.impacto_precio_plan(UUID, NUMERIC, DATE) TO authenticated, service_role;

-- Respaldo: la tabla nueva se suma a las restaurables.
DO $$
DECLARE
  c_firma CONSTANT TEXT := 'public.restaurar_filas_respaldo(text,jsonb)';
  c_ancla CONSTANT TEXT := '''planes_membresia_precios'',';
  v_def TEXT := pg_get_functiondef(c_firma::regprocedure);
BEGIN
  IF position('planes_precios_aplicacion' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(c_ancla IN v_def) = 0 THEN
    RAISE EXCEPTION '% no contiene el anclaje esperado', c_firma;
  END IF;
  EXECUTE replace(v_def, c_ancla, c_ancla || ' ''planes_precios_aplicacion'',');
END;
$$;

DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron no disponible: se omite la agenda de precios vigentes';
    RETURN;
  END IF;

  EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog';

  PERFORM cron.schedule(
    'gozster_aplicar_precios_vigentes',
    '5 3 * * *',
    'SELECT public.aplicar_precios_vigentes()'
  );
END;
$cron$;

COMMIT;
