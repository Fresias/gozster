-- ============================================================================
-- GOZS-1764 · Multi-org 3/9: backfill a multi-organización (ADR-008 §2.3, §3).
--
-- Idempotente: una segunda corrida no crea, duplica ni cambia nada.
-- No cambia ninguna política ni helper: `perfiles.rol`, `es_admin()` y el JWT quedan como hoy;
-- la redefinición por org y el espejo `perfiles.rol` ← `organizacion_miembros.rol` son GOZS-1765.
--
-- 1) Org GOZS (slug `gozs`) con el catálogo habilitado (ADR-008 [Propuesta], plan aprobado por PM).
--    Se crea también en una base vacía (CI/PGlite/local): es la org por defecto de los inserts
--    que todavía no saben de orgs. PIRULO (slug `pirulo`, vacía) solo si el candado de segunda
--    org está abierto (`private.plataforma_config`); con el candado cerrado se informa y se omite.
-- 2) Personas (solo si `perfiles` tiene filas):
--    - Gonzalo (perfil f4819866-…, mismo UUID en dev y prod) → HEAD_COACH. Es hoy ENTRENADOR.
--    - El único perfil ADMIN distinto de Gonzalo (Gabriel) → `platform_admins` y COACH de GOZS
--      (recomendación de PM; Gonzalo queda como único HEAD_COACH). Más de 1 → aborta, no adivina.
--      0 → sin superadmin (solo pasa en una base nueva, donde el único ADMIN es el Gonzalo que
--      siembra 20261103180000). Sin el perfil de Gonzalo → aborta.
--    - ENTRENADOR → COACH con `ve_finanzas` = `perfiles.acceso_financiero`. ALUMNO → ALUMNO.
--    - La asignación sigue en `perfiles.profesor_asignado_id` / `profesor_apoyo_id` (no se toca).
--      `tambien_entrena` se queda en `perfiles` (ADR-008 §2.2). `perfiles.fecha_baja` es el estado
--      del alumno en el gimnasio, no una baja de la org: todos entran ACTIVO.
-- 3) `organizacion_id` = GOZS en las 30 tablas de negocio (las filas con alumno, la org del alumno).
--    El catálogo global de `ejercicios` (`creado_por IS NULL`) queda en NULL: es de plataforma
--    (ADR-008 §2.3). Los triggers de usuario se suspenden durante el UPDATE para no tocar
--    `updated_at` (delta offline), auditoría ni recálculos.
-- 4) Default de `organizacion_id`: DEFAULT `private.org_por_defecto()` + trigger BEFORE INSERT
--    `trg_organizacion_id_por_defecto`. Orden: org del alumno de la fila → org activa de quien
--    inserta → GOZS. Va antes que el NOT NULL para no romper los inserts de la app actual.
-- 5) NOT NULL en las 29 tablas; en `ejercicios`, CHECK "propio ⇒ con org".
-- 6) Reporte (NOTICE): conteos antes/después por tabla y huérfanos. Aborta si queda una fila de
--    negocio sin org.
-- 7) `restaurar_filas_respaldo` deja activo el trigger de la org por defecto (snapshots viejos).
--
-- Rollback (solo dev, con el OK de PM; en prod nunca sin el OK escrito de Gabriel), en una transacción:
--   a) por cada tabla de negocio: DROP TRIGGER trg_organizacion_id_por_defecto, ALTER COLUMN
--      organizacion_id DROP NOT NULL, DROP DEFAULT; ALTER TABLE ejercicios DROP CONSTRAINT
--      ejercicios_propio_con_organizacion;
--   b) DISABLE TRIGGER USER, UPDATE ... SET organizacion_id = NULL, ENABLE TRIGGER USER;
--   c) DELETE FROM organizacion_features, organizacion_miembros, platform_admins, organizaciones;
--   d) DROP FUNCTION private.completar_organizacion_id(), private.org_por_defecto().
--   Deja la base como la dejó GOZS-1763 (columnas nullable, tablas vacías). El parche de
--   restaurar_filas_respaldo (7) queda inerte sin el trigger: no hace falta revertirlo.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- Resolución de la org por defecto (DEFINER: lee membresías sin depender de la RLS)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.org_por_defecto()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT m.organizacion_id FROM public.organizacion_miembros m
      WHERE m.perfil_id = (SELECT auth.uid()) AND m.estado = 'ACTIVO'),
    (SELECT o.id FROM public.organizaciones o WHERE o.slug = 'gozs' AND o.deleted_at IS NULL)
  );
