-- ============================================================================
-- GOZS-1765 · Multi-org 4/9, lote 1: aislamiento por organización en RLS (ADR-008 §2.4).
--
-- Estrategia: no se recrea ninguna política permisiva existente (son 81 con es_admin()/
-- es_entrenador_*()/mis_alumnos()). Se hacen dos cosas que juntas aíslan por org sin dejar
-- ninguna tabla sin RLS en ningún momento:
--
-- A) Helpers de rol, mismo nombre y mismo OID (CREATE OR REPLACE), cuerpo por org (§2.4.1):
--    es_admin()                → HEAD_COACH de mi org (el superadmin actúa como HEAD_COACH de la
--                                org que tiene activa).
--    es_entrenador_o_admin()   → HEAD_COACH o COACH de mi org.
--    es_entrenador_de(alumno)  → es_coach_de(alumno): asignado (titular o apoyo) y misma org.
--    mis_alumnos(), mis_alumnos_finanzas(), es_entrenador_financiero_de(): + misma org.
--    La semántica financiera (ve_finanzas, KPIs por asignados) es GOZS-1768: acá solo se acota a la org.
-- B) Una política RESTRICTIVE `<tabla>_aislamiento_org` por tabla de negocio: se combina con AND
--    con las permisivas de hoy. Con una sola org (prod) es verdadera para todas las filas y no
--    cambia lo que ve nadie; con dos orgs corta cualquier fila de la otra org.
--      organizacion_id = mi_organizacion()   [OR alumno_id = auth.uid() en tablas con alumno:
--                                             el alumno siempre ve lo suyo, ADR-008 P2]
--    perfiles / errores_app / consentimientos_datos: la org sale de organizacion_miembros (private.org_de_perfil).
--    ejercicios: el catálogo global (organizacion_id NULL) se lee; solo el superadmin lo escribe
--    (matriz fila 20). La habilitación por feature es GOZS-1768.
--    feriados: global (P8); solo escriben el superadmin y el staff de GOZS (comportamiento actual).
--    storage videos-series: el dueño de la carpeta tiene que ser de mi org.
--
-- C) Org activa del superadmin (private.superadmin_org_activa + `fijar_organizacion_activa`, contrato que espera la UI de
--    GOZS-1769): mi_organizacion() devuelve la org elegida y mi_rol_org() HEAD_COACH. Así el
--    superadmin "ve todo y filtra por org" con la misma RLS, sin una puerta aparte.
-- D) Espejo perfiles.rol ↔ organizacion_miembros.rol (§2.4.2): HEAD_COACH o superadmin → ADMIN,
--    COACH → ENTRENADOR, ALUMNO → ALUMNO, en los dos sentidos y con guarda contra recursión.
--    Un perfil nuevo entra a la org de raw_app_meta_data.organizacion_id (la fija la Edge Function
--    de alta con la org de quien da el alta) o a la org por defecto.
--    Sincronización inicial: deja perfiles.rol igual al rol de la org (Gonzalo HEAD_COACH → ADMIN).
--
-- Fuera de este lote (lote 2, GOZS-1765): RPC y vistas SECURITY DEFINER (KPIs, dataset de Studio,
-- ranking, sync), que no pasan por la RLS. El candado de segunda org sigue cerrado en prod.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- C) Org activa del superadmin
-- ---------------------------------------------------------------------------
-- Tabla de configuración fuera de la API, como private.plataforma_config: sin FK (mi_organizacion()
-- la cruza con organizaciones y platform_admins), así no entra al respaldo, la réplica ni el reset
-- de dogfood, que recorren public. Solo la escribe fijar_organizacion_activa().
CREATE TABLE IF NOT EXISTS private.superadmin_org_activa (
  user_id uuid PRIMARY KEY,
  organizacion_id uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE private.superadmin_org_activa IS
  'GOZS-1765 (ADR-008): org que el superadmin está mirando. mi_organizacion() la devuelve.';
ALTER TABLE private.superadmin_org_activa ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.superadmin_org_activa FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- A) Helpers de org (mismo OID)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.mi_organizacion()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT a.organizacion_id
       FROM private.superadmin_org_activa a
       JOIN public.platform_admins pa ON pa.user_id = a.user_id
       JOIN public.organizaciones o ON o.id = a.organizacion_id AND o.deleted_at IS NULL
      WHERE a.user_id = (SELECT auth.uid())),
    (SELECT m.organizacion_id
       FROM public.organizacion_miembros m
       JOIN public.organizaciones o ON o.id = m.organizacion_id
      WHERE m.perfil_id = (SELECT auth.uid())
        AND m.estado = 'ACTIVO'
        AND o.deleted_at IS NULL)
  );
