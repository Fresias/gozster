-- ============================================================================
-- Equipo · acceso por persona: finanzas en solo lectura con fecha de fin (ADR-008 §2.5 fila 17, §2.7).
--
-- Decisión de Gabriel (2026-12-29): el head coach puede habilitarle finanzas a un coach «hasta» una
-- fecha, y el permiso vence en la base, no solo en pantalla.
--
-- 1) organizacion_miembros.ve_finanzas_hasta: instante en que el permiso deja de valer (exclusivo).
--    NULL = sin fecha de fin. Siempre cae a las 00:00 de Buenos Aires del día siguiente al último día
--    con acceso, así «hasta el 28 ene» incluye el 28 entero. Una fecha solo existe con el permiso
--    encendido: un trigger la borra cuando ve_finanzas pasa a false (cambio de rol, baja, mudanza de
--    org, espejo de perfiles) y un CHECK lo garantiza.
-- 2) private.tiene_acceso_financiero(): la condición de vencimiento va en el único helper que decide
--    la lectura de finanzas de un COACH (RLS de cobros, pagos y contrataciones vía
--    mis_alumnos_finanzas(), KPIs, directorio, contadores, planes y el bloque perfil de sync_studio).
--    Pasada la fecha el coach deja de leer montos aunque nadie toque nada: no depende de un cron.
-- 3) fijar_ve_finanzas_coach(p_perfil_id, p_habilitado, p_dias DEFAULT NULL): p_dias es una opción de
--    una lista cerrada (hoy: 30). La fecha la calcula la base; el cliente nunca manda una fecha.
--    Cambia la firma: se elimina la de dos parámetros (con un DEFAULT las dos serían ambiguas) y la
--    nueva conserva dueño (org_definer) y permisos. Una llamada con dos argumentos sigue funcionando.
-- 4) Espejo perfiles.acceso_financiero: lo mueve un trigger sobre ve_finanzas, no el paso del tiempo.
--    Nada lo lee para decidir un monto (solo el interruptor viejo de la ficha lo muestra), así que
--    entre el vencimiento y el apagado puede decir true sin abrir nada. Para dejarlo coherente,
--    apagar_ve_finanzas_vencidas() pone ve_finanzas = false en lo vencido (el trigger existente baja
--    el espejo) y pg_cron la corre a las 00:05 de Buenos Aires, cinco minutos después de la hora en
--    que vence cualquier permiso. Es además del helper, no en su lugar.
-- 5) Rastro: todo cambio de rol o de finanzas de una membresía queda en auditoria_cambios (quién, a
--    quién, qué y hasta cuándo), venga de cambiar_rol_miembro, de fijar_ve_finanzas_coach, del
--    interruptor viejo de la ficha o del apagado por vencimiento. En los valores, ve_finanzas_hasta
--    es el último día con acceso (fecha civil de Buenos Aires).
-- 6) listar_equipo_org(): la lectura de Equipo en un solo viaje. Cada persona con su rol, si ve
--    finanzas hoy y hasta cuándo, más el total de alumnos de la organización y cuántos ve cada una.
--    INVOKER: la RLS de quien llama decide las filas; además exige head coach de esa organización.
--
-- Idempotente: ADD COLUMN IF NOT EXISTS, CREATE OR REPLACE y DROP ... IF EXISTS.
-- Rollback: recrear private.tiene_acceso_financiero() y fijar_ve_finanzas_coach(uuid, boolean) con el
-- cuerpo de 20261231252000; DROP de los dos triggers, de listar_equipo_org, apagar_ve_finanzas_vencidas,
-- auditar_acceso_miembro, normalizar_ve_finanzas_hasta y ultimo_dia_ve_finanzas; cron.unschedule de
-- gozster_apagar_finanzas_vencidas; DROP del CHECK y de la columna.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Columna, invariante y normalización
-- ---------------------------------------------------------------------------
ALTER TABLE public.organizacion_miembros ADD COLUMN IF NOT EXISTS ve_finanzas_hasta timestamptz;
COMMENT ON COLUMN public.organizacion_miembros.ve_finanzas_hasta IS
  'Instante en que ve_finanzas deja de valer (exclusivo; 00:00 de Buenos Aires del día siguiente al último día con acceso). NULL = sin fecha de fin. Solo con ve_finanzas = true.';

