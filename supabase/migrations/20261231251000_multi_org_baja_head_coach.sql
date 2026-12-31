-- ============================================================================
-- GOZS-1767 · Multi-org 6/9: baja de head coach por mayoría (ADR-008 §2.5 fila 14, §2.6).
--
-- 1) bajas_head_coach + bajas_head_coach_votos: un head coach pide la baja de otro. Sea n la cantidad
--    de head coach ACTIVOS de la org (afectado incluido):
--      n = 2 → votan ambos y hacen falta los 2;
--      n > 2 → el afectado no vota y hace falta la mayoría simple de los n - 1 restantes,
--              floor((n-1)/2) + 1.
--    Quien pide cuenta como aprobado si es votante (spec GOZS-1762 §3). Un rechazo cierra el pedido y
--    avisa a quien lo pidió. El pedido vence a los 7 días sin mayoría (expira_at). El umbral y los
--    votantes se calculan con los head coach activos al momento de cada voto.
--    Al alcanzar la mayoría: soft-delete (membresía BAJA + perfiles.estado_cuenta BAJA_ADMINISTRATIVA,
--    que revoca sesiones); no se borra historial (ADR-002). La org nunca queda sin head coach: se
--    valida con FOR UPDATE sobre los head coach de la org, en la misma transacción.
-- 2) baja_directa_head_coach: el superadmin da de baja sin votación, sin dejar la org vacía.
-- 3) cambiar_rol_miembro: COACH → HEAD_COACH sin votación (fila 9). Degradar un head coach cuenta como
--    baja (§2.6, P5): el head coach no lo hace directo; el superadmin sí, con el mismo piso.
-- 4) Hallazgo #4 de la auditoría: perfiles.rol desde o hacia ADMIN ya no se cambia con una escritura
--    directa (authenticated); el DELETE de perfiles deja de ser una vía de baja; piso de un head coach
--    por org en organizacion_miembros (también contra la autodegradación).
-- Todo nuevo con RESTRICTIVE por org (y su clon para org_definer); funciones DEFINER con dueño
-- org_definer (sin BYPASSRLS), que además validan la org adentro.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Tablas
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bajas_head_coach (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE RESTRICT,
  afectado_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  solicitante_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  estado text NOT NULL DEFAULT 'PENDIENTE',
  expira_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  resuelta_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bajas_head_coach_estado CHECK (estado IN ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CANCELADA', 'VENCIDA')),
  CONSTRAINT bajas_head_coach_resuelta CHECK ((estado = 'PENDIENTE') = (resuelta_at IS NULL))
);
COMMENT ON TABLE public.bajas_head_coach IS
  'GOZS-1767 (ADR-008 §2.6): pedido de baja de un head coach. Se aprueba por mayoría y vence a los 7 días.';
CREATE UNIQUE INDEX IF NOT EXISTS bajas_head_coach_una_pendiente
  ON public.bajas_head_coach (afectado_id) WHERE estado = 'PENDIENTE';
CREATE INDEX IF NOT EXISTS idx_bajas_head_coach_organizacion_id ON public.bajas_head_coach (organizacion_id, estado);
CREATE INDEX IF NOT EXISTS idx_bajas_head_coach_afectado_id ON public.bajas_head_coach (afectado_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bajas_head_coach_solicitante_id ON public.bajas_head_coach (solicitante_id);

DROP TRIGGER IF EXISTS trg_bajas_head_coach_updated_at ON public.bajas_head_coach;
CREATE TRIGGER trg_bajas_head_coach_updated_at BEFORE UPDATE ON public.bajas_head_coach
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TABLE IF NOT EXISTS public.bajas_head_coach_votos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  baja_id uuid NOT NULL REFERENCES public.bajas_head_coach (id) ON DELETE CASCADE,
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE RESTRICT,
  votante_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  aprueba boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bajas_head_coach_votos_uno_por_votante UNIQUE (baja_id, votante_id)
);
COMMENT ON TABLE public.bajas_head_coach_votos IS
  'GOZS-1767 (ADR-008 §2.6): un voto por head coach por pedido de baja.';
CREATE INDEX IF NOT EXISTS idx_bajas_head_coach_votos_organizacion_id ON public.bajas_head_coach_votos (organizacion_id);
CREATE INDEX IF NOT EXISTS idx_bajas_head_coach_votos_votante_id ON public.bajas_head_coach_votos (votante_id);

DROP TRIGGER IF EXISTS trg_bajas_head_coach_votos_updated_at ON public.bajas_head_coach_votos;
CREATE TRIGGER trg_bajas_head_coach_votos_updated_at BEFORE UPDATE ON public.bajas_head_coach_votos
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: lectura solo head coach de la org (+ RESTRICTIVE por org); escritura solo por funciones.
-- ---------------------------------------------------------------------------
ALTER TABLE public.bajas_head_coach ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bajas_head_coach_votos ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.bajas_head_coach, public.bajas_head_coach_votos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bajas_head_coach, public.bajas_head_coach_votos TO authenticated;
GRANT ALL ON public.bajas_head_coach, public.bajas_head_coach_votos TO service_role, org_definer;

DROP POLICY IF EXISTS bajas_head_coach_select ON public.bajas_head_coach;
CREATE POLICY bajas_head_coach_select ON public.bajas_head_coach FOR SELECT TO authenticated
  USING ((SELECT private.es_head_coach()));
DROP POLICY IF EXISTS bajas_head_coach_votos_select ON public.bajas_head_coach_votos;
CREATE POLICY bajas_head_coach_votos_select ON public.bajas_head_coach_votos FOR SELECT TO authenticated
  USING ((SELECT private.es_head_coach()));

DO $$
DECLARE
  v_tabla text;
  c_expr CONSTANT text := 'organizacion_id = (SELECT private.mi_organizacion())';
BEGIN
  FOREACH v_tabla IN ARRAY ARRAY['bajas_head_coach', 'bajas_head_coach_votos'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tabla || '_aislamiento_org', v_tabla);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (%s) WITH CHECK (%s)',
      v_tabla || '_aislamiento_org', v_tabla, c_expr, c_expr);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tabla || '_org_definer', v_tabla);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO org_definer USING (true) WITH CHECK (true)',
      v_tabla || '_org_definer', v_tabla);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tabla || '_aislamiento_org_def', v_tabla);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO org_definer '
      'USING ((SELECT private.sin_usuario()) OR (%s)) WITH CHECK ((SELECT private.sin_usuario()) OR (%s))',
      v_tabla || '_aislamiento_org_def', v_tabla, c_expr, c_expr);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Push BAJA_HEAD_COACH (sin referencia: el pedido vive en bajas_head_coach)