$$;

CREATE OR REPLACE FUNCTION private.mi_rol_org()
RETURNS public.rol_organizacion LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE
    WHEN private.es_superadmin() AND private.mi_organizacion() IS NOT NULL THEN 'HEAD_COACH'::public.rol_organizacion
    ELSE (
      SELECT m.rol
      FROM public.organizacion_miembros m
      JOIN public.organizaciones o ON o.id = m.organizacion_id
      WHERE m.perfil_id = (SELECT auth.uid())
        AND m.estado = 'ACTIVO'
        AND o.deleted_at IS NULL
    )
  END;
$$;

-- Org de un perfil cualquiera (para perfiles/errores_app, que no tienen organizacion_id).
CREATE OR REPLACE FUNCTION private.org_de_perfil(p_perfil_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.organizacion_id FROM public.organizacion_miembros m WHERE m.perfil_id = p_perfil_id;
$$;

CREATE OR REPLACE FUNCTION private.org_gozs()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT o.id FROM public.organizaciones o WHERE o.slug = 'gozs' AND o.deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION private.org_por_defecto()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    private.mi_organizacion(),
    (SELECT m.organizacion_id FROM public.organizacion_miembros m WHERE m.perfil_id = (SELECT auth.uid())),
    private.org_gozs()
  );
$$;

-- Helpers de rol de hoy, mismo OID: las políticas existentes toman el cuerpo nuevo sin recrearse.
CREATE OR REPLACE FUNCTION private.es_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT private.es_head_coach();
$$;

CREATE OR REPLACE FUNCTION private.es_entrenador_o_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(private.mi_rol_org() IN ('HEAD_COACH', 'COACH'), false);
$$;

CREATE OR REPLACE FUNCTION private.es_entrenador_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT private.es_coach_de(p_alumno_id);
$$;

CREATE OR REPLACE FUNCTION private.mis_alumnos()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id
  FROM public.perfiles p
  JOIN public.organizacion_miembros m ON m.perfil_id = p.id
  WHERE (p.profesor_asignado_id = (SELECT auth.uid()) OR p.profesor_apoyo_id = (SELECT auth.uid()))
    AND m.organizacion_id = (SELECT private.mi_organizacion());
$$;

CREATE OR REPLACE FUNCTION private.mis_alumnos_finanzas()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT p.id
  FROM public.perfiles p
  JOIN public.organizacion_miembros m ON m.perfil_id = p.id
  WHERE (SELECT private.tiene_acceso_financiero())
    AND m.organizacion_id = (SELECT private.mi_organizacion())
    AND (
      p.profesor_asignado_id = (SELECT auth.uid())
      OR p.profesor_apoyo_id = (SELECT auth.uid())
      OR p.profesor_asignado_id IN (
        SELECT adm.id
        FROM public.perfiles yo
        JOIN public.perfiles adm
          ON adm.id = yo.profesor_asignado_id
         AND adm.rol = 'ADMIN'::public.rol_usuario
        WHERE yo.id = (SELECT auth.uid())
      )
    );
$$;

CREATE OR REPLACE FUNCTION private.es_entrenador_financiero_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT private.tiene_acceso_financiero()
    AND private.org_de_perfil(p_alumno_id) = private.mi_organizacion()
    AND (
      private.es_admin()
      OR private.es_entrenador_de(p_alumno_id)
      OR EXISTS (
        SELECT 1
        FROM public.perfiles yo
        JOIN public.perfiles adm
          ON adm.id = yo.profesor_asignado_id
         AND adm.rol = 'ADMIN'::public.rol_usuario
        JOIN public.perfiles al
          ON al.id = p_alumno_id
         AND al.profesor_asignado_id = adm.id
        WHERE yo.id = (SELECT auth.uid())
      )
    );
