-- ============================================================================
-- Planes: un precio con fecha futura no llegaba nunca al plan.
--
-- sincronizar_precio_lista (20261023120000) copia el precio a planes_membresia
-- solo si, al insertarlo, su fecha ya llegó. Studio exige una fecha futura y nada
-- lo aplicaba después: pasada la fecha se seguía ofreciendo el precio viejo.
--
-- aplicar_precios_vigentes copia a cada plan el precio vigente de su historial.
-- La corre pg_cron todos los días a las 03:05 UTC (00:05 en Argentina).
--
-- - Solo toca planes con un cambio de precio cuya fecha llegó. Un plan que tiene
--   solo su fila inicial ('-infinity') no se modifica.
-- - No cambia contrataciones.precio_pactado, cobros ni pagos.
-- - Esta migración no aplica precios por sí misma: los pendientes entran en la
--   primera corrida del proceso. Conviene revisarlos antes.
--
-- Idempotente: CREATE OR REPLACE y cron.schedule con nombre. Sin pg_cron (PGlite
-- en las pruebas) la agenda se omite con un NOTICE.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.aplicar_precios_vigentes(
  p_fecha DATE DEFAULT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
)
RETURNS INT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_actualizados INT;
BEGIN
  WITH vigente AS (
    SELECT DISTINCT ON (pr.plan_membresia_id)
      pr.plan_membresia_id, pr.precio, pr.vigente_desde
    FROM public.planes_membresia_precios pr
    WHERE pr.vigente_desde <= p_fecha
    ORDER BY pr.plan_membresia_id, pr.vigente_desde DESC
  )
  UPDATE public.planes_membresia pm
  SET precio = v.precio
  FROM vigente v
  WHERE pm.id = v.plan_membresia_id
    AND v.vigente_desde > '-infinity'::date
    AND pm.precio IS DISTINCT FROM v.precio;

  GET DIAGNOSTICS v_actualizados = ROW_COUNT;
  RETURN v_actualizados;
END;
$$;

COMMENT ON FUNCTION public.aplicar_precios_vigentes(DATE) IS
  'pg_cron gozster_aplicar_precios_vigentes: copia a planes_membresia.precio el precio del historial cuya fecha ya llegó. No cambia aranceles, cuotas ni pagos.';

REVOKE ALL ON FUNCTION public.aplicar_precios_vigentes(DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.aplicar_precios_vigentes(DATE) TO service_role;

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
