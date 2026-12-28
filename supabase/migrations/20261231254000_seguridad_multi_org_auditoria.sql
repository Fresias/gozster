-- ============================================================================
-- GOZS-1788 · Seguridad multi-org: hallazgos de la auditoría final de aislamiento (GOZS-1787).
-- Idempotente. Turno de migraciones confirmado por el PM; versión fijada 20261231254000.
--
-- 1) (#1) private.marcas_alumno_ejercicio no tenía RESTRICTIVE por org para authenticated: su
--    permisiva abre todo a es_admin() (= HEAD_COACH de cualquier org), así que vista_ranking
--    (INVOKER) le mostraba a un head coach de PIRULO las marcas de los alumnos de GOZS.
-- 2) (#2, #3) private.org_por_defecto() caía en org_gozs() sin usuario: el cron
--    aplicar_precios_vigentes escribía la auditoría de cualquier org en GOZS, y los mensajes
--    predeterminados del staff dado de alta por service_role quedaban en GOZS.
--    - aplicar_precios_vigentes: organizacion_id explícito, la del plan (pm.organizacion_id).
--    - sembrar_mensajes_predeterminados: la org del entrenador.
--    - Triggers que escriben tablas con org a partir de otra fila (precio inicial del plan,
--      precio programado, auditoría de rutinas): la org de esa fila.
--    - org_por_defecto(): ya no inventa GOZS. Con usuario, su org. Sin usuario (pg_cron,
--      service_role, el dueño de la base), solo la única org activa si hay exactamente una (una
--      base de una sola org no tiene a quién confundir: CI, seeds, prod antes de PIRULO). Con dos
--      o más orgs devuelve NULL y el NOT NULL de organizacion_id corta el INSERT, en vez de
--      asignar GOZS en silencio.
-- 3) (#10) Endurecimiento:
--    - REVOKE TRUNCATE, INSERT, UPDATE, DELETE de authenticated en platform_admins y
--      organizacion_miembros. Las escrituras legítimas van por funciones: cambiar_rol_miembro,
--      fijar_ve_finanzas_coach, baja de head coach (org_definer), completar_invitacion_org
--      (service_role) y mover_persona_org, que pasa a SECURITY DEFINER de org_definer (sin
--      BYPASSRLS) con el mismo chequeo de superadmin.
--    - private.datos_directorio: search_path fijo.
--    - private.mis_alumnos(): solo alumnos con membresía ACTIVO.
-- 4) (#6) Superadmin, excepción documentada (OK escrito del PM en GOZS-1788, pedido de Gabriel):
--    queda con perfiles.rol = ADMIN, que sale de la bandera platform_admins (espejo
--    rol_usuario_de_org de 20261231248000), y membresía ALUMNO/ACTIVO en GOZS (20261231253000).
--    No se alinean a propósito: Studio y varias RPC todavía miran perfiles.rol. Sin org elegida,
--    mi_rol_org() lo trata como HEAD_COACH de la org de su membresía; con fijar_organizacion_activa,
--    de la org elegida. Esta migración no cambia ninguno de los dos datos. Lo fija el spec
--    seguridad-multi-org-gozs-1788 ("superadmin: excepción documentada").
-- Rollback: recrear cada función con su cuerpo anterior (`git log -S '<nombre>' -- supabase/migrations`),
-- DROP POLICY marcas_alumno_ejercicio_aislamiento_org, DROP FUNCTION private.miembros_de_mi_org() y
-- GRANT INSERT, UPDATE, DELETE ON platform_admins, organizacion_miembros TO authenticated.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Marcas: aislamiento por org para authenticated
-- ---------------------------------------------------------------------------
-- Miembros de mi org activa, como conjunto. Leer organizacion_miembros con la RLS de authenticated
-- evalúa es_coach_de() por fila y multiplica las páginas que leen v_prs y obtener_alumnos_estancados
-- (marcas-incrementales-db lo mide). Como conjunto, el planificador lo resuelve una vez (hashed
-- SubPlan). DEFINER de org_definer (sin BYPASSRLS): con un usuario en sesión, la RESTRICTIVE clonada
-- de organizacion_miembros lo deja ver solo su org activa.
CREATE OR REPLACE FUNCTION private.miembros_de_mi_org()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.perfil_id FROM public.organizacion_miembros m
  WHERE m.organizacion_id = (SELECT private.mi_organizacion());
$$;
GRANT CREATE ON SCHEMA private TO org_definer;
ALTER FUNCTION private.miembros_de_mi_org() OWNER TO org_definer;
REVOKE CREATE ON SCHEMA private FROM org_definer;
REVOKE ALL ON FUNCTION private.miembros_de_mi_org() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.miembros_de_mi_org() TO authenticated, service_role;

-- Sin org activa no hay marcas ajenas que ver: mi_organizacion() explícita, como en el resto de las
-- RESTRICTIVE por org (el barrido de multi-org-aislamiento-gozs-1765 la exige).
DROP POLICY IF EXISTS marcas_alumno_ejercicio_aislamiento_org ON private.marcas_alumno_ejercicio;
CREATE POLICY marcas_alumno_ejercicio_aislamiento_org ON private.marcas_alumno_ejercicio
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    alumno_id = (SELECT auth.uid())
    OR ((SELECT private.mi_organizacion()) IS NOT NULL AND alumno_id IN (SELECT private.miembros_de_mi_org()))
  )
  WITH CHECK (
    alumno_id = (SELECT auth.uid())
    OR ((SELECT private.mi_organizacion()) IS NOT NULL AND alumno_id IN (SELECT private.miembros_de_mi_org()))
  );

