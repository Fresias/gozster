-- ============================================================================
-- GOZS-1763 · Multi-org 2/9: fundación de tablas y helpers (ADR-008 §2.2, §2.4).
--
-- Solo aditivo: no cambia ninguna política, RPC ni helper existente. `es_admin()`,
-- `es_entrenador_o_admin()` y `es_entrenador_de()` quedan con su cuerpo de hoy; la
-- redefinición y el filtro por org en las políticas son GOZS-1765. Nadie ve nada distinto
-- hasta que GOZS-1764 cargue miembros.
--
-- 1) `organizaciones`: una fila por org, soft-delete. Solo el superadmin crea o edita.
--    Candado (ADR-008 §2.4.4): una segunda org solo se crea si
--    `private.plataforma_config.permitir_varias_organizaciones` está en true (se prende a mano
--    en dev; en prod queda apagado hasta que GOZS-1765 y sus tests de aislamiento estén en verde).
-- 2) `organizacion_miembros`: pertenencia y rol (`rol_organizacion`). `UNIQUE (perfil_id)`
--    impone "una persona, una org". `ve_finanzas` solo para COACH. Baja = estado BAJA.
--    Escritura solo del superadmin por ahora (altas/bajas de head coach: GOZS-1766/1767).
-- 3) `platform_admins`: bandera de superadmin. Sin políticas de escritura: alta solo por SQL
--    con service_role/postgres. Cada uno lee solo su fila.
-- 4) `organizacion_features`: interruptores por org (`CATALOGO_EJERCICIOS`). Escribe el superadmin.
-- 5) `organizacion_id` nullable + FK + índice en las tablas de negocio (ADR-008 §2.3).
--    NOT NULL y el default por trigger llegan con el backfill (GOZS-1764) y la RLS (GOZS-1765).
--    Quedan globales: perfiles (la org sale de organizacion_miembros), feriados, web_vitals,
--    errores_app, push_*, consentimientos_datos, canvas_layout_entrenador y la metadata del
--    catálogo (ejercicios_relaciones/escaleras/sustitutos/avisos).
-- 6) Helpers en private (DEFINER, search_path '') con envoltorio INVOKER en public (GOZS-1369):
--    es_superadmin(), mi_organizacion() (= org_actual()), mi_rol_org(), es_head_coach(),
--    es_coach_de(alumno), org_tiene_feature(feature).
--    La asignación coach↔alumno sigue siendo perfiles.profesor_asignado_id / profesor_apoyo_id;
--    es_coach_de() le suma "mismo org y soy COACH/HEAD_COACH activo".
-- 7) RPC `crear_organizacion(nombre, slug)` SECURITY INVOKER: la RLS deja insertar solo al superadmin.
-- 8) Respaldo: las 4 tablas nuevas se suman a restaurar_filas_respaldo.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'rol_organizacion' AND typnamespace = 'public'::regnamespace) THEN
    CREATE TYPE public.rol_organizacion AS ENUM ('HEAD_COACH', 'COACH', 'ALUMNO');
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 1) organizaciones
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL CHECK (length(btrim(nombre)) > 0),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  estado text NOT NULL DEFAULT 'ACTIVA' CHECK (estado IN ('ACTIVA', 'SUSPENDIDA')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
COMMENT ON TABLE public.organizaciones IS
  'GOZS-1763 (ADR-008): unidad de aislamiento total. Soft-delete con deleted_at. Solo el superadmin escribe.';

DROP TRIGGER IF EXISTS trg_organizaciones_updated_at ON public.organizaciones;
CREATE TRIGGER trg_organizaciones_updated_at BEFORE UPDATE ON public.organizaciones
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Configuración de plataforma fuera de la API (solo postgres/service_role).
CREATE TABLE IF NOT EXISTS private.plataforma_config (
  clave text PRIMARY KEY,
  valor boolean NOT NULL
);
ALTER TABLE private.plataforma_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.plataforma_config FROM PUBLIC, anon, authenticated;
INSERT INTO private.plataforma_config (clave, valor)
VALUES ('permitir_varias_organizaciones', false)
ON CONFLICT (clave) DO NOTHING;

CREATE OR REPLACE FUNCTION private.candado_segunda_organizacion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.organizaciones)
     AND NOT COALESCE(
       (SELECT valor FROM private.plataforma_config WHERE clave = 'permitir_varias_organizaciones'),
       false
     ) THEN
    RAISE EXCEPTION 'Todavía no se puede crear una segunda organización (ADR-008 §2.4.4)'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.candado_segunda_organizacion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_organizaciones_candado ON public.organizaciones;
