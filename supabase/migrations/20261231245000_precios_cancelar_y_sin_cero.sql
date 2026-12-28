-- ============================================================================
-- Planes: cancelar un precio programado y no dejar pasar a $0 un plan con alumnos que pagan.
--
-- 1) Cancelar. El historial de precios es inmutable y no había forma de sacar un precio con
--    fecha futura: uno mal tipeado se aplicaba a todos salvo SQL a mano.
--    public.cancelar_precio_programado(id) lo borra mientras todavía no rige ni se aplicó, y
--    deja registro en auditoria_cambios. Exige acceso financiero, igual que cargar un precio.
--    El historial sigue inmutable para todo lo demás: el trigger deja pasar solo ese borrado.
--
-- 2) Precio $0. Con la regla de 20261231242000, llevar a $0 un plan con alumnos que pagan los
--    deja a todos en $0, y «una beca de $0 sigue en $0»: un aumento posterior ya no los alcanza.
--    No tiene vuelta atrás, así que se rechaza al cargarlo. Un plan sin alumnos que pagan sí
--    puede ser de $0 (corporativos, becas, convenios), y el arancel de cada alumno se sigue
--    pudiendo poner en $0.
-- ============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Cancelar un precio programado
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rechazar_cambio_precio_historico()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  -- Única excepción: cancelar_precio_programado borra un precio que todavía no rige.
  IF TG_OP = 'DELETE'
     AND current_setting('gozster.cancelar_precio', true) = OLD.id::text
     AND OLD.vigente_desde > (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'planes_membresia_precios es inmutable: cargá una fila nueva para corregir'
    USING ERRCODE = '42501';
END;
$$;

-- SECURITY DEFINER: authenticated no tiene DELETE sobre el historial ni escritura sobre
-- planes_precios_aplicacion; el permiso se valida acá adentro.
CREATE OR REPLACE FUNCTION public.cancelar_precio_programado(p_precio_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_hoy CONSTANT DATE := (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  r RECORD;
  v_estado TEXT;
BEGIN
  IF NOT COALESCE((SELECT private.tiene_acceso_financiero()), false) THEN
    RAISE EXCEPTION 'No tenés permiso para cambiar precios' USING ERRCODE = '42501';
  END IF;

  -- La misma traba que la corrida de precios: no se cancela uno mientras se está aplicando.
  PERFORM pg_advisory_xact_lock(hashtext('gozster_aplicar_precios_vigentes'));

  SELECT pr.id, pr.plan_membresia_id, pr.precio, pr.vigente_desde, pm.nombre INTO r
  FROM public.planes_membresia_precios pr
  JOIN public.planes_membresia pm ON pm.id = pr.plan_membresia_id
  WHERE pr.id = p_precio_id
  FOR UPDATE OF pr;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ese precio ya no está programado' USING ERRCODE = 'P0002';
  END IF;
  IF r.vigente_desde <= v_hoy THEN
    RAISE EXCEPTION 'Ese precio ya rige: para corregirlo cargá un precio nuevo' USING ERRCODE = '22023';
  END IF;

  SELECT ap.estado INTO v_estado FROM public.planes_precios_aplicacion ap WHERE ap.precio_id = p_precio_id;
  IF v_estado IS NOT NULL AND v_estado <> 'PROGRAMADO' THEN
    RAISE EXCEPTION 'Ese precio ya se aplicó: para corregirlo cargá un precio nuevo' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.planes_precios_aplicacion WHERE precio_id = p_precio_id;
  PERFORM set_config('gozster.cancelar_precio', p_precio_id::text, true);
  DELETE FROM public.planes_membresia_precios WHERE id = p_precio_id;
  PERFORM set_config('gozster.cancelar_precio', '', true);

  INSERT INTO public.auditoria_cambios (
    entidad, entidad_id, accion, motivo, autorizado_por, usuario_id, valores_anteriores, valores_nuevos
  )
  VALUES (
    'planes_membresia', r.plan_membresia_id, 'UPDATE',
    format('Se canceló el precio de $%s programado para el %s en el plan «%s»',
      round(r.precio), to_char(r.vigente_desde, 'DD/MM/YYYY'), r.nombre),
    auth.uid(), auth.uid(),
    jsonb_build_object('precio_programado', r.precio, 'vigente_desde', r.vigente_desde, 'precio_id', r.id),
    jsonb_build_object('precio_programado', NULL)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.cancelar_precio_programado(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancelar_precio_programado(UUID) TO authenticated, service_role;
COMMENT ON FUNCTION public.cancelar_precio_programado(UUID) IS
  'Borra un precio de plan con fecha futura que todavía no se aplicó y deja registro en auditoria_cambios. Exige acceso financiero.';

-- ---------------------------------------------------------------------------
-- 2) Un plan con alumnos que pagan no pasa a $0
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER: tiene que ver a los alumnos de todos los entrenadores, no solo a los de quien carga.
CREATE OR REPLACE FUNCTION public.rechazar_precio_cero_con_alumnos()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.precio = 0 AND NEW.vigente_desde > '-infinity'::date AND EXISTS (
    SELECT 1 FROM private.contrataciones_para_precio(NEW.plan_membresia_id) x WHERE x.arancel > 0
  ) THEN
    RAISE EXCEPTION 'Este plan tiene alumnos que pagan: si pasa a $0 quedan todos becados y un aumento posterior ya no los alcanza. Para becar a alguien cambiá su arancel, o creá un plan aparte de $0.'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.rechazar_precio_cero_con_alumnos() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_planes_membresia_precios_sin_cero ON public.planes_membresia_precios;
CREATE TRIGGER trg_planes_membresia_precios_sin_cero
  BEFORE INSERT ON public.planes_membresia_precios
  FOR EACH ROW EXECUTE FUNCTION public.rechazar_precio_cero_con_alumnos();

COMMIT;