$$;

DO $$
DECLARE
  v_firma text;
BEGIN
  FOREACH v_firma IN ARRAY ARRAY['private.org_de_perfil(uuid)', 'private.org_gozs()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_firma);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_firma);
  END LOOP;
END
$$;

-- Elegir la org activa (solo superadmin). Patrón GOZS-1369: el cuerpo DEFINER vive en private
-- (escribe private.superadmin_org_activa) y public expone un envoltorio INVOKER.
CREATE OR REPLACE FUNCTION private.fijar_organizacion_activa(p_organizacion_id uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT private.es_superadmin() THEN
    RAISE EXCEPTION 'Solo el superadmin elige la organización activa' USING ERRCODE = '42501';
  END IF;
  IF p_organizacion_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.organizaciones WHERE id = p_organizacion_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'Organización inexistente' USING ERRCODE = '22023';
  END IF;
  INSERT INTO private.superadmin_org_activa (user_id, organizacion_id)
  VALUES ((SELECT auth.uid()), p_organizacion_id)
  ON CONFLICT (user_id) DO UPDATE SET organizacion_id = EXCLUDED.organizacion_id, updated_at = now();
  RETURN p_organizacion_id;
END;
$$;
REVOKE ALL ON FUNCTION private.fijar_organizacion_activa(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.fijar_organizacion_activa(uuid) TO authenticated, service_role;

-- Por si una corrida anterior la dejó DEFINER: se recrea como INVOKER.
DROP FUNCTION IF EXISTS public.fijar_organizacion_activa(uuid);
CREATE FUNCTION public.fijar_organizacion_activa(p_organizacion_id uuid)
RETURNS uuid LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.fijar_organizacion_activa(p_organizacion_id) $$;
REVOKE ALL ON FUNCTION public.fijar_organizacion_activa(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fijar_organizacion_activa(uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- D) Espejo perfiles.rol ↔ organizacion_miembros.rol y membresía al alta
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.rol_usuario_de_org(p_rol public.rol_organizacion, p_perfil_id uuid)
RETURNS public.rol_usuario LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_rol = 'HEAD_COACH' OR EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = p_perfil_id)
      THEN 'ADMIN'::public.rol_usuario
    WHEN p_rol = 'COACH' THEN 'ENTRENADOR'::public.rol_usuario
    ELSE 'ALUMNO'::public.rol_usuario
  END;
$$;
REVOKE ALL ON FUNCTION private.rol_usuario_de_org(public.rol_organizacion, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.rol_org_de_usuario(p_rol public.rol_usuario, p_perfil_id uuid, p_actual public.rol_organizacion)
RETURNS public.rol_organizacion LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT CASE
    -- El superadmin es ADMIN por el espejo, no por ser HEAD_COACH: su rol en la org no cambia.
    WHEN p_rol = 'ADMIN' AND EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = p_perfil_id)
      THEN COALESCE(p_actual, 'COACH'::public.rol_organizacion)
    WHEN p_rol = 'ADMIN' THEN 'HEAD_COACH'::public.rol_organizacion
    WHEN p_rol = 'ENTRENADOR' THEN 'COACH'::public.rol_organizacion
    ELSE 'ALUMNO'::public.rol_organizacion
  END;
$$;
REVOKE ALL ON FUNCTION private.rol_org_de_usuario(public.rol_usuario, uuid, public.rol_organizacion) FROM PUBLIC, anon, authenticated;

-- organizacion_miembros → perfiles.rol
CREATE OR REPLACE FUNCTION private.espejar_rol_a_perfil()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_rol public.rol_usuario;
BEGIN
  IF current_setting('gozster.espejo_rol', true) = 'on' THEN
    RETURN NEW;
  END IF;
  v_rol := private.rol_usuario_de_org(NEW.rol, NEW.perfil_id);
  PERFORM set_config('gozster.espejo_rol', 'on', true);
  UPDATE public.perfiles SET rol = v_rol WHERE id = NEW.perfil_id AND rol IS DISTINCT FROM v_rol;
  PERFORM set_config('gozster.espejo_rol', 'off', true);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.espejar_rol_a_perfil() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_organizacion_miembros_espejo_rol ON public.organizacion_miembros;
CREATE TRIGGER trg_organizacion_miembros_espejo_rol
  AFTER INSERT OR UPDATE OF rol ON public.organizacion_miembros
  FOR EACH ROW EXECUTE FUNCTION private.espejar_rol_a_perfil();

-- platform_admins (alta o baja de superadmin por SQL) → perfiles.rol
CREATE OR REPLACE FUNCTION private.espejar_superadmin_a_perfil()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;
BEGIN
  PERFORM set_config('gozster.espejo_rol', 'on', true);
  UPDATE public.perfiles p
     SET rol = private.rol_usuario_de_org(m.rol, p.id)
    FROM public.organizacion_miembros m
   WHERE m.perfil_id = p.id AND p.id = v_user
     AND p.rol IS DISTINCT FROM private.rol_usuario_de_org(m.rol, p.id);
  PERFORM set_config('gozster.espejo_rol', 'off', true);
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.espejar_superadmin_a_perfil() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_platform_admins_espejo_rol ON public.platform_admins;
CREATE TRIGGER trg_platform_admins_espejo_rol
  AFTER INSERT OR DELETE ON public.platform_admins
  FOR EACH ROW EXECUTE FUNCTION private.espejar_superadmin_a_perfil();

-- perfiles: alta → membresía; cambio de rol → rol en la org.
CREATE OR REPLACE FUNCTION private.espejar_perfil_a_membresia()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_org uuid;
  v_actual public.rol_organizacion;
  v_rol public.rol_organizacion;
  v_meta text;
BEGIN
  IF current_setting('gozster.espejo_rol', true) = 'on' THEN
    RETURN NEW;
  END IF;

  SELECT m.rol INTO v_actual FROM public.organizacion_miembros m WHERE m.perfil_id = NEW.id;

  IF NOT FOUND THEN
    -- Org pedida por la Edge Function de alta (raw_app_meta_data solo lo escribe service_role).
    SELECT u.raw_app_meta_data ->> 'organizacion_id' INTO v_meta FROM auth.users u WHERE u.id = NEW.id;
    IF v_meta ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      SELECT o.id INTO v_org FROM public.organizaciones o WHERE o.id = v_meta::uuid AND o.deleted_at IS NULL;
    END IF;
    v_org := COALESCE(v_org, private.org_por_defecto());
    IF v_org IS NULL THEN
      RETURN NEW; -- base sin orgs (antes del backfill)
    END IF;
    v_rol := private.rol_org_de_usuario(NEW.rol, NEW.id, NULL);
    PERFORM set_config('gozster.espejo_rol', 'on', true);
    INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol, ve_finanzas)
    VALUES (NEW.id, v_org, v_rol, v_rol = 'COACH' AND COALESCE(NEW.acceso_financiero, false))
    ON CONFLICT (perfil_id) DO NOTHING;
    PERFORM set_config('gozster.espejo_rol', 'off', true);
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.rol IS DISTINCT FROM OLD.rol THEN
    v_rol := private.rol_org_de_usuario(NEW.rol, NEW.id, v_actual);
    IF v_rol IS DISTINCT FROM v_actual THEN
      PERFORM set_config('gozster.espejo_rol', 'on', true);
      UPDATE public.organizacion_miembros
         SET rol = v_rol,
             ve_finanzas = v_rol = 'COACH' AND COALESCE(NEW.acceso_financiero, false)
       WHERE perfil_id = NEW.id;
      PERFORM set_config('gozster.espejo_rol', 'off', true);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.espejar_perfil_a_membresia() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_perfiles_espejo_membresia ON public.perfiles;
CREATE TRIGGER trg_perfiles_espejo_membresia
  AFTER INSERT OR UPDATE OF rol ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION private.espejar_perfil_a_membresia();

-- Sincronización inicial: perfiles sin membresía entran a GOZS; perfiles.rol = rol de la org.
DO $$
DECLARE
  v_gozs uuid := private.org_gozs();
  v_n int;
BEGIN
  IF v_gozs IS NULL THEN
    RETURN;
  END IF;
  PERFORM set_config('gozster.espejo_rol', 'on', true);
  INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol, ve_finanzas)
  SELECT p.id, v_gozs, private.rol_org_de_usuario(p.rol, p.id, NULL),
         p.rol = 'ENTRENADOR' AND COALESCE(p.acceso_financiero, false)
  FROM public.perfiles p
  WHERE NOT EXISTS (SELECT 1 FROM public.organizacion_miembros m WHERE m.perfil_id = p.id)
  ON CONFLICT (perfil_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'GOZS-1765: perfiles sin membresía agregados a GOZS=%', v_n;

  UPDATE public.perfiles p
     SET rol = private.rol_usuario_de_org(m.rol, p.id)
    FROM public.organizacion_miembros m
   WHERE m.perfil_id = p.id
     AND p.rol IS DISTINCT FROM private.rol_usuario_de_org(m.rol, p.id);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'GOZS-1765: perfiles.rol alineados con el rol de la org=%', v_n;
  PERFORM set_config('gozster.espejo_rol', 'off', true);
END
$$;

-- ---------------------------------------------------------------------------
-- B) Políticas RESTRICTIVE de aislamiento por org
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  c_tablas CONSTANT text[] := ARRAY[
    'alertas_entrenador', 'alumno_actividades', 'alumno_cuestionario_inicial', 'alumno_historial_dolor',
    'auditoria_cambios', 'clases', 'clases_fijas', 'clases_horario', 'clases_profesores', 'cobros',
    'contrataciones', 'conversaciones', 'dias_rutina', 'ejercicios_en_rutina',
    'feedback_clase', 'logros_racha', 'mensajes', 'mensajes_predeterminados', 'pagos',
    'planes_compartidos', 'planes_entrenamiento', 'planes_membresia', 'planes_membresia_precios',
    'planes_precios_aplicacion', 'registro_series', 'registro_sesiones', 'reservas', 'sparring_box',
    'sustituciones_ejercicios'
  ];
  v_tabla text;
  v_expr text;
BEGIN
  FOREACH v_tabla IN ARRAY c_tablas LOOP
    IF to_regclass('public.' || v_tabla) IS NULL THEN
      CONTINUE;
    END IF;
    v_expr := 'organizacion_id = (SELECT private.mi_organizacion())';
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = v_tabla AND column_name = 'alumno_id') THEN
      v_expr := v_expr || ' OR alumno_id = (SELECT auth.uid())';
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_tabla || '_aislamiento_org', v_tabla);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (%s) WITH CHECK (%s)',
      v_tabla || '_aislamiento_org', v_tabla, v_expr, v_expr
    );
  END LOOP;