-- ---------------------------------------------------------------------------
ALTER TABLE public.push_cola DROP CONSTRAINT IF EXISTS push_cola_tipo_check;
ALTER TABLE public.push_cola ADD CONSTRAINT push_cola_tipo_check
  CHECK (tipo IN ('MENSAJE_CHAT', 'SESION_COMPLETADA', 'ALERTA_DOLOR', 'RECORD_1RM', 'ALTA_ALUMNO', 'BAJA_HEAD_COACH'));
ALTER TABLE public.push_cola DROP CONSTRAINT IF EXISTS chk_push_cola_referencia_valida;
ALTER TABLE public.push_cola ADD CONSTRAINT chk_push_cola_referencia_valida
  CHECK ((tipo = 'MENSAJE_CHAT' AND mensaje_id IS NOT NULL)
      OR (tipo = 'SESION_COMPLETADA' AND sesion_id IS NOT NULL)
      OR tipo IN ('ALERTA_DOLOR', 'RECORD_1RM', 'ALTA_ALUMNO', 'BAJA_HEAD_COACH'));

-- ---------------------------------------------------------------------------
-- 2) Reglas (INVOKER: ven lo que deja la RLS de quien llama, o todo si llama org_definer)
-- ---------------------------------------------------------------------------
-- Umbral de §2.6: con 2, ambos; con más, mayoría simple de los n - 1 que votan. Con menos de 2, nunca.
CREATE OR REPLACE FUNCTION private.umbral_baja_head_coach(p_n integer)
RETURNS integer LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT CASE WHEN p_n < 2 THEN NULL WHEN p_n = 2 THEN 2 ELSE (p_n - 1) / 2 + 1 END;
$$;

