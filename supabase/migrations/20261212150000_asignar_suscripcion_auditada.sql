-- ============================================================================
-- GOZS-1423 (B4, dogfood GOZS-1420): el alta no quedaba en «Historial de cambios».
--
-- asignar_suscripcion_y_cobro crea la contratación (en el alta de alumno y al
-- asignar un plan), pero no escribía en auditoria_cambios: al filtrar por
-- Contratación, /studio/auditoria quedaba vacío mientras la rutina sí aparecía.
--
-- Cambio quirúrgico: después del INSERT de la contratación se registra una fila
-- 'contrataciones' / 'INSERT' («Alta») con la fila nueva en valores_nuevos, igual
-- que fn_auditar_cambio_rutina para las rutinas. La RLS vigente
-- (auditoria_cambios_select_staff) ya la muestra al entrenador financiero del alumno.
--
-- Mismo patrón que 20261204010000: se reescribe el cuerpo vigente con replace()
-- y falla si el anclaje ya no existe. Idempotente (marca GOZS-1423).
-- ============================================================================

DO $$
DECLARE
  c_firma CONSTANT TEXT :=
    'public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)';
  c_anclaje CONSTANT TEXT :=
'  RETURNING * INTO v_contratacion;';
  c_nuevo CONSTANT TEXT :=
'  RETURNING * INTO v_contratacion;

  -- GOZS-1423: la contratación creada queda en Historial de cambios («Alta»)
  INSERT INTO public.auditoria_cambios (
    entidad, entidad_id, accion, motivo, autorizado_por, usuario_id, valores_anteriores, valores_nuevos
  ) VALUES (
    ''contrataciones'',
    v_contratacion.id,
    ''INSERT'',
    NULL,
    (SELECT pf.id FROM public.perfiles pf WHERE pf.id = auth.uid()),
    (SELECT pf.id FROM public.perfiles pf WHERE pf.id = auth.uid()),
    NULL,
    to_jsonb(v_contratacion)
  );';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('GOZS-1423' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_anclaje IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1423: % no contiene el anclaje esperado', c_firma;
  END IF;

  EXECUTE replace(v_def, c_anclaje, c_nuevo);
END;
$$;