END
$$;

-- ejercicios: catálogo global legible; solo el superadmin lo escribe.
DROP POLICY IF EXISTS ejercicios_aislamiento_org_select ON public.ejercicios;
CREATE POLICY ejercicios_aislamiento_org_select ON public.ejercicios AS RESTRICTIVE FOR SELECT TO authenticated
  USING (organizacion_id IS NULL OR organizacion_id = (SELECT private.mi_organizacion()));
DROP POLICY IF EXISTS ejercicios_aislamiento_org_insert ON public.ejercicios;
CREATE POLICY ejercicios_aislamiento_org_insert ON public.ejercicios AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (organizacion_id = (SELECT private.mi_organizacion())
              OR (organizacion_id IS NULL AND (SELECT private.es_superadmin())));
DROP POLICY IF EXISTS ejercicios_aislamiento_org_update ON public.ejercicios;
CREATE POLICY ejercicios_aislamiento_org_update ON public.ejercicios AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (organizacion_id = (SELECT private.mi_organizacion())
         OR (organizacion_id IS NULL AND (SELECT private.es_superadmin())))
  WITH CHECK (organizacion_id = (SELECT private.mi_organizacion())
              OR (organizacion_id IS NULL AND (SELECT private.es_superadmin())));
DROP POLICY IF EXISTS ejercicios_aislamiento_org_delete ON public.ejercicios;
CREATE POLICY ejercicios_aislamiento_org_delete ON public.ejercicios AS RESTRICTIVE FOR DELETE TO authenticated
  USING (organizacion_id = (SELECT private.mi_organizacion())
         OR (organizacion_id IS NULL AND (SELECT private.es_superadmin())));