-- Votantes: head coach activos de la org; con más de 2, sin el afectado.
CREATE OR REPLACE FUNCTION private.votantes_baja_head_coach(p_org uuid, p_afectado uuid)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH heads AS (
    SELECT m.perfil_id FROM public.organizacion_miembros m
    WHERE m.organizacion_id = p_org AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
  )
  SELECT h.perfil_id FROM heads h
  WHERE (SELECT count(*) FROM heads) <= 2 OR h.perfil_id <> p_afectado;
$$;

DO $$
DECLARE
  v_firma text;
BEGIN
  FOREACH v_firma IN ARRAY ARRAY['private.umbral_baja_head_coach(integer)', 'private.votantes_baja_head_coach(uuid, uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_firma);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role, org_definer', v_firma);
  END LOOP;
END
$$;

-- Ejecuta la baja de un head coach activo de p_org. La llaman solo funciones de org_definer.
-- Orden: primero lo que depende de la org de quien llama (pedidos, perfil), al final la membresía,
-- porque si el afectado es quien llama (último voto con n = 2) deja de tener org.
CREATE OR REPLACE FUNCTION private.ejecutar_baja_head_coach(p_org uuid, p_afectado uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_otros integer;
BEGIN
  -- Piso: bloquea a todos los head coach activos de la org (mismo orden en toda transacción).
  PERFORM 1 FROM public.organizacion_miembros m
   WHERE m.organizacion_id = p_org AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
   ORDER BY m.perfil_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.organizacion_miembros m
    WHERE m.organizacion_id = p_org AND m.perfil_id = p_afectado AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
  ) THEN
    RAISE EXCEPTION 'Esa persona no es head coach activo de tu organización' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_otros FROM public.organizacion_miembros m
   WHERE m.organizacion_id = p_org AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO' AND m.perfil_id <> p_afectado;
  IF v_otros = 0 THEN
    RAISE EXCEPTION 'La organización necesita al menos un head coach' USING ERRCODE = '22023';
  END IF;

  UPDATE public.bajas_head_coach SET estado = 'CANCELADA', resuelta_at = now()
   WHERE afectado_id = p_afectado AND estado = 'PENDIENTE';
  -- Soft-delete (ADR-001/002): sella fecha_baja y revoca sesiones (triggers existentes).
  UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA'
   WHERE id = p_afectado AND estado_cuenta IS DISTINCT FROM 'BAJA_ADMINISTRATIVA';
  UPDATE public.organizacion_miembros SET estado = 'BAJA', fecha_baja = now(), ve_finanzas = false
   WHERE perfil_id = p_afectado AND organizacion_id = p_org;