-- ---------------------------------------------------------------------------
-- 2) Org por defecto sin GOZS implícito
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.org_por_defecto()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    private.mi_organizacion(),
    (SELECT m.organizacion_id FROM public.organizacion_miembros m WHERE m.perfil_id = (SELECT auth.uid())),
    -- Única org activa: con dos o más no hay org por defecto (NULL → corta el NOT NULL).
    (SELECT o.id FROM public.organizaciones o
      WHERE o.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.organizaciones o2 WHERE o2.deleted_at IS NULL AND o2.id <> o.id))
  );
$$;

-- Cron: la auditoría del aumento queda en la org del plan.
CREATE OR REPLACE FUNCTION public.aplicar_precios_vigentes(p_fecha date DEFAULT ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires'::text))::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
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
           pr.plan_membresia_id, pr.precio, pr.vigente_desde, pr.creado_por, pm.organizacion_id
    FROM public.planes_precios_aplicacion ap
    JOIN public.planes_membresia_precios pr ON pr.id = ap.precio_id
    JOIN public.planes_membresia pm ON pm.id = pr.plan_membresia_id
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
      entidad, entidad_id, accion, motivo, autorizado_por, usuario_id, valores_anteriores, valores_nuevos,
      organizacion_id
    )
    SELECT 'contrataciones', h.id, 'UPDATE',
      format('Precio nuevo del plan «%s» desde el %s',
        (SELECT pm.nombre FROM public.planes_membresia pm WHERE pm.id = r.plan_membresia_id), to_char(r.vigente_desde, 'DD/MM/YYYY')),
      r.creado_por, r.creado_por,
      jsonb_build_object('precio_pactado', h.pactado),
      jsonb_build_object('precio_pactado', h.nuevo, 'precio_id', r.precio_id),
      r.organizacion_id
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
$function$;

-- Staff nuevo (alta por invitacion-miembro con service_role): mensajes en la org del entrenador.
CREATE OR REPLACE FUNCTION private.sembrar_mensajes_predeterminados(p_entrenador uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  INSERT INTO public.mensajes_predeterminados (entrenador_id, texto, orden, organizacion_id)
  SELECT p_entrenador, v.texto, v.orden, private.org_de_perfil(p_entrenador)
  FROM (VALUES
    ('¡Buen entrenamiento!', 0),
    ('¿Cómo te sentiste hoy?', 1),
    ('Recordá renovar tu cuota', 2),
    ('Te espero en la próxima clase', 3)
  ) AS v(texto, orden)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.mensajes_predeterminados m WHERE m.entrenador_id = p_entrenador
  );