-- perfiles: yo, o un perfil de mi org. En INSERT un perfil nuevo todavía no tiene membresía (la crea
-- el trigger después, en la org de quien da el alta); lo que se corta es pisar el de otra org (upsert).
DROP POLICY IF EXISTS perfiles_aislamiento_org_insert ON public.perfiles;
CREATE POLICY perfiles_aislamiento_org_insert ON public.perfiles AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    id = (SELECT auth.uid())
    OR COALESCE(private.org_de_perfil(id), (SELECT private.mi_organizacion())) = (SELECT private.mi_organizacion())
  );
DROP POLICY IF EXISTS perfiles_aislamiento_org_select ON public.perfiles;
CREATE POLICY perfiles_aislamiento_org_select ON public.perfiles AS RESTRICTIVE FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR private.org_de_perfil(id) = (SELECT private.mi_organizacion()));
DROP POLICY IF EXISTS perfiles_aislamiento_org_update ON public.perfiles;
CREATE POLICY perfiles_aislamiento_org_update ON public.perfiles AS RESTRICTIVE FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()) OR private.org_de_perfil(id) = (SELECT private.mi_organizacion()))
  WITH CHECK (id = (SELECT auth.uid()) OR private.org_de_perfil(id) = (SELECT private.mi_organizacion()));
