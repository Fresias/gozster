-- ============================================================================
-- GOZS-1766 · Multi-org 5/9: invitaciones por mail con rol y avisos de alta (ADR-008 §2.2, §2.5).
--
-- 1) invitaciones: el HEAD_COACH invita con rol HEAD_COACH, COACH o ALUMNO; el COACH solo ALUMNO,
--    que queda asignado a él (fila 10). La base lo rechaza, no solo la UI. Una persona, una org:
--    si el mail ya es de otra org (o tiene una invitación pendiente en otra), error genérico sin
--    decir cuál. invitar_miembro_org es SECURITY DEFINER con dueño org_definer (sin BYPASSRLS); la
--    consulta del mail entre orgs la hace private.preparar_email_invitacion, que solo ejecuta
--    org_definer (nunca authenticated).
--    Aceptar: la Edge Function invitacion-miembro (token de un solo uso, hash en token_hash) crea la
--    cuenta y llama a completar_invitacion_org (solo service_role), que deja la membresía con la org
--    y el rol de la invitación.
-- 2) avisos_alta_alumno: alta de un alumno por un COACH → un aviso por head coach activo de la org
--    (aviso en Studio) y un push ALTA_ALUMNO (fila 18). Cobro pendiente: el aviso lleva la suma de
--    cobros PENDIENTE/VENCIDO del alumno; sin cobros, NULL (la UI nunca muestra $0).
-- 3) COACH no da de baja ni modifica (filas 11 y 13): un trigger en perfiles rechaza que un COACH
--    cambie en un perfil ajeno algo que no sea de entrenamiento (nivel de vista, peso, sexo,
--    cuestionario, último entreno). Aplica a escrituras directas y RPC INVOKER (actualizar_perfil_alumno).
-- 4) mover_persona_org: el superadmin mueve una persona a otra org (fila 2). El historial queda en la
--    org vieja (ADR-008 P2); se cortan los vínculos de coach que cruzarían orgs.
-- Todo nuevo con RESTRICTIVE por org (y su clon para org_definer).
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Tablas
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invitaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE RESTRICT,
  email text NOT NULL,
  rol public.rol_organizacion NOT NULL,
  tambien_entrena boolean NOT NULL DEFAULT false,
  profesor_asignado_id uuid REFERENCES public.perfiles (id) ON DELETE SET NULL,
  invitado_por uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  estado text NOT NULL DEFAULT 'PENDIENTE',
  token_hash text,
  expira_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  aceptada_por uuid REFERENCES public.perfiles (id) ON DELETE SET NULL,
  aceptada_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invitaciones_estado CHECK (estado IN ('PENDIENTE', 'ACEPTADA', 'VENCIDA', 'CANCELADA')),
  CONSTRAINT invitaciones_email_normalizado CHECK (email = lower(btrim(email)) AND email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  CONSTRAINT invitaciones_tambien_entrena_staff CHECK (NOT tambien_entrena OR rol <> 'ALUMNO'),
  CONSTRAINT invitaciones_profesor_solo_alumno CHECK (profesor_asignado_id IS NULL OR rol = 'ALUMNO'),
  CONSTRAINT invitaciones_aceptada_con_persona CHECK ((estado = 'ACEPTADA') = (aceptada_por IS NOT NULL OR aceptada_at IS NOT NULL))
);
COMMENT ON TABLE public.invitaciones IS
  'GOZS-1766 (ADR-008 §2.2): invitación por mail con rol destino. Una pendiente por mail en toda la plataforma (una persona, una org).';
CREATE UNIQUE INDEX IF NOT EXISTS invitaciones_una_pendiente_por_email
  ON public.invitaciones (email) WHERE estado = 'PENDIENTE';
