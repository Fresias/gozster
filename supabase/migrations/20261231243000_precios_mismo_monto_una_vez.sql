-- ============================================================================
-- Planes: el mismo precio cargado en dos fechas se aplicaba dos veces.
--
-- Caso: plan a $25.000; se programa $30.000 para el día 10 y después se «adelanta» cargando
-- $30.000 para el día 5 (el historial es inmutable: no se puede mover la fecha). El día 5 el
-- plan y los aranceles suben bien. El día 10 el plan ya está en $30.000 y la función tomaba el
-- precio anterior guardado al programar ($25.000): volvía a aplicar la proporción y dejaba a
-- quien pagaba la lista en $36.000, con el plan en $30.000.
--
-- Arreglo: el anterior guardado vale solo si ningún precio del plan se aplicó después de
-- programar este (el caso de un precio cargado con fecha de hoy). Si alguno se aplicó, la
-- cuenta parte del precio que el plan tiene ahora y no cambia a nadie.
--
-- Reemplaza solo public.aplicar_precios_vigentes(date) de 20261231242000; el resto queda igual.
-- ============================================================================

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
    SELECT ap.id AS aplicacion_id, ap.precio_anterior, ap.created_at AS programado_at, pr.id AS precio_id,
           pr.plan_membresia_id, pr.precio, pr.vigente_desde, pr.creado_por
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
    -- Si el plan ya tiene el precio porque se cargó con fecha de hoy, vale el anterior guardado al programarlo.
    -- Si lo tiene porque otro precio igual se aplicó después de programar este, los aranceles ya cambiaron:
    -- la cuenta parte del precio del plan y no mueve a nadie.
    v_anterior := CASE
      WHEN v_precio_plan = r.precio AND NOT EXISTS (
        SELECT 1
        FROM public.planes_precios_aplicacion ap3
        JOIN public.planes_membresia_precios pr3 ON pr3.id = ap3.precio_id
        WHERE pr3.plan_membresia_id = r.plan_membresia_id
          AND ap3.estado = 'APLICADO'
          AND ap3.aplicado_at >= r.programado_at
      ) THEN COALESCE(r.precio_anterior, v_precio_plan)
      ELSE v_precio_plan
    END;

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