-- Una fecha de fin sin permiso no significa nada: se borra al apagar ve_finanzas, lo apague quien lo apague.
CREATE OR REPLACE FUNCTION private.normalizar_ve_finanzas_hasta()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF NOT NEW.ve_finanzas THEN
    NEW.ve_finanzas_hasta := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.normalizar_ve_finanzas_hasta() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_organizacion_miembros_finanzas_hasta ON public.organizacion_miembros;
CREATE TRIGGER trg_organizacion_miembros_finanzas_hasta
  BEFORE INSERT OR UPDATE ON public.organizacion_miembros
  FOR EACH ROW EXECUTE FUNCTION private.normalizar_ve_finanzas_hasta();

ALTER TABLE public.organizacion_miembros
  DROP CONSTRAINT IF EXISTS organizacion_miembros_ve_finanzas_hasta_con_permiso;
ALTER TABLE public.organizacion_miembros
  ADD CONSTRAINT organizacion_miembros_ve_finanzas_hasta_con_permiso
  CHECK (ve_finanzas_hasta IS NULL OR ve_finanzas);

-- Último día con acceso (fecha civil de Buenos Aires) de un vencimiento guardado.
CREATE OR REPLACE FUNCTION private.ultimo_dia_ve_finanzas(p_hasta timestamptz)
RETURNS date LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT ((p_hasta - interval '1 microsecond') AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
$$;
REVOKE ALL ON FUNCTION private.ultimo_dia_ve_finanzas(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.ultimo_dia_ve_finanzas(timestamptz) TO authenticated, service_role, org_definer;

-- ---------------------------------------------------------------------------
-- 2) El permiso vence en el helper que decide la lectura de finanzas
-- ---------------------------------------------------------------------------
-- Mismo OID, mismo dueño y mismos permisos (CREATE OR REPLACE): las políticas y RPC que lo llaman
-- toman el cuerpo nuevo sin recrearse.
CREATE OR REPLACE FUNCTION private.tiene_acceso_financiero()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT private.es_head_coach() OR (
    private.mi_rol_org() = 'COACH'::public.rol_organizacion
    AND EXISTS (
      SELECT 1
      FROM public.organizacion_miembros m
      WHERE m.perfil_id = (SELECT auth.uid())
        AND m.organizacion_id = private.mi_organizacion()
        AND m.estado = 'ACTIVO'
        AND m.ve_finanzas
        AND (m.ve_finanzas_hasta IS NULL OR m.ve_finanzas_hasta > now())
    )
  );
$$;
COMMENT ON FUNCTION private.tiene_acceso_financiero() IS
  'Lectura de finanzas. Head coach (toda la org) o COACH con organizacion_miembros.ve_finanzas vigente (sin fecha de fin o con ve_finanzas_hasta en el futuro; solo sus asignados, ver mis_alumnos_finanzas).';

-- ---------------------------------------------------------------------------
-- 3) fijar_ve_finanzas_coach con vencimiento por lista cerrada
-- ---------------------------------------------------------------------------
-- La firma de dos parámetros se va: junto a la nueva (tercer parámetro con DEFAULT) una llamada con
-- dos argumentos sería ambigua. PostgREST resuelve por nombre de argumento: {p_perfil_id, p_habilitado}
-- sigue llegando a esta función.
DROP FUNCTION IF EXISTS public.fijar_ve_finanzas_coach(uuid, boolean);

CREATE OR REPLACE FUNCTION public.fijar_ve_finanzas_coach(
  p_perfil_id uuid,
  p_habilitado boolean,
  p_dias integer DEFAULT NULL
)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  -- Lista cerrada de duraciones. Sumar una opción es sumarla acá y en DIAS_VE_FINANZAS (src/lib/acceso-equipo.ts).
  c_dias CONSTANT integer[] := ARRAY[30];
  c_tz CONSTANT text := 'America/Argentina/Buenos_Aires';
  v_m public.organizacion_miembros%ROWTYPE;
  v_hasta timestamptz;