END;
$$;
REVOKE ALL ON FUNCTION private.ejecutar_baja_head_coach(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.ejecutar_baja_head_coach(uuid, uuid) TO org_definer;

-- Cuenta las aprobaciones vigentes; si alcanzan el umbral, ejecuta la baja. Devuelve true si la ejecutó.
CREATE OR REPLACE FUNCTION private.resolver_baja_head_coach(p_pedido_id uuid)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_p public.bajas_head_coach%ROWTYPE;
  v_n integer;
  v_umbral integer;
  v_aprobados integer;
BEGIN
  SELECT * INTO v_p FROM public.bajas_head_coach WHERE id = p_pedido_id;
  PERFORM 1 FROM public.organizacion_miembros m
   WHERE m.organizacion_id = v_p.organizacion_id AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
   ORDER BY m.perfil_id FOR UPDATE;
  SELECT count(*) INTO v_n FROM public.organizacion_miembros m
   WHERE m.organizacion_id = v_p.organizacion_id AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO';
  v_umbral := private.umbral_baja_head_coach(v_n);
  SELECT count(*) INTO v_aprobados FROM public.bajas_head_coach_votos v
   WHERE v.baja_id = p_pedido_id AND v.aprueba
     AND v.votante_id IN (SELECT private.votantes_baja_head_coach(v_p.organizacion_id, v_p.afectado_id));
  IF v_umbral IS NULL OR v_aprobados < v_umbral THEN
    RETURN false;
  END IF;
  UPDATE public.bajas_head_coach SET estado = 'APROBADA', resuelta_at = now() WHERE id = p_pedido_id;
  PERFORM private.ejecutar_baja_head_coach(v_p.organizacion_id, v_p.afectado_id);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION private.resolver_baja_head_coach(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.resolver_baja_head_coach(uuid) TO org_definer;

-- ---------------------------------------------------------------------------
-- 3) RPC (DEFINER, dueño org_definer: la RESTRICTIVE por org les aplica igual)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.pedir_baja_head_coach(p_perfil_id uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_yo uuid := auth.uid();
  v_org uuid := private.mi_organizacion();
  v_n integer;
  v_id uuid;
BEGIN
  IF v_yo IS NULL OR v_org IS NULL OR private.mi_rol_org() IS DISTINCT FROM 'HEAD_COACH'::public.rol_organizacion THEN
    RAISE EXCEPTION 'Solo un head coach pide la baja de otro head coach' USING ERRCODE = '42501';
  END IF;
  -- Bloquea los head coach de la org: el piso se mide con los mismos que van a votar.
  PERFORM 1 FROM public.organizacion_miembros m
   WHERE m.organizacion_id = v_org AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
   ORDER BY m.perfil_id FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM public.organizacion_miembros m
    WHERE m.perfil_id = p_perfil_id AND m.organizacion_id = v_org AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
  ) THEN
    -- Mismo mensaje para "no existe", "es de otra org" o "no es head coach": no revela otras orgs.
    RAISE EXCEPTION 'Esa persona no es head coach activo de tu organización' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_n FROM public.organizacion_miembros m
   WHERE m.organizacion_id = v_org AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO';
  IF v_n < 2 THEN
    RAISE EXCEPTION 'La organización necesita al menos un head coach' USING ERRCODE = '22023';
  END IF;

  UPDATE public.bajas_head_coach SET estado = 'VENCIDA', resuelta_at = now()
   WHERE afectado_id = p_perfil_id AND estado = 'PENDIENTE' AND expira_at <= now();
  IF EXISTS (SELECT 1 FROM public.bajas_head_coach WHERE afectado_id = p_perfil_id AND estado = 'PENDIENTE') THEN
    RAISE EXCEPTION 'Ya hay un pedido de baja pendiente para esa persona' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.bajas_head_coach (organizacion_id, afectado_id, solicitante_id)
  VALUES (v_org, p_perfil_id, v_yo)
  RETURNING id INTO v_id;

  -- Quien pide cuenta como aprobado, si vota.
  IF v_yo IN (SELECT private.votantes_baja_head_coach(v_org, p_perfil_id)) THEN
    INSERT INTO public.bajas_head_coach_votos (baja_id, organizacion_id, votante_id, aprueba)
    VALUES (v_id, v_org, v_yo, true);
  END IF;

  -- Aviso a los demás votantes.
  INSERT INTO public.push_cola (destinatario_id, tipo)
  SELECT v, 'BAJA_HEAD_COACH' FROM private.votantes_baja_head_coach(v_org, p_perfil_id) AS v WHERE v <> v_yo;

  PERFORM private.resolver_baja_head_coach(v_id);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.votar_baja_head_coach(p_pedido_id uuid, p_aprueba boolean)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_yo uuid := auth.uid();
  v_org uuid := private.mi_organizacion();
  v_p public.bajas_head_coach%ROWTYPE;
BEGIN
  IF v_yo IS NULL OR v_org IS NULL OR private.mi_rol_org() IS DISTINCT FROM 'HEAD_COACH'::public.rol_organizacion THEN
    RAISE EXCEPTION 'Solo un head coach vota una baja' USING ERRCODE = '42501';
  END IF;
  IF p_aprueba IS NULL THEN
    RAISE EXCEPTION 'Elegí aprobar o rechazar' USING ERRCODE = '22023';
  END IF;
  -- La RESTRICTIVE por org (clon de org_definer) oculta los pedidos de otra org: "no existe".
  SELECT * INTO v_p FROM public.bajas_head_coach WHERE id = p_pedido_id AND organizacion_id = v_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido de baja inexistente' USING ERRCODE = '22023';
  END IF;
  IF v_p.estado <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'El pedido de baja ya está cerrado' USING ERRCODE = '22023';
  END IF;
  IF v_p.expira_at <= now() THEN
    RAISE EXCEPTION 'El pedido venció sin mayoría' USING ERRCODE = '22023';
  END IF;
  IF v_yo NOT IN (SELECT private.votantes_baja_head_coach(v_org, v_p.afectado_id)) THEN
    RAISE EXCEPTION 'No votás en este pedido de baja' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bajas_head_coach_votos WHERE baja_id = p_pedido_id AND votante_id = v_yo) THEN
    RAISE EXCEPTION 'Ya votaste este pedido' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.bajas_head_coach_votos (baja_id, organizacion_id, votante_id, aprueba)
  VALUES (p_pedido_id, v_org, v_yo, p_aprueba);

  IF NOT p_aprueba THEN
    -- Un rechazo cierra el pedido y avisa a quien lo pidió (spec §3).
    UPDATE public.bajas_head_coach SET estado = 'RECHAZADA', resuelta_at = now() WHERE id = p_pedido_id;
    IF v_p.solicitante_id <> v_yo THEN
      INSERT INTO public.push_cola (destinatario_id, tipo) VALUES (v_p.solicitante_id, 'BAJA_HEAD_COACH');
    END IF;
    RETURN 'RECHAZADA';
  END IF;
  IF private.resolver_baja_head_coach(p_pedido_id) THEN
    RETURN 'APROBADA';
  END IF;
  RETURN 'PENDIENTE';