$$;
REVOKE ALL ON FUNCTION private.org_por_defecto() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.org_por_defecto() TO authenticated, service_role;

-- TG_ARGV[0]: 'alumno' (la tabla tiene alumno_id), 'catalogo' (ejercicios) o 'org'.
CREATE OR REPLACE FUNCTION private.completar_organizacion_id()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_org uuid;
BEGIN
  -- IF anidados: NEW.alumno_id / NEW.creado_por solo existen en algunas tablas.
  IF TG_ARGV[0] = 'alumno' THEN
    SELECT m.organizacion_id INTO v_org FROM public.organizacion_miembros m WHERE m.perfil_id = NEW.alumno_id;
    IF v_org IS NOT NULL THEN
      NEW.organizacion_id := v_org;
      RETURN NEW;
    END IF;
  ELSIF TG_ARGV[0] = 'catalogo' THEN
    IF NEW.creado_por IS NULL THEN
      NEW.organizacion_id := NULL; -- catálogo global (ADR-008 §2.3)
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.organizacion_id IS NULL THEN
    NEW.organizacion_id := private.org_por_defecto();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.completar_organizacion_id() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  c_gonzalo CONSTANT uuid := 'f4819866-b758-424e-90b2-555b7887c601';
  -- Ids fijos: una base nueva y prod tienen la misma fila de GOZS, así un respaldo de prod se
  -- restaura sobre una base recién migrada sin chocar por slug ni por (org, feature).
  c_org_gozs CONSTANT uuid := '00000000-0000-4000-8000-000000060c25';
  c_feature_catalogo CONSTANT uuid := '00000000-0000-4000-8000-000000060c26';
  c_tablas CONSTANT text[] := ARRAY[
    'alertas_entrenador', 'alumno_actividades', 'alumno_cuestionario_inicial', 'alumno_historial_dolor',
    'auditoria_cambios', 'clases', 'clases_fijas', 'clases_horario', 'clases_profesores', 'cobros',
    'contrataciones', 'conversaciones', 'dias_rutina', 'ejercicios', 'ejercicios_en_rutina',
    'feedback_clase', 'logros_racha', 'mensajes', 'mensajes_predeterminados', 'pagos',
    'planes_compartidos', 'planes_entrenamiento', 'planes_membresia', 'planes_membresia_precios',
    'planes_precios_aplicacion', 'registro_series', 'registro_sesiones', 'reservas', 'sparring_box',
    'sustituciones_ejercicios'
  ];
  v_gozs uuid;
  v_admin uuid;
  v_n int;
  v_tabla text;
  v_con_alumno boolean;
  v_filtro text;
  v_total bigint;
  v_antes bigint;
  v_despues bigint;
  v_pendientes text[] := '{}';