$$;

-- Precio inicial del plan: la org del plan.
CREATE OR REPLACE FUNCTION public.crear_precio_inicial_plan()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde, organizacion_id)
  VALUES (NEW.id, NEW.precio, '-infinity', NEW.organizacion_id);
  RETURN NULL;
END;
$function$;

-- Precio programado: la org del plan.
CREATE OR REPLACE FUNCTION public.programar_precio_nuevo()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.vigente_desde > '-infinity'::date THEN
    INSERT INTO public.planes_precios_aplicacion (precio_id, precio_anterior, organizacion_id)
    SELECT NEW.id, pm.precio, pm.organizacion_id FROM public.planes_membresia pm WHERE pm.id = NEW.plan_membresia_id
    ON CONFLICT (precio_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$function$;

-- Auditoría de rutinas: la org de la fila auditada (NULL → completar_organizacion_id).
CREATE OR REPLACE FUNCTION public.fn_auditar_cambio_rutina()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_usuario_id UUID;
  v_entidad_id UUID;
  v_anteriores JSONB := NULL;
  v_nuevos JSONB := NULL;
BEGIN
  -- Identificar el usuario autenticado (si existe en perfiles)
  v_usuario_id := auth.uid();
  IF v_usuario_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.perfiles WHERE id = v_usuario_id) THEN
    v_usuario_id := NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_entidad_id := NEW.id;
    v_nuevos := to_jsonb(NEW);
  ELSIF TG_OP = 'UPDATE' THEN
    v_entidad_id := NEW.id;
    v_anteriores := to_jsonb(OLD);
    v_nuevos := to_jsonb(NEW);
  ELSIF TG_OP = 'DELETE' THEN
    v_entidad_id := OLD.id;
    v_anteriores := to_jsonb(OLD);
  END IF;

  INSERT INTO public.auditoria_cambios (
    entidad,
    entidad_id,
    accion,
    motivo,
    autorizado_por,
    usuario_id,
    valores_anteriores,
    valores_nuevos,
    created_at,
    organizacion_id
  ) VALUES (
    TG_TABLE_NAME,
    v_entidad_id,
    TG_OP,
    NULL,
    v_usuario_id,
    v_usuario_id,
    v_anteriores,
    v_nuevos,
    now(),
    (COALESCE(v_nuevos, v_anteriores) ->> 'organizacion_id')::uuid
  );

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3) Endurecimiento
-- ---------------------------------------------------------------------------
REVOKE TRUNCATE, INSERT, UPDATE, DELETE ON public.platform_admins, public.organizacion_miembros FROM authenticated;

-- mover_persona_org escribía organizacion_miembros como authenticated: pasa a DEFINER de
-- org_definer (sin BYPASSRLS). Mismo cuerpo y mismos chequeos; perfiles sigue acotado a la org
-- activa del superadmin por el clon RESTRICTIVE de org_definer.
CREATE OR REPLACE FUNCTION public.mover_persona_org(p_perfil_id uuid, p_organizacion_id uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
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
GRANT CREATE ON SCHEMA public TO org_definer;
ALTER FUNCTION public.mover_persona_org(uuid, uuid) OWNER TO org_definer;
REVOKE CREATE ON SCHEMA public FROM org_definer;
REVOKE ALL ON FUNCTION public.mover_persona_org(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mover_persona_org(uuid, uuid) TO authenticated, service_role;

ALTER FUNCTION private.datos_directorio(uuid) SET search_path = '';

CREATE OR REPLACE FUNCTION private.mis_alumnos()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id
  FROM public.perfiles p
  JOIN public.organizacion_miembros m ON m.perfil_id = p.id
  WHERE (p.profesor_asignado_id = (SELECT auth.uid()) OR p.profesor_apoyo_id = (SELECT auth.uid()))
    AND m.organizacion_id = (SELECT private.mi_organizacion())
    AND m.estado = 'ACTIVO';
$$;

COMMIT;