END;
$$;

CREATE OR REPLACE FUNCTION public.cancelar_pedido_baja(p_pedido_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_yo uuid := auth.uid();
  v_org uuid := private.mi_organizacion();
  v_p public.bajas_head_coach%ROWTYPE;
BEGIN
  IF v_yo IS NULL OR v_org IS NULL OR private.mi_rol_org() IS DISTINCT FROM 'HEAD_COACH'::public.rol_organizacion THEN
    RAISE EXCEPTION 'Solo un head coach cancela un pedido de baja' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.bajas_head_coach WHERE id = p_pedido_id AND organizacion_id = v_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido de baja inexistente' USING ERRCODE = '22023';
  END IF;
  IF v_p.solicitante_id <> v_yo AND NOT private.es_superadmin() THEN
    RAISE EXCEPTION 'Solo quien pidió la baja puede cancelarla' USING ERRCODE = '42501';
  END IF;
  IF v_p.estado <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'El pedido de baja ya está cerrado' USING ERRCODE = '22023';
  END IF;
  UPDATE public.bajas_head_coach SET estado = 'CANCELADA', resuelta_at = now() WHERE id = p_pedido_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.baja_directa_head_coach(p_perfil_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_org uuid := private.mi_organizacion();
BEGIN
  IF auth.uid() IS NULL OR NOT private.es_superadmin() THEN
    RAISE EXCEPTION 'Solo el superadmin da de baja un head coach sin votación' USING ERRCODE = '42501';
  END IF;
  IF v_org IS NULL THEN
    RAISE EXCEPTION 'Elegí primero la organización' USING ERRCODE = '22023';
  END IF;
  PERFORM private.ejecutar_baja_head_coach(v_org, p_perfil_id);
END;
$$;

-- COACH → HEAD_COACH sin votación (fila 9). HEAD_COACH → COACH cuenta como baja (§2.6): solo el
-- superadmin lo hace directo; el piso lo impone el trigger de organizacion_miembros.
CREATE OR REPLACE FUNCTION public.cambiar_rol_miembro(p_perfil_id uuid, p_rol public.rol_organizacion)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_org uuid := private.mi_organizacion();
  v_actual public.rol_organizacion;
BEGIN
  IF auth.uid() IS NULL OR v_org IS NULL OR private.mi_rol_org() IS DISTINCT FROM 'HEAD_COACH'::public.rol_organizacion THEN
    RAISE EXCEPTION 'Solo un head coach cambia el rol de un miembro' USING ERRCODE = '42501';
  END IF;
  IF p_rol IS NULL OR p_rol NOT IN ('HEAD_COACH', 'COACH') THEN
    RAISE EXCEPTION 'Elegí head coach o coach' USING ERRCODE = '22023';
  END IF;
  SELECT m.rol INTO v_actual FROM public.organizacion_miembros m
   WHERE m.perfil_id = p_perfil_id AND m.organizacion_id = v_org AND m.estado = 'ACTIVO'
   FOR UPDATE;
  IF NOT FOUND OR v_actual NOT IN ('HEAD_COACH', 'COACH') THEN
    RAISE EXCEPTION 'Esa persona no es coach ni head coach activo de tu organización' USING ERRCODE = '22023';
  END IF;
  IF v_actual = p_rol THEN
    RETURN;
  END IF;
  IF v_actual = 'HEAD_COACH' AND NOT private.es_superadmin() THEN
    RAISE EXCEPTION 'Quitarle el rol a un head coach necesita la mayoría: pedí su baja' USING ERRCODE = '42501';
  END IF;
  UPDATE public.organizacion_miembros SET rol = p_rol, ve_finanzas = false
   WHERE perfil_id = p_perfil_id AND organizacion_id = v_org;
END;
$$;

-- Dueño org_definer (GOZS-1765 lote 2): CREATE en el schema solo mientras dura el cambio.
GRANT CREATE ON SCHEMA public TO org_definer;
DO $$
DECLARE
  v_firma text;
BEGIN
  FOREACH v_firma IN ARRAY ARRAY[
    'public.pedir_baja_head_coach(uuid)', 'public.votar_baja_head_coach(uuid, boolean)',
    'public.cancelar_pedido_baja(uuid)', 'public.baja_directa_head_coach(uuid)',
    'public.cambiar_rol_miembro(uuid, public.rol_organizacion)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO org_definer', v_firma);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_firma);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_firma);
  END LOOP;