CREATE TRIGGER trg_organizaciones_candado BEFORE INSERT ON public.organizaciones
  FOR EACH ROW EXECUTE FUNCTION private.candado_segunda_organizacion();

-- ---------------------------------------------------------------------------
-- 2) organizacion_miembros
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizacion_miembros (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  perfil_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE RESTRICT,
  rol public.rol_organizacion NOT NULL,
  ve_finanzas boolean NOT NULL DEFAULT false,
  estado text NOT NULL DEFAULT 'ACTIVO' CHECK (estado IN ('ACTIVO', 'BAJA')),
  fecha_baja timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organizacion_miembros_una_org_por_persona UNIQUE (perfil_id),
  CONSTRAINT organizacion_miembros_ve_finanzas_solo_coach CHECK (NOT ve_finanzas OR rol = 'COACH'),
  CONSTRAINT organizacion_miembros_baja_con_fecha CHECK ((estado = 'BAJA') = (fecha_baja IS NOT NULL))
);
COMMENT ON TABLE public.organizacion_miembros IS
  'GOZS-1763 (ADR-008): pertenencia y rol por org. UNIQUE (perfil_id) = una persona, una org. Baja = estado BAJA (soft-delete).';
CREATE INDEX IF NOT EXISTS idx_organizacion_miembros_organizacion_id
  ON public.organizacion_miembros (organizacion_id, rol);

DROP TRIGGER IF EXISTS trg_organizacion_miembros_updated_at ON public.organizacion_miembros;
CREATE TRIGGER trg_organizacion_miembros_updated_at BEFORE UPDATE ON public.organizacion_miembros
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- 3) platform_admins
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_admins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES auth.users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.platform_admins IS
  'GOZS-1763 (ADR-008): superadmins de plataforma. Sin políticas de escritura: alta solo por SQL con service_role.';

-- ---------------------------------------------------------------------------
-- 4) organizacion_features
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizacion_features (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE CASCADE,
  feature text NOT NULL CHECK (feature IN ('CATALOGO_EJERCICIOS')),
  habilitado boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organizacion_features_unica UNIQUE (organizacion_id, feature)
);
COMMENT ON TABLE public.organizacion_features IS
  'GOZS-1763 (ADR-008 §2.8): interruptores por org. Solo el superadmin escribe.';

DROP TRIGGER IF EXISTS trg_organizacion_features_updated_at ON public.organizacion_features;
CREATE TRIGGER trg_organizacion_features_updated_at BEFORE UPDATE ON public.organizacion_features
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- ---------------------------------------------------------------------------
-- 5) organizacion_id en tablas de negocio (nullable hasta el backfill)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_tabla text;
BEGIN
  FOREACH v_tabla IN ARRAY ARRAY[
    'alertas_entrenador', 'alumno_actividades', 'alumno_cuestionario_inicial', 'alumno_historial_dolor',
    'auditoria_cambios', 'clases', 'clases_fijas', 'clases_horario', 'clases_profesores', 'cobros',
    'contrataciones', 'conversaciones', 'dias_rutina', 'ejercicios', 'ejercicios_en_rutina',
    'feedback_clase', 'logros_racha', 'mensajes', 'mensajes_predeterminados', 'pagos',
    'planes_compartidos', 'planes_entrenamiento', 'planes_membresia', 'planes_membresia_precios',
    'planes_precios_aplicacion', 'registro_series', 'registro_sesiones', 'reservas', 'sparring_box',
    'sustituciones_ejercicios'
  ] LOOP
    IF to_regclass('public.' || v_tabla) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format(
      'ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS organizacion_id uuid '
      'REFERENCES public.organizaciones (id) ON DELETE RESTRICT',
      v_tabla
    );
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (organizacion_id)',
      'idx_' || v_tabla || '_organizacion_id', v_tabla
    );
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 6) Helpers: cuerpo en private (DEFINER), envoltorio INVOKER en public
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.es_superadmin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = (SELECT auth.uid()));
$$;