BEGIN
  -- 1) Orgs ------------------------------------------------------------------
  SELECT id INTO v_gozs FROM public.organizaciones WHERE slug = 'gozs';
  IF v_gozs IS NULL THEN
    -- Guarda explícita (no ON CONFLICT): el candado de segunda org corre antes del conflicto.
    INSERT INTO public.organizaciones (id, nombre, slug) VALUES (c_org_gozs, 'GOZS', 'gozs') RETURNING id INTO v_gozs;
    RAISE NOTICE 'GOZS-1764: org GOZS creada (%)', v_gozs;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.organizacion_features WHERE organizacion_id = v_gozs AND feature = 'CATALOGO_EJERCICIOS') THEN
    INSERT INTO public.organizacion_features (id, organizacion_id, feature, habilitado)
    VALUES (c_feature_catalogo, v_gozs, 'CATALOGO_EJERCICIOS', true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.organizaciones WHERE slug = 'pirulo') THEN
    IF COALESCE((SELECT valor FROM private.plataforma_config WHERE clave = 'permitir_varias_organizaciones'), false) THEN
      INSERT INTO public.organizaciones (nombre, slug) VALUES ('PIRULO', 'pirulo');
      RAISE NOTICE 'GOZS-1764: org PIRULO creada, vacía';
    ELSE
      RAISE NOTICE 'GOZS-1764: PIRULO omitida, el candado de segunda org está cerrado (ADR-008 §2.4.4)';
    END IF;
  END IF;

  -- 2) Personas --------------------------------------------------------------
  IF EXISTS (SELECT 1 FROM public.perfiles) THEN
    IF NOT EXISTS (SELECT 1 FROM public.organizacion_miembros WHERE perfil_id = c_gonzalo) THEN
      IF NOT EXISTS (SELECT 1 FROM public.perfiles WHERE id = c_gonzalo) THEN
        RAISE EXCEPTION 'GOZS-1764: no existe el perfil de Gonzalo (%); no se adivina el head coach', c_gonzalo;
      END IF;
      INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol)
      VALUES (c_gonzalo, v_gozs, 'HEAD_COACH');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.platform_admins) THEN
      -- Gonzalo nunca es el superadmin (es el head coach). En una base recién creada
      -- (CI/PGlite/local) el único ADMIN es el Gonzalo que siembra 20261103180000: no hay superadmin.
      SELECT count(*) INTO v_n FROM public.perfiles WHERE rol = 'ADMIN' AND id <> c_gonzalo;
      IF v_n > 1 THEN
        RAISE EXCEPTION 'GOZS-1764: se esperaba exactamente 1 perfil ADMIN para el superadmin y hay %', v_n;
      ELSIF v_n = 0 THEN
        RAISE NOTICE 'GOZS-1764: no hay un ADMIN distinto de Gonzalo; superadmin omitido (base nueva)';
      ELSE
        SELECT id INTO v_admin FROM public.perfiles WHERE rol = 'ADMIN' AND id <> c_gonzalo;
        INSERT INTO public.platform_admins (user_id) VALUES (v_admin);
      END IF;
    END IF;

    INSERT INTO public.organizacion_miembros (perfil_id, organizacion_id, rol, ve_finanzas)
    SELECT p.id, v_gozs,
      CASE WHEN p.rol = 'ALUMNO' THEN 'ALUMNO' ELSE 'COACH' END::public.rol_organizacion,
      p.rol <> 'ALUMNO' AND COALESCE(p.acceso_financiero, false)
    FROM public.perfiles p
    WHERE p.id <> c_gonzalo
    ON CONFLICT (perfil_id) DO NOTHING;
  END IF;

  -- 3) organizacion_id en tablas de negocio, con conteos antes/después --------
  FOREACH v_tabla IN ARRAY c_tablas LOOP
    IF to_regclass('public.' || v_tabla) IS NULL THEN
      CONTINUE;
    END IF;
    v_con_alumno := EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_tabla AND column_name = 'alumno_id'
    );
    v_filtro := CASE WHEN v_tabla = 'ejercicios' THEN ' AND t.creado_por IS NOT NULL' ELSE '' END;

    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE t.organizacion_id IS NULL%s) FROM public.%I t',
      v_filtro, v_tabla) INTO v_total, v_antes;

    IF v_antes > 0 THEN
      EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', v_tabla);
      IF v_con_alumno THEN
        EXECUTE format(
          'UPDATE public.%I t SET organizacion_id = COALESCE('
          '(SELECT m.organizacion_id FROM public.organizacion_miembros m WHERE m.perfil_id = t.alumno_id), $1) '
          'WHERE t.organizacion_id IS NULL', v_tabla) USING v_gozs;
      ELSE
        EXECUTE format('UPDATE public.%I t SET organizacion_id = $1 WHERE t.organizacion_id IS NULL%s',
          v_tabla, v_filtro) USING v_gozs;
      END IF;
      EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', v_tabla);
    END IF;

    EXECUTE format('SELECT count(*) FILTER (WHERE t.organizacion_id IS NULL%s) FROM public.%I t',
      v_filtro, v_tabla) INTO v_despues;
    RAISE NOTICE 'GOZS-1764: % filas=% sin_org_antes=% sin_org_despues=%', v_tabla, v_total, v_antes, v_despues;
    IF v_despues > 0 THEN
      v_pendientes := v_pendientes || v_tabla;
    END IF;

    -- 4) Default + trigger, 5) NOT NULL (o CHECK en ejercicios) ---------------
    EXECUTE format('DROP TRIGGER IF EXISTS trg_organizacion_id_por_defecto ON public.%I', v_tabla);
    EXECUTE format(
      'CREATE TRIGGER trg_organizacion_id_por_defecto BEFORE INSERT ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION private.completar_organizacion_id(%L)',
      v_tabla,
      CASE WHEN v_tabla = 'ejercicios' THEN 'catalogo' WHEN v_con_alumno THEN 'alumno' ELSE 'org' END
    );
    IF v_tabla = 'ejercicios' THEN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ejercicios_propio_con_organizacion'
                       AND conrelid = 'public.ejercicios'::regclass) THEN
        ALTER TABLE public.ejercicios ADD CONSTRAINT ejercicios_propio_con_organizacion
          CHECK (creado_por IS NULL OR organizacion_id IS NOT NULL);
      END IF;
    ELSE
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN organizacion_id SET DEFAULT private.org_por_defecto()', v_tabla);
    END IF;
  END LOOP;

  IF cardinality(v_pendientes) > 0 THEN
    RAISE EXCEPTION 'GOZS-1764: quedan filas de negocio sin organizacion_id en: %', array_to_string(v_pendientes, ', ');
  END IF;

  FOREACH v_tabla IN ARRAY c_tablas LOOP
    IF v_tabla <> 'ejercicios' AND to_regclass('public.' || v_tabla) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN organizacion_id SET NOT NULL', v_tabla);
    END IF;
  END LOOP;

  -- 6) Huérfanos (informativo) ------------------------------------------------
  SELECT count(*) INTO v_n FROM public.perfiles p
  WHERE NOT EXISTS (SELECT 1 FROM public.organizacion_miembros m WHERE m.perfil_id = p.id);
  RAISE NOTICE 'GOZS-1764: perfiles sin membresía=%', v_n;
  SELECT count(*) INTO v_n FROM public.perfiles p
  WHERE p.rol = 'ALUMNO' AND p.profesor_asignado_id IS NULL;
  RAISE NOTICE 'GOZS-1764: alumnos sin profesor asignado=%', v_n;
  SELECT count(*) INTO v_n FROM public.perfiles p
  JOIN public.organizacion_miembros ma ON ma.perfil_id = p.id AND ma.rol = 'ALUMNO'
  WHERE p.profesor_asignado_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.organizacion_miembros mc
      WHERE mc.perfil_id = p.profesor_asignado_id AND mc.organizacion_id = ma.organizacion_id
        AND mc.rol IN ('HEAD_COACH', 'COACH') AND mc.estado = 'ACTIVO'
    );
  RAISE NOTICE 'GOZS-1764: alumnos cuyo profesor no es coach activo de su org=%', v_n;
  SELECT count(*) INTO v_n FROM public.organizacion_miembros WHERE rol = 'HEAD_COACH';
  RAISE NOTICE 'GOZS-1764: head coaches=%', v_n;