BEGIN
  IF (SELECT private.uid_actual()) IS NULL OR NOT private.es_head_coach() THEN
    RAISE EXCEPTION 'Solo un head coach habilita finanzas a un coach' USING ERRCODE = '42501';
  END IF;
  IF p_perfil_id IS NULL OR p_habilitado IS NULL THEN
    RAISE EXCEPTION 'Faltan datos: coach y habilitado' USING ERRCODE = '22023';
  END IF;
  IF p_dias IS NOT NULL AND (NOT p_habilitado OR NOT (p_dias = ANY (c_dias))) THEN
    RAISE EXCEPTION 'Elegí una de las opciones de vencimiento' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_m FROM public.organizacion_miembros m
   WHERE m.perfil_id = p_perfil_id AND m.organizacion_id = private.mi_organizacion()
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Persona inexistente' USING ERRCODE = 'P0002';
  END IF;
  IF v_m.rol <> 'COACH' OR v_m.estado <> 'ACTIVO' THEN
    RAISE EXCEPTION 'Las finanzas en solo lectura se habilitan solo a un coach activo' USING ERRCODE = '22023';
  END IF;
  -- Último día con acceso = hoy + p_dias (calendario de Buenos Aires); vence a las 00:00 del día siguiente.
  IF p_habilitado AND p_dias IS NOT NULL THEN
    v_hasta := (((now() AT TIME ZONE c_tz)::date + p_dias + 1)::timestamp AT TIME ZONE c_tz);
  END IF;
  UPDATE public.organizacion_miembros
     SET ve_finanzas = p_habilitado, ve_finanzas_hasta = v_hasta, updated_at = now()
   WHERE id = v_m.id
     AND (ve_finanzas IS DISTINCT FROM p_habilitado OR ve_finanzas_hasta IS DISTINCT FROM v_hasta);
END;
$$;
-- Dueño org_definer (GOZS-1765 lote 2): CREATE en el schema solo mientras dura el cambio (GOZS-1816).
GRANT CREATE ON SCHEMA public TO org_definer;
ALTER FUNCTION public.fijar_ve_finanzas_coach(uuid, boolean, integer) OWNER TO org_definer;
REVOKE CREATE ON SCHEMA public FROM org_definer;
REVOKE ALL ON FUNCTION public.fijar_ve_finanzas_coach(uuid, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fijar_ve_finanzas_coach(uuid, boolean, integer) TO authenticated, service_role;
COMMENT ON FUNCTION public.fijar_ve_finanzas_coach(uuid, boolean, integer) IS
  'El head coach habilita o quita finanzas en solo lectura a un COACH activo de su org. p_dias (lista cerrada; NULL = sin fecha de fin) fija el vencimiento, que calcula la base.';

-- ---------------------------------------------------------------------------
-- 4) Apagado de lo vencido (coherencia del espejo perfiles.acceso_financiero)
-- ---------------------------------------------------------------------------
-- El permiso ya no vale desde su fecha (helper de arriba). Esto solo deja la fila y su espejo diciendo lo
-- mismo: ve_finanzas = false dispara trg_organizacion_miembros_espejo_finanzas, que baja el espejo.
-- INVOKER y sin permiso para authenticated: la corre pg_cron (o service_role).
CREATE OR REPLACE FUNCTION public.apagar_ve_finanzas_vencidas()
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_n integer;
BEGIN
  UPDATE public.organizacion_miembros
     SET ve_finanzas = false, updated_at = now()
   WHERE ve_finanzas AND ve_finanzas_hasta IS NOT NULL AND ve_finanzas_hasta <= now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.apagar_ve_finanzas_vencidas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apagar_ve_finanzas_vencidas() TO service_role;
COMMENT ON FUNCTION public.apagar_ve_finanzas_vencidas() IS
  'pg_cron gozster_apagar_finanzas_vencidas: pone ve_finanzas = false en los permisos con fecha de fin ya pasada (el espejo perfiles.acceso_financiero baja por trigger). El permiso ya no valía: lo decide private.tiene_acceso_financiero().';

-- ---------------------------------------------------------------------------
-- 5) Rastro de los cambios de rol y de finanzas
-- ---------------------------------------------------------------------------
-- DEFINER del dueño de la migración, como los triggers de espejo: escribe la auditoría de la org de la fila
-- sea quien sea el que cambió la membresía (RPC de org_definer, espejo, superadmin moviendo a alguien de org
-- o pg_cron). Quién: el usuario de la sesión, si tiene perfil; sin usuario (cron) queda NULL («Sistema»).
CREATE OR REPLACE FUNCTION private.auditar_acceso_miembro()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_uid uuid := private.uid_actual();
  v_autor uuid;
  v_nombre text;
  v_motivo text;