CREATE OR REPLACE FUNCTION private.mi_organizacion()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.organizacion_id
  FROM public.organizacion_miembros m
  JOIN public.organizaciones o ON o.id = m.organizacion_id
  WHERE m.perfil_id = (SELECT auth.uid())
    AND m.estado = 'ACTIVO'
    AND o.deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION private.mi_rol_org()
RETURNS public.rol_organizacion LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT m.rol
  FROM public.organizacion_miembros m
  JOIN public.organizaciones o ON o.id = m.organizacion_id
  WHERE m.perfil_id = (SELECT auth.uid())
    AND m.estado = 'ACTIVO'
    AND o.deleted_at IS NULL;
$$;

CREATE OR REPLACE FUNCTION private.es_head_coach()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(private.mi_rol_org() = 'HEAD_COACH', false);
$$;

CREATE OR REPLACE FUNCTION private.es_coach_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(private.mi_rol_org() IN ('HEAD_COACH', 'COACH'), false)
     AND EXISTS (
       SELECT 1
       FROM public.perfiles a
       JOIN public.organizacion_miembros ma ON ma.perfil_id = a.id AND ma.estado = 'ACTIVO'
       WHERE a.id = p_alumno_id
         AND ma.organizacion_id = private.mi_organizacion()
         AND (a.profesor_asignado_id = (SELECT auth.uid()) OR a.profesor_apoyo_id = (SELECT auth.uid()))
     );
$$;

CREATE OR REPLACE FUNCTION private.org_tiene_feature(p_feature text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.organizacion_features f
    WHERE f.organizacion_id = private.mi_organizacion()
      AND f.feature = p_feature
      AND f.habilitado
  );
$$;

CREATE OR REPLACE FUNCTION public.es_superadmin()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_superadmin() $$;

CREATE OR REPLACE FUNCTION public.mi_organizacion()
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.mi_organizacion() $$;

CREATE OR REPLACE FUNCTION public.org_actual()
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.mi_organizacion() $$;

CREATE OR REPLACE FUNCTION public.mi_rol_org()
RETURNS public.rol_organizacion LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.mi_rol_org() $$;

CREATE OR REPLACE FUNCTION public.es_head_coach()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_head_coach() $$;

CREATE OR REPLACE FUNCTION public.es_coach_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_coach_de(p_alumno_id) $$;

CREATE OR REPLACE FUNCTION public.org_tiene_feature(p_feature text)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.org_tiene_feature(p_feature) $$;

DO $$
DECLARE
  v_firma text;
BEGIN
  FOREACH v_firma IN ARRAY ARRAY[
    'private.es_superadmin()', 'private.mi_organizacion()', 'private.mi_rol_org()',
    'private.es_head_coach()', 'private.es_coach_de(uuid)', 'private.org_tiene_feature(text)',
    'public.es_superadmin()', 'public.mi_organizacion()', 'public.org_actual()', 'public.mi_rol_org()',
    'public.es_head_coach()', 'public.es_coach_de(uuid)', 'public.org_tiene_feature(text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_firma);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_firma);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- RLS (una política permisiva por acción; auth.uid() y helpers en InitPlan)
-- ---------------------------------------------------------------------------
ALTER TABLE public.organizaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizacion_miembros ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizacion_features ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.organizaciones, public.organizacion_miembros, public.platform_admins,
  public.organizacion_features FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.organizaciones, public.organizacion_miembros,
  public.platform_admins, public.organizacion_features TO authenticated;
GRANT ALL ON public.organizaciones, public.organizacion_miembros, public.platform_admins,
  public.organizacion_features TO service_role;

-- organizaciones: el superadmin ve todas; el resto, solo la suya.
DROP POLICY IF EXISTS organizaciones_select ON public.organizaciones;
CREATE POLICY organizaciones_select ON public.organizaciones FOR SELECT TO authenticated
  USING ((SELECT private.es_superadmin()) OR id = (SELECT private.mi_organizacion()));
DROP POLICY IF EXISTS organizaciones_insert ON public.organizaciones;
CREATE POLICY organizaciones_insert ON public.organizaciones FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.es_superadmin()));
DROP POLICY IF EXISTS organizaciones_update ON public.organizaciones;
CREATE POLICY organizaciones_update ON public.organizaciones FOR UPDATE TO authenticated
  USING ((SELECT private.es_superadmin())) WITH CHECK ((SELECT private.es_superadmin()));