DROP POLICY IF EXISTS perfiles_aislamiento_org_delete ON public.perfiles;
CREATE POLICY perfiles_aislamiento_org_delete ON public.perfiles AS RESTRICTIVE FOR DELETE TO authenticated
  USING (private.org_de_perfil(id) = (SELECT private.mi_organizacion()));

-- errores_app: el staff ve los errores de su org; los anónimos (usuario_id NULL), solo el superadmin.
DROP POLICY IF EXISTS errores_app_aislamiento_org ON public.errores_app;
CREATE POLICY errores_app_aislamiento_org ON public.errores_app AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    usuario_id = (SELECT auth.uid())
    OR private.org_de_perfil(usuario_id) = (SELECT private.mi_organizacion())
    OR (usuario_id IS NULL AND (SELECT private.es_superadmin()))
  );

-- consentimientos_datos: la SELECT permisiva incluye es_admin(); el consentimiento (con datos de salud)
-- solo lo ve su dueño o el staff de su org.
DROP POLICY IF EXISTS consentimientos_datos_aislamiento_org ON public.consentimientos_datos;
CREATE POLICY consentimientos_datos_aislamiento_org ON public.consentimientos_datos AS RESTRICTIVE FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR private.org_de_perfil(user_id) = (SELECT private.mi_organizacion()));

-- feriados: globales (ADR-008 P8). Escriben el superadmin y el staff de GOZS, como hoy.
DROP POLICY IF EXISTS feriados_aislamiento_org_insert ON public.feriados;
CREATE POLICY feriados_aislamiento_org_insert ON public.feriados AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.es_superadmin()) OR (SELECT private.mi_organizacion()) = (SELECT private.org_gozs()));
DROP POLICY IF EXISTS feriados_aislamiento_org_update ON public.feriados;
CREATE POLICY feriados_aislamiento_org_update ON public.feriados AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT private.es_superadmin()) OR (SELECT private.mi_organizacion()) = (SELECT private.org_gozs()))
  WITH CHECK ((SELECT private.es_superadmin()) OR (SELECT private.mi_organizacion()) = (SELECT private.org_gozs()));
DROP POLICY IF EXISTS feriados_aislamiento_org_delete ON public.feriados;
CREATE POLICY feriados_aislamiento_org_delete ON public.feriados AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT private.es_superadmin()) OR (SELECT private.mi_organizacion()) = (SELECT private.org_gozs()));

-- storage videos-series: la carpeta (uuid del alumno) tiene que ser mía o de mi org.
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN
    RETURN;
  END IF;
  DROP POLICY IF EXISTS videos_series_aislamiento_org ON storage.objects;
  CREATE POLICY videos_series_aislamiento_org ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
    USING (
      bucket_id <> 'videos-series'
      OR (storage.foldername(name))[1] = ((SELECT auth.uid()))::text
      OR (
        (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND private.org_de_perfil(((storage.foldername(name))[1])::uuid) = (SELECT private.mi_organizacion())
      )
    );
END
$$;

COMMIT;