END
$$;
REVOKE CREATE ON SCHEMA public FROM org_definer;

-- Listado (INVOKER, la RLS decide: solo head coach de la org). Pendientes y, por afectado, el último
-- vencido mientras siga siendo head coach (para "Pedir de nuevo"). votos = una fila por votante.
CREATE OR REPLACE FUNCTION public.listar_pedidos_baja(p_organizacion_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid, afectado_id uuid, solicitante_id uuid, estado text, votos jsonb, necesarias integer, vence_el timestamptz
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  WITH ultimos AS (
    SELECT DISTINCT ON (b.afectado_id) b.*
    FROM public.bajas_head_coach b
    WHERE p_organizacion_id IS NULL OR b.organizacion_id = p_organizacion_id
    ORDER BY b.afectado_id, b.created_at DESC
  )
  SELECT u.id, u.afectado_id, u.solicitante_id,
         CASE WHEN u.estado = 'PENDIENTE' AND u.expira_at > now() THEN 'PENDIENTE' ELSE 'VENCIDO' END,
         COALESCE((
           SELECT jsonb_agg(jsonb_build_object(
                    'perfil_id', v,
                    'nombre', COALESCE(nullif(btrim(p.nombre_completo), ''), p.email, 'Head coach'),
                    'aprobo', COALESCE(vo.aprueba, false))
                  ORDER BY p.nombre_completo)
           FROM private.votantes_baja_head_coach(u.organizacion_id, u.afectado_id) AS v
           LEFT JOIN public.perfiles p ON p.id = v
           LEFT JOIN public.bajas_head_coach_votos vo ON vo.baja_id = u.id AND vo.votante_id = v
         ), '[]'::jsonb),
         private.umbral_baja_head_coach((
           SELECT count(*)::integer FROM public.organizacion_miembros m
           WHERE m.organizacion_id = u.organizacion_id AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
         )),
         u.expira_at
  FROM ultimos u
  WHERE (u.estado = 'PENDIENTE' OR u.estado = 'VENCIDA')
    AND EXISTS (
      SELECT 1 FROM public.organizacion_miembros m
      WHERE m.perfil_id = u.afectado_id AND m.organizacion_id = u.organizacion_id
        AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
    )
  ORDER BY u.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.listar_pedidos_baja(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_pedidos_baja(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) Hallazgo #4: rol de head coach solo por RPC, sin DELETE de perfiles, piso por org
-- ---------------------------------------------------------------------------
-- perfiles.rol desde o hacia ADMIN: una escritura directa o una RPC INVOKER (authenticated) ya no
-- puede hacerlo, tampoco el head coach (que fn_proteger_campos_perfil deja pasar). El espejo
-- (DEFINER), las RPC de org_definer y service_role quedan afuera.
-- Lo mismo para la baja de cuenta (estado_cuenta desde o hacia BAJA_ADMINISTRATIVA) de un head coach
-- activo: va por pedir_baja_head_coach o baja_directa_head_coach (QA ronda 1). A esta altura solo llegan
-- head coach (ven todas las membresías de su org) o el propio perfil (ve la suya): el coach ya lo frena
-- trg_perfiles_zz_coach_solo_entrenamiento.
CREATE OR REPLACE FUNCTION private.rol_head_coach_solo_por_rpc()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF current_user <> 'authenticated' THEN
    RETURN NEW;
  END IF;
  IF NEW.rol IS DISTINCT FROM OLD.rol
     AND 'ADMIN'::public.rol_usuario IN (OLD.rol, NEW.rol) THEN
    RAISE EXCEPTION 'El rol de head coach se cambia desde Equipo (cambio de rol o baja por mayoría)'
      USING ERRCODE = '42501';
  END IF;
  IF NEW.estado_cuenta IS DISTINCT FROM OLD.estado_cuenta
     AND 'BAJA_ADMINISTRATIVA' IN (OLD.estado_cuenta, NEW.estado_cuenta)
     AND EXISTS (
       SELECT 1 FROM public.organizacion_miembros m
       WHERE m.perfil_id = NEW.id AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
     ) THEN
    RAISE EXCEPTION 'La baja de un head coach va por la votación de Equipo (o el superadmin)'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.rol_head_coach_solo_por_rpc() FROM PUBLIC, anon, authenticated;

-- «zz_rol»: corre después de trg_perfiles_proteger_campos y trg_perfiles_zz_coach_solo_entrenamiento,
-- así sus mensajes de rechazo se conservan.
DROP TRIGGER IF EXISTS trg_perfiles_zz_rol_head_coach ON public.perfiles;
CREATE TRIGGER trg_perfiles_zz_rol_head_coach BEFORE UPDATE OF rol, estado_cuenta ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION private.rol_head_coach_solo_por_rpc();

-- DELETE de perfiles: deja de ser una vía de baja (ADR-002). Las bajas son estado_cuenta o membresía.
DROP POLICY IF EXISTS "perfiles_delete_solo_admin" ON public.perfiles;

-- Piso: con un usuario en sesión (superadmin, RPC), ninguna escritura deja una org sin head coach
-- activo, ni por baja, ni por cambio de rol (autodegradación incluida), ni por cambio de org.
-- Sin usuario (service_role, migraciones, pg_cron) no aplica, como el resto del filtro por org.
CREATE OR REPLACE FUNCTION private.piso_head_coach_por_org()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF private.sin_usuario()
     OR OLD.rol <> 'HEAD_COACH' OR OLD.estado <> 'ACTIVO'
     OR (NEW.rol = 'HEAD_COACH' AND NEW.estado = 'ACTIVO' AND NEW.organizacion_id = OLD.organizacion_id) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organizaciones o WHERE o.id = OLD.organizacion_id AND o.deleted_at IS NULL) THEN
    RETURN NEW;
  END IF;
  PERFORM 1 FROM public.organizacion_miembros m
   WHERE m.organizacion_id = OLD.organizacion_id AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
     AND m.perfil_id <> OLD.perfil_id
   ORDER BY m.perfil_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La organización necesita al menos un head coach' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.piso_head_coach_por_org() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_organizacion_miembros_piso_head_coach ON public.organizacion_miembros;
CREATE TRIGGER trg_organizacion_miembros_piso_head_coach
  BEFORE UPDATE OF rol, estado, organizacion_id ON public.organizacion_miembros
  FOR EACH ROW EXECUTE FUNCTION private.piso_head_coach_por_org();

-- ---------------------------------------------------------------------------
-- 5) Respaldo: tablas nuevas restaurables
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  c_firma CONSTANT text := 'public.restaurar_filas_respaldo(text,jsonb)';
  c_ancla CONSTANT text := '''avisos_alta_alumno'', ''ejercicios'',';
  v_def text := pg_get_functiondef(c_firma::regprocedure);
BEGIN
  IF position('bajas_head_coach' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(c_ancla IN v_def) = 0 THEN
    RAISE EXCEPTION '% no contiene el anclaje esperado', c_firma;
  END IF;
  EXECUTE replace(
    v_def, c_ancla,
    '''avisos_alta_alumno'', ''bajas_head_coach'', ''bajas_head_coach_votos'', ''ejercicios'','
  );
END;
$$;

COMMIT;