-- Sin DELETE: la baja de una org es soft-delete (deleted_at).

-- organizacion_miembros: superadmin todo; head coach toda su org; coach sus asignados y él;
-- alumno solo él (matriz ADR-008 §2.5 fila 6).
DROP POLICY IF EXISTS organizacion_miembros_select ON public.organizacion_miembros;
CREATE POLICY organizacion_miembros_select ON public.organizacion_miembros FOR SELECT TO authenticated
  USING (
    (SELECT private.es_superadmin())
    OR perfil_id = (SELECT auth.uid())
    OR (
      organizacion_id = (SELECT private.mi_organizacion())
      AND ((SELECT private.es_head_coach()) OR private.es_coach_de(perfil_id))
    )
  );
DROP POLICY IF EXISTS organizacion_miembros_insert ON public.organizacion_miembros;
CREATE POLICY organizacion_miembros_insert ON public.organizacion_miembros FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.es_superadmin()));
DROP POLICY IF EXISTS organizacion_miembros_update ON public.organizacion_miembros;
CREATE POLICY organizacion_miembros_update ON public.organizacion_miembros FOR UPDATE TO authenticated
  USING ((SELECT private.es_superadmin())) WITH CHECK ((SELECT private.es_superadmin()));
-- Sin DELETE: la baja es estado = 'BAJA' (ADR-002).

-- platform_admins: cada uno ve su propia fila; sin escritura desde la API.
DROP POLICY IF EXISTS platform_admins_select ON public.platform_admins;
CREATE POLICY platform_admins_select ON public.platform_admins FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- organizacion_features: el superadmin ve y escribe; los miembros ven las de su org.
DROP POLICY IF EXISTS organizacion_features_select ON public.organizacion_features;
CREATE POLICY organizacion_features_select ON public.organizacion_features FOR SELECT TO authenticated
  USING ((SELECT private.es_superadmin()) OR organizacion_id = (SELECT private.mi_organizacion()));
DROP POLICY IF EXISTS organizacion_features_insert ON public.organizacion_features;
CREATE POLICY organizacion_features_insert ON public.organizacion_features FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.es_superadmin()));
DROP POLICY IF EXISTS organizacion_features_update ON public.organizacion_features;
CREATE POLICY organizacion_features_update ON public.organizacion_features FOR UPDATE TO authenticated
  USING ((SELECT private.es_superadmin())) WITH CHECK ((SELECT private.es_superadmin()));
DROP POLICY IF EXISTS organizacion_features_delete ON public.organizacion_features;
CREATE POLICY organizacion_features_delete ON public.organizacion_features FOR DELETE TO authenticated
  USING ((SELECT private.es_superadmin()));

-- ---------------------------------------------------------------------------
-- 7) crear_organizacion (INVOKER: la RLS de INSERT exige superadmin)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.crear_organizacion(p_nombre text, p_slug text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT private.es_superadmin() THEN
    RAISE EXCEPTION 'Solo el superadmin crea organizaciones' USING ERRCODE = '42501';
  END IF;
  IF p_nombre IS NULL OR length(btrim(p_nombre)) = 0 THEN
    RAISE EXCEPTION 'El nombre es obligatorio' USING ERRCODE = '22023';
  END IF;
  IF p_slug IS NULL OR p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Slug inválido: minúsculas, números y guiones' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.organizaciones (nombre, slug)
  VALUES (btrim(p_nombre), p_slug)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.crear_organizacion(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crear_organizacion(text, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8) Respaldo: tablas nuevas restaurables
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  c_firma CONSTANT text := 'public.restaurar_filas_respaldo(text,jsonb)';
  c_ancla CONSTANT text := '''perfiles'', ''ejercicios'',';
  v_def text := pg_get_functiondef(c_firma::regprocedure);
BEGIN
  IF position('organizacion_miembros' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(c_ancla IN v_def) = 0 THEN
    RAISE EXCEPTION '% no contiene el anclaje esperado', c_firma;
  END IF;
  EXECUTE replace(
    v_def, c_ancla,
    '''organizaciones'', ''organizacion_features'', ''platform_admins'', ''perfiles'', ''organizacion_miembros'', ''ejercicios'','
  );
END;
$$;

COMMIT;