CREATE UNIQUE INDEX IF NOT EXISTS invitaciones_token_hash ON public.invitaciones (token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_invitaciones_organizacion_id ON public.invitaciones (organizacion_id, estado);
CREATE INDEX IF NOT EXISTS idx_invitaciones_invitado_por ON public.invitaciones (invitado_por);
CREATE INDEX IF NOT EXISTS idx_invitaciones_profesor_asignado_id ON public.invitaciones (profesor_asignado_id);
CREATE INDEX IF NOT EXISTS idx_invitaciones_aceptada_por ON public.invitaciones (aceptada_por);

DROP TRIGGER IF EXISTS trg_invitaciones_updated_at ON public.invitaciones;
CREATE TRIGGER trg_invitaciones_updated_at BEFORE UPDATE ON public.invitaciones
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE TABLE IF NOT EXISTS public.avisos_alta_alumno (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE RESTRICT,
  destinatario_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  coach_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  alumno_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  descartado_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT avisos_alta_alumno_uno_por_destinatario UNIQUE (destinatario_id, alumno_id)
);
COMMENT ON TABLE public.avisos_alta_alumno IS
  'GOZS-1766 (ADR-008 §2.5 fila 18): aviso al head coach cuando un COACH da de alta un alumno. Uno por head coach.';
CREATE INDEX IF NOT EXISTS idx_avisos_alta_alumno_organizacion_id ON public.avisos_alta_alumno (organizacion_id);
CREATE INDEX IF NOT EXISTS idx_avisos_alta_alumno_coach_id ON public.avisos_alta_alumno (coach_id);
CREATE INDEX IF NOT EXISTS idx_avisos_alta_alumno_alumno_id ON public.avisos_alta_alumno (alumno_id);

DROP TRIGGER IF EXISTS trg_avisos_alta_alumno_updated_at ON public.avisos_alta_alumno;
CREATE TRIGGER trg_avisos_alta_alumno_updated_at BEFORE UPDATE ON public.avisos_alta_alumno
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: lectura por rol + RESTRICTIVE por org; escritura solo por funciones.
-- ---------------------------------------------------------------------------
ALTER TABLE public.invitaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.avisos_alta_alumno ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.invitaciones, public.avisos_alta_alumno FROM PUBLIC, anon, authenticated;
-- invitaciones: por columnas, sin token_hash (el hash del token de aceptación nunca sale por la API).
GRANT SELECT (id, organizacion_id, email, rol, tambien_entrena, profesor_asignado_id, invitado_por, estado,
  expira_at, aceptada_por, aceptada_at, created_at, updated_at) ON public.invitaciones TO authenticated;
GRANT SELECT ON public.avisos_alta_alumno TO authenticated;
-- Descartar un aviso: solo la marca (descartar_aviso_alta_alumno, INVOKER).
GRANT UPDATE (descartado_at) ON public.avisos_alta_alumno TO authenticated;
GRANT ALL ON public.invitaciones, public.avisos_alta_alumno TO service_role, org_definer;

-- invitaciones: el head coach ve las de su org; el coach, las que mandó él.
DROP POLICY IF EXISTS invitaciones_select ON public.invitaciones;
CREATE POLICY invitaciones_select ON public.invitaciones FOR SELECT TO authenticated
  USING ((SELECT private.es_head_coach()) OR invitado_por = (SELECT auth.uid()));

-- avisos: cada head coach ve y descarta los suyos.
DROP POLICY IF EXISTS avisos_alta_alumno_select ON public.avisos_alta_alumno;
CREATE POLICY avisos_alta_alumno_select ON public.avisos_alta_alumno FOR SELECT TO authenticated
  USING (destinatario_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS avisos_alta_alumno_update ON public.avisos_alta_alumno;
CREATE POLICY avisos_alta_alumno_update ON public.avisos_alta_alumno FOR UPDATE TO authenticated
  USING (destinatario_id = (SELECT auth.uid())) WITH CHECK (destinatario_id = (SELECT auth.uid()));

-- Aislamiento por org (mismo patrón que GOZS-1765 lotes 1 y 2). Sin «OR alumno_id = auth.uid()»:
-- el alumno no lee avisos sobre él.
DO $$
DECLARE
  v_tabla text;
  c_expr CONSTANT text := 'organizacion_id = (SELECT private.mi_organizacion())';
BEGIN
  FOREACH v_tabla IN ARRAY ARRAY['invitaciones', 'avisos_alta_alumno'] LOOP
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
-- Push ALTA_ALUMNO (sin referencia: el aviso vive en avisos_alta_alumno)
-- ---------------------------------------------------------------------------
ALTER TABLE public.push_cola DROP CONSTRAINT IF EXISTS push_cola_tipo_check;
ALTER TABLE public.push_cola ADD CONSTRAINT push_cola_tipo_check
  CHECK (tipo IN ('MENSAJE_CHAT', 'SESION_COMPLETADA', 'ALERTA_DOLOR', 'RECORD_1RM', 'ALTA_ALUMNO'));
ALTER TABLE public.push_cola DROP CONSTRAINT IF EXISTS chk_push_cola_referencia_valida;
ALTER TABLE public.push_cola ADD CONSTRAINT chk_push_cola_referencia_valida
  CHECK ((tipo = 'MENSAJE_CHAT' AND mensaje_id IS NOT NULL)
      OR (tipo = 'SESION_COMPLETADA' AND sesion_id IS NOT NULL)
      OR tipo IN ('ALERTA_DOLOR', 'RECORD_1RM', 'ALTA_ALUMNO'));

-- ---------------------------------------------------------------------------
-- 2) Mail entre orgs: solo lo consulta org_definer (desde invitar_miembro_org)
-- ---------------------------------------------------------------------------
-- Devuelve 'LIBRE', 'DUPLICADO' (persona o invitación pendiente en mi org, o cuenta sin org) u
-- 'OTRA_ORG'. Antes vence las invitaciones pendientes expiradas de ese mail.
CREATE OR REPLACE FUNCTION private.preparar_email_invitacion(p_email text, p_org uuid)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_org uuid;
BEGIN
  UPDATE public.invitaciones SET estado = 'VENCIDA', token_hash = NULL
   WHERE email = p_email AND estado = 'PENDIENTE' AND expira_at <= now();

  SELECT m.organizacion_id INTO v_org
  FROM public.perfiles p JOIN public.organizacion_miembros m ON m.perfil_id = p.id
  WHERE lower(p.email) = p_email
  LIMIT 1;
  IF FOUND THEN
    RETURN CASE WHEN v_org = p_org THEN 'DUPLICADO' ELSE 'OTRA_ORG' END;
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users u WHERE lower(u.email) = p_email) THEN
    RETURN 'DUPLICADO';
  END IF;

  SELECT i.organizacion_id INTO v_org FROM public.invitaciones i WHERE i.email = p_email AND i.estado = 'PENDIENTE';
  IF FOUND THEN
    RETURN CASE WHEN v_org = p_org THEN 'DUPLICADO' ELSE 'OTRA_ORG' END;
  END IF;
  RETURN 'LIBRE';