END
$$;

-- ---------------------------------------------------------------------------
-- 7) Respaldo: restaurar_filas_respaldo suspende los triggers de usuario; el de la org por
--    defecto se mantiene (no tiene efectos laterales) para que un snapshot anterior a multi-org
--    —sin organizacion_id— se restaure con la org del alumno o GOZS en vez de violar el NOT NULL.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  c_firma CONSTANT text := 'public.restaurar_filas_respaldo(text,jsonb)';
  c_ancla CONSTANT text := 'EXECUTE format(''ALTER TABLE public.%I DISABLE TRIGGER USER'', p_tabla);';
  v_def text := pg_get_functiondef(c_firma::regprocedure);
BEGIN
  IF position('trg_organizacion_id_por_defecto' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(c_ancla IN v_def) = 0 THEN
    RAISE EXCEPTION '% no contiene el anclaje esperado', c_firma;
  END IF;
  EXECUTE replace(
    v_def, c_ancla,
    c_ancla || E'\n  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = ''trg_organizacion_id_por_defecto'''
      || E' AND tgrelid = format(''public.%I'', p_tabla)::regclass) THEN\n'
      || E'    EXECUTE format(''ALTER TABLE public.%I ENABLE TRIGGER trg_organizacion_id_por_defecto'', p_tabla);\n'
      || E'  END IF;'
  );
END;
$$;

COMMIT;