BEGIN
  SELECT p.id INTO v_autor FROM public.perfiles p WHERE p.id = v_uid;
  SELECT COALESCE(nullif(btrim(p.nombre_completo), ''), p.email, 'una persona del equipo')
    INTO v_nombre FROM public.perfiles p WHERE p.id = NEW.perfil_id;
  v_nombre := COALESCE(v_nombre, 'una persona del equipo');

  IF NEW.rol IS DISTINCT FROM OLD.rol THEN
    v_motivo := format('Rol de %s: de %s a %s', v_nombre,
      replace(lower(OLD.rol::text), '_', ' '), replace(lower(NEW.rol::text), '_', ' '));
  ELSIF NEW.ve_finanzas AND NEW.ve_finanzas_hasta IS NOT NULL THEN
    v_motivo := format('%s ve finanzas en solo lectura hasta el %s', v_nombre,
      to_char(private.ultimo_dia_ve_finanzas(NEW.ve_finanzas_hasta), 'DD/MM/YYYY'));
  ELSIF NEW.ve_finanzas THEN
    v_motivo := format('%s ve finanzas en solo lectura, sin fecha de fin', v_nombre);
  ELSIF v_uid IS NULL AND OLD.ve_finanzas_hasta IS NOT NULL AND OLD.ve_finanzas_hasta <= now() THEN
    v_motivo := format('Vencieron las finanzas en solo lectura de %s', v_nombre);
  ELSE
    v_motivo := format('%s ya no ve finanzas', v_nombre);
  END IF;

  INSERT INTO public.auditoria_cambios (
    entidad, entidad_id, accion, motivo, autorizado_por, usuario_id, valores_anteriores, valores_nuevos,
    organizacion_id
  )
  VALUES (
    'organizacion_miembros', NEW.id, 'UPDATE', v_motivo, v_autor, v_autor,
    jsonb_build_object(
      'perfil_id', OLD.perfil_id, 'rol', OLD.rol, 've_finanzas', OLD.ve_finanzas,
      've_finanzas_hasta', private.ultimo_dia_ve_finanzas(OLD.ve_finanzas_hasta)),
    jsonb_build_object(
      'perfil_id', NEW.perfil_id, 'rol', NEW.rol, 've_finanzas', NEW.ve_finanzas,
      've_finanzas_hasta', private.ultimo_dia_ve_finanzas(NEW.ve_finanzas_hasta)),
    -- La org donde estaba el acceso: mover_persona_org cambia de org y apaga finanzas en el mismo UPDATE.
    OLD.organizacion_id
  );
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.auditar_acceso_miembro() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_organizacion_miembros_auditar_acceso ON public.organizacion_miembros;
CREATE TRIGGER trg_organizacion_miembros_auditar_acceso
  AFTER UPDATE ON public.organizacion_miembros
  FOR EACH ROW
  WHEN (
    NEW.rol IS DISTINCT FROM OLD.rol
    OR NEW.ve_finanzas IS DISTINCT FROM OLD.ve_finanzas
    OR NEW.ve_finanzas_hasta IS DISTINCT FROM OLD.ve_finanzas_hasta
  )
  EXECUTE FUNCTION private.auditar_acceso_miembro();