END;
$$;
REVOKE ALL ON FUNCTION private.preparar_email_invitacion(text, uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.preparar_email_invitacion(text, uuid) TO org_definer;

-- ---------------------------------------------------------------------------
-- 3) Invitar (DEFINER, dueño org_definer) y listar (INVOKER, la RLS decide)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invitar_miembro_org(
  p_email text,
  p_rol public.rol_organizacion,
  p_tambien_entrena boolean DEFAULT false,
  p_organizacion_id uuid DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_yo uuid := auth.uid();
  v_org uuid := private.mi_organizacion();
  v_rol_yo public.rol_organizacion := private.mi_rol_org();
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_estado text;
  v_profesor uuid;
  v_id uuid;
BEGIN
  IF v_yo IS NULL OR v_org IS NULL OR v_rol_yo IS NULL OR v_rol_yo = 'ALUMNO' THEN
    RAISE EXCEPTION 'No tenés permiso para invitar' USING ERRCODE = '42501';
  END IF;
  IF p_organizacion_id IS NOT NULL AND p_organizacion_id <> v_org THEN
    RAISE EXCEPTION 'Solo podés invitar a tu organización' USING ERRCODE = '42501';
  END IF;
  IF p_rol IS NULL THEN
    RAISE EXCEPTION 'Elegí el rol' USING ERRCODE = '22023';
  END IF;
  -- ADR-008 §2.5 fila 10: el coach solo invita alumnos.
  IF v_rol_yo = 'COACH' AND p_rol <> 'ALUMNO' THEN
    RAISE EXCEPTION 'Un coach solo puede invitar alumnos' USING ERRCODE = '42501';
  END IF;
  IF v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'Ingresá un mail válido.' USING ERRCODE = '22023';
  END IF;

  v_estado := private.preparar_email_invitacion(v_email, v_org);
  IF v_estado = 'OTRA_ORG' THEN
    -- Genérico: no dice cuál.
    RAISE EXCEPTION 'Esa persona ya pertenece a otra organización.' USING ERRCODE = '23505';
  ELSIF v_estado = 'DUPLICADO' THEN
    RAISE EXCEPTION 'Ya hay una invitación o una persona con ese mail.' USING ERRCODE = '23505';
  END IF;

  -- El alumno queda asignado a quien invita, si es de la org (el superadmin puede no serlo).
  IF p_rol = 'ALUMNO' AND private.org_de_perfil(v_yo) = v_org THEN
    v_profesor := v_yo;
  END IF;

  INSERT INTO public.invitaciones (organizacion_id, email, rol, tambien_entrena, profesor_asignado_id, invitado_por)
  VALUES (v_org, v_email, p_rol, p_rol <> 'ALUMNO' AND coalesce(p_tambien_entrena, false), v_profesor, v_yo)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
-- Dueño org_definer (GOZS-1765 lote 2): CREATE en el schema solo mientras dura el cambio.
GRANT CREATE ON SCHEMA public TO org_definer;
ALTER FUNCTION public.invitar_miembro_org(text, public.rol_organizacion, boolean, uuid) OWNER TO org_definer;
REVOKE CREATE ON SCHEMA public FROM org_definer;
REVOKE ALL ON FUNCTION public.invitar_miembro_org(text, public.rol_organizacion, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invitar_miembro_org(text, public.rol_organizacion, boolean, uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.listar_invitaciones_org(p_organizacion_id uuid DEFAULT NULL)
RETURNS TABLE (id uuid, email text, rol public.rol_organizacion, expira_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT i.id, i.email, i.rol, i.expira_at
  FROM public.invitaciones i
  WHERE i.estado = 'PENDIENTE' AND i.expira_at > now()
    AND (p_organizacion_id IS NULL OR i.organizacion_id = p_organizacion_id)
  ORDER BY i.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.listar_invitaciones_org(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_invitaciones_org(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) Avisos de alta (registrar solo service_role; listar/descartar INVOKER)
-- ---------------------------------------------------------------------------
-- Lo llaman la Edge Function alta-alumno-directa y completar_invitacion_org. Solo avisa si quien da
-- el alta es COACH activo, el alumno es de su org y quedó asignado a él. Devuelve cuántos avisos creó.
CREATE OR REPLACE FUNCTION public.registrar_aviso_alta_alumno(p_alumno_id uuid, p_coach_id uuid)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_n integer;
BEGIN
  SELECT m.organizacion_id INTO v_org FROM public.organizacion_miembros m
  WHERE m.perfil_id = p_coach_id AND m.estado = 'ACTIVO' AND m.rol = 'COACH';
  IF NOT FOUND THEN
    RETURN 0;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.organizacion_miembros a JOIN public.perfiles p ON p.id = a.perfil_id
    WHERE a.perfil_id = p_alumno_id AND a.organizacion_id = v_org AND a.rol = 'ALUMNO'
      AND p.profesor_asignado_id = p_coach_id
  ) THEN
    RETURN 0;
  END IF;

  WITH nuevos AS (
    INSERT INTO public.avisos_alta_alumno (organizacion_id, destinatario_id, coach_id, alumno_id)
    SELECT v_org, h.perfil_id, p_coach_id, p_alumno_id
    FROM public.organizacion_miembros h
    WHERE h.organizacion_id = v_org AND h.rol = 'HEAD_COACH' AND h.estado = 'ACTIVO'
    ON CONFLICT (destinatario_id, alumno_id) DO NOTHING
    RETURNING destinatario_id
  )
  INSERT INTO public.push_cola (destinatario_id, tipo)
  SELECT destinatario_id, 'ALTA_ALUMNO' FROM nuevos;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;
REVOKE ALL ON FUNCTION public.registrar_aviso_alta_alumno(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.registrar_aviso_alta_alumno(uuid, uuid) TO service_role;

-- Se ocultan los descartados y los de alumnos con un pago registrado después del aviso (spec §4).
CREATE OR REPLACE FUNCTION public.listar_avisos_alta_alumno()
RETURNS TABLE (
  id uuid, coach_id uuid, coach_nombre text, alumno_id uuid, alumno_nombre text,
  monto_pendiente numeric, created_at timestamptz
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT a.id, a.coach_id,
         coalesce(nullif(btrim(c.nombre_completo), ''), c.email, 'Un coach'),
         a.alumno_id,
         coalesce(nullif(btrim(al.nombre_completo), ''), al.email, 'Alumno nuevo'),
         (SELECT nullif(sum(co.monto), 0) FROM public.cobros co
           WHERE co.alumno_id = a.alumno_id AND co.estado IN ('PENDIENTE', 'VENCIDO')),
         a.created_at
  FROM public.avisos_alta_alumno a
  LEFT JOIN public.perfiles c ON c.id = a.coach_id
  LEFT JOIN public.perfiles al ON al.id = a.alumno_id
  WHERE a.destinatario_id = (SELECT auth.uid()) AND a.descartado_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.pagos pg WHERE pg.alumno_id = a.alumno_id AND pg.created_at >= a.created_at)
  ORDER BY a.created_at DESC;
$$;
REVOKE ALL ON FUNCTION public.listar_avisos_alta_alumno() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_avisos_alta_alumno() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.descartar_aviso_alta_alumno(p_aviso_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  UPDATE public.avisos_alta_alumno SET descartado_at = now()
   WHERE id = p_aviso_id AND destinatario_id = (SELECT auth.uid()) AND descartado_at IS NULL;
  IF NOT FOUND AND NOT EXISTS (
    SELECT 1 FROM public.avisos_alta_alumno WHERE id = p_aviso_id AND destinatario_id = (SELECT auth.uid())
  ) THEN
    RAISE EXCEPTION 'Aviso inexistente' USING ERRCODE = 'P0002';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.descartar_aviso_alta_alumno(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.descartar_aviso_alta_alumno(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5) Aceptar (solo service_role: la Edge Function invitacion-miembro, después de crear la cuenta)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.completar_invitacion_org(p_invitacion_id uuid, p_perfil_id uuid)
RETURNS public.rol_organizacion LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_inv public.invitaciones%ROWTYPE;
  v_perfil public.perfiles%ROWTYPE;
  v_org_actual uuid;
BEGIN
  SELECT * INTO v_inv FROM public.invitaciones WHERE id = p_invitacion_id FOR UPDATE;
  IF NOT FOUND OR v_inv.estado <> 'PENDIENTE' OR v_inv.expira_at <= now() THEN
    RAISE EXCEPTION 'La invitación no es válida o venció' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_perfil FROM public.perfiles WHERE id = p_perfil_id;
  IF NOT FOUND OR lower(v_perfil.email) IS DISTINCT FROM v_inv.email THEN
    RAISE EXCEPTION 'La invitación es para otro mail' USING ERRCODE = '22023';
  END IF;
  -- Una persona, una org: una membresía en otra org nunca se mueve por invitación, sea cual sea la fecha
  -- del perfil (eso lo hace solo el superadmin con mover_persona_org). La cuenta nace con la org de la
  -- invitación (app_metadata.organizacion_id, que fija la Edge Function de GOZS-1781).
  SELECT m.organizacion_id INTO v_org_actual FROM public.organizacion_miembros m WHERE m.perfil_id = p_perfil_id FOR UPDATE;
  IF FOUND AND v_org_actual IS DISTINCT FROM v_inv.organizacion_id THEN
    RAISE EXCEPTION 'Esa persona ya pertenece a otra organización.' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol)
  VALUES (p_perfil_id, v_inv.organizacion_id, v_inv.rol)
  ON CONFLICT (perfil_id) DO UPDATE
    SET rol = EXCLUDED.rol, estado = 'ACTIVO', fecha_baja = NULL, ve_finanzas = false;

  IF v_inv.rol = 'ALUMNO' THEN
    UPDATE public.perfiles SET profesor_asignado_id = v_inv.profesor_asignado_id WHERE id = p_perfil_id;
  ELSIF v_inv.tambien_entrena THEN
    -- GOZS-1530: el staff que también entrena es su propio titular hasta que elija otro.
    UPDATE public.perfiles SET tambien_entrena = true, profesor_asignado_id = p_perfil_id WHERE id = p_perfil_id;
  END IF;

  UPDATE public.invitaciones
     SET estado = 'ACEPTADA', aceptada_por = p_perfil_id, aceptada_at = now(), token_hash = NULL
   WHERE id = p_invitacion_id;

  IF v_inv.rol = 'ALUMNO' AND v_inv.profesor_asignado_id IS NOT NULL THEN
    PERFORM public.registrar_aviso_alta_alumno(p_perfil_id, v_inv.profesor_asignado_id);
  END IF;
  RETURN v_inv.rol;
END;
$$;
REVOKE ALL ON FUNCTION public.completar_invitacion_org(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.completar_invitacion_org(uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 6) COACH sin baja ni modificación de perfiles ajenos (solo campos de entrenamiento)
-- ---------------------------------------------------------------------------
-- current_user = 'authenticated': escrituras directas y RPC INVOKER. Las DEFINER (org_definer) y
-- service_role (Edge Functions) quedan afuera: las de finanzas y membresía son de GOZS-1768.
CREATE OR REPLACE FUNCTION private.coach_solo_entrenamiento_en_perfiles()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  c_entrenamiento CONSTANT text[] := ARRAY[
    'nivel_vista_alumno', 'peso_corporal_kg', 'sexo', 'ultimo_entreno_at', 'cuestionario_requerido', 'updated_at'
  ];
BEGIN
  IF current_user <> 'authenticated' OR NEW.id = (SELECT auth.uid()) THEN
    RETURN NEW;
  END IF;
  IF private.mi_rol_org() IS DISTINCT FROM 'COACH'::public.rol_organizacion THEN
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - c_entrenamiento) IS DISTINCT FROM (to_jsonb(OLD) - c_entrenamiento) THEN
    RAISE EXCEPTION 'Un coach no da de baja ni modifica los datos de un alumno' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.coach_solo_entrenamiento_en_perfiles() FROM PUBLIC, anon, authenticated;

-- «zz»: corre después de los BEFORE existentes (orden alfabético), así trg_perfiles_proteger_campos sigue dando
-- su mensaje propio (rol, asignación) y este solo agrega lo que aquel permitía al coach.
DROP TRIGGER IF EXISTS trg_perfiles_zz_coach_solo_entrenamiento ON public.perfiles;
CREATE TRIGGER trg_perfiles_zz_coach_solo_entrenamiento BEFORE UPDATE ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION private.coach_solo_entrenamiento_en_perfiles();

-- ---------------------------------------------------------------------------
-- 7) El superadmin mueve una persona a otra org (INVOKER: la RLS de membresías exige superadmin)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.mover_persona_org(p_perfil_id uuid, p_organizacion_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_m public.organizacion_miembros%ROWTYPE;
BEGIN
  IF NOT private.es_superadmin() THEN
    RAISE EXCEPTION 'Solo el superadmin mueve personas entre organizaciones' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_m FROM public.organizacion_miembros WHERE perfil_id = p_perfil_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Persona inexistente' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organizaciones o WHERE o.id = p_organizacion_id AND o.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Organización inexistente' USING ERRCODE = '22023';
  END IF;
  IF v_m.organizacion_id = p_organizacion_id THEN
    RAISE EXCEPTION 'La persona ya está en esa organización' USING ERRCODE = '22023';
  END IF;
  -- Los vínculos de la org vieja se cortan con la org de la persona activa (RLS de perfiles).
  IF v_m.organizacion_id IS DISTINCT FROM private.mi_organizacion() THEN
    RAISE EXCEPTION 'Elegí primero la organización de la persona' USING ERRCODE = '42501';
  END IF;
  IF v_m.rol = 'HEAD_COACH' AND v_m.estado = 'ACTIVO' AND NOT EXISTS (
    SELECT 1 FROM public.organizacion_miembros h
    WHERE h.organizacion_id = v_m.organizacion_id AND h.rol = 'HEAD_COACH' AND h.estado = 'ACTIVO'
      AND h.perfil_id <> p_perfil_id
    FOR UPDATE
  ) THEN
    RAISE EXCEPTION 'La organización necesita al menos un head coach' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.perfiles SET profesor_apoyo_id = NULL WHERE profesor_apoyo_id = p_perfil_id;
  UPDATE public.perfiles SET profesor_asignado_id = NULL WHERE profesor_asignado_id = p_perfil_id AND id <> p_perfil_id;
  UPDATE public.perfiles SET profesor_asignado_id = NULL, profesor_apoyo_id = NULL WHERE id = p_perfil_id;
  UPDATE public.organizacion_miembros SET organizacion_id = p_organizacion_id, ve_finanzas = false
   WHERE perfil_id = p_perfil_id;
END;
$$;
REVOKE ALL ON FUNCTION public.mover_persona_org(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mover_persona_org(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8) Respaldo: tablas nuevas restaurables
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  c_firma CONSTANT text := 'public.restaurar_filas_respaldo(text,jsonb)';
  c_ancla CONSTANT text := '''organizacion_miembros'', ''ejercicios'',';
  v_def text := pg_get_functiondef(c_firma::regprocedure);
BEGIN
  IF position('avisos_alta_alumno' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(c_ancla IN v_def) = 0 THEN
    RAISE EXCEPTION '% no contiene el anclaje esperado', c_firma;
  END IF;
  EXECUTE replace(
    v_def, c_ancla,
    '''organizacion_miembros'', ''invitaciones'', ''avisos_alta_alumno'', ''ejercicios'','
  );
END;
$$;

COMMIT;