-- ---------------------------------------------------------------------------
-- 6) Lectura de Equipo en un solo viaje
-- ---------------------------------------------------------------------------
-- INVOKER: las filas salen con la RLS de quien llama. Además exige head coach de la organización activa
-- (el superadmin lo es en la org elegida) y, si viene p_organizacion_id, que sea esa: la org no se le cree
-- al cliente. «Alumnos» = quien entrena (public.es_alumno: rol ALUMNO o «también entrena», la misma regla del
-- directorio y de los KPIs), con membresía activa en la org y el perfil sin baja.
--   alumnos           asignados como titular, cualquiera sea su rol (el dato que ya mostraba Equipo)
--   alumnos_asignados alumnos de la org que tiene como titular o apoyo
--   alumnos_visibles  cuántos alumnos de la org ve la persona: todos si es head coach; sus asignados si es coach
--   ve_finanzas       vigente hoy (un permiso vencido sale false aunque todavía no se haya apagado)
--   ve_finanzas_hasta último día con acceso (YYYY-MM-DD, Buenos Aires); NULL = sin fecha de fin
CREATE OR REPLACE FUNCTION public.listar_equipo_org(p_organizacion_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_org uuid := private.mi_organizacion();
  v_resultado jsonb;
BEGIN
  IF private.uid_actual() IS NULL OR v_org IS NULL OR NOT private.es_head_coach()
     OR (p_organizacion_id IS NOT NULL AND p_organizacion_id IS DISTINCT FROM v_org) THEN
    RAISE EXCEPTION 'Solo un head coach ve el equipo de su organización' USING ERRCODE = '42501';
  END IF;

  -- Una sola pasada por la gente de la org (perfil sin baja); los conteos por persona salen de ahí.
  WITH gente AS MATERIALIZED (
    SELECT a.profesor_asignado_id AS titular, a.profesor_apoyo_id AS apoyo,
           (public.es_alumno(a.rol, a.tambien_entrena) AND ma.estado = 'ACTIVO') AS es_alumno
    FROM public.organizacion_miembros ma
    JOIN public.perfiles a ON a.id = ma.perfil_id
    WHERE ma.organizacion_id = v_org AND a.fecha_baja IS NULL
  ),
  total AS (
    SELECT count(*)::integer AS n FROM gente g WHERE g.es_alumno
  )
  SELECT jsonb_build_object(
    'total_alumnos', (SELECT t.n FROM total t),
    'miembros', COALESCE((
      SELECT jsonb_agg(
               jsonb_build_object(
                 'perfil_id', m.perfil_id,
                 'nombre_completo', p.nombre_completo,
                 'email', p.email,
                 'rol', m.rol,
                 'tambien_entrena', COALESCE(p.tambien_entrena, false),
                 've_finanzas', v.vigente,
                 've_finanzas_hasta', CASE WHEN v.vigente AND m.ve_finanzas_hasta IS NOT NULL
                   THEN to_char(private.ultimo_dia_ve_finanzas(m.ve_finanzas_hasta), 'YYYY-MM-DD') END,
                 'alumnos', (SELECT count(*)::integer FROM gente g WHERE g.titular = m.perfil_id),
                 'alumnos_asignados', c.asignados,
                 'alumnos_visibles', CASE WHEN m.rol = 'HEAD_COACH' THEN (SELECT t.n FROM total t) ELSE c.asignados END
               )
               ORDER BY m.rol, p.nombre_completo, m.perfil_id
             )
      FROM public.organizacion_miembros m
      JOIN public.perfiles p ON p.id = m.perfil_id
      CROSS JOIN LATERAL (
        SELECT (m.rol = 'COACH' AND m.ve_finanzas
                AND (m.ve_finanzas_hasta IS NULL OR m.ve_finanzas_hasta > now())) AS vigente
      ) v
      CROSS JOIN LATERAL (
        SELECT count(*)::integer AS asignados FROM gente g
        WHERE g.es_alumno AND (g.titular = m.perfil_id OR g.apoyo = m.perfil_id)
      ) c
      WHERE m.organizacion_id = v_org AND m.estado = 'ACTIVO' AND m.rol IN ('HEAD_COACH', 'COACH')
    ), '[]'::jsonb)
  )
  INTO v_resultado;

  RETURN v_resultado;
END;
$$;
REVOKE ALL ON FUNCTION public.listar_equipo_org(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_equipo_org(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.listar_equipo_org(uuid) IS
  'Equipo de la organización activa en una lectura: head coaches y coaches con su acceso a finanzas (vigente y hasta cuándo), el total de alumnos de la org y cuántos ve cada persona. Solo head coach.';

-- ---------------------------------------------------------------------------
-- 7) pg_cron: apagado diario de lo vencido
-- ---------------------------------------------------------------------------
-- 03:05 UTC = 00:05 en Argentina: todo permiso con fecha vence a las 00:00 de Buenos Aires.
-- Sin pg_cron (PGlite) la agenda se omite con un NOTICE; el vencimiento no depende de ella.
DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron no disponible: se omite la agenda de finanzas vencidas';
    RETURN;
  END IF;

  EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog';

  PERFORM cron.schedule(
    'gozster_apagar_finanzas_vencidas',
    '5 3 * * *',
    'SELECT public.apagar_ve_finanzas_vencidas()'
  );
END;
$cron$;

COMMIT;
