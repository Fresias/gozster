-- ============================================================================
-- Inicio · «Entrenando ahora» y «Actividad» (Coach Studio).
--
-- Decisión del dueño (29 dic 2026, n.º 8): «Actividad» convive con «Para revisar hoy» y con los avisos
-- de alta; descartar un aviso lo oculta solo para quien lo descarta; se actualiza cada minuto.
--
-- Qué suma:
--   1) public.actividad_descartes: qué avisos de «Actividad» descartó cada persona. Fila propia (RLS),
--      por organización. Descartar no toca la sesión ni el pago: solo deja de mostrarlos a esa persona.
--   2) private.en_vivo_ejercicios(uuid[]): por sesión, los ejercicios previstos del día cruzados con las
--      series que ya llegaron, y cuál es el ejercicio en curso. Una sola regla para el resumen y el detalle.
--   3) private.studio_bloque_entrenando_ahora(): sesiones EN_CURSO con datos en las últimas 3 horas
--      (la misma regla de vigencia que la app del alumno, src/lib/athlete/sesion-vigencia.ts), una por
--      alumno, con el resumen (ejercicios hechos, ejercicio actual, último dato). Sin series.
--   4) private.studio_bloque_actividad(): avisos de las últimas 24 horas: pagos informados por confirmar
--      y sesiones terminadas, sin los que la persona descartó.
--   5) public.sync_studio: la definición vigente (20261229070000 con `private.uid_actual()`, como la dejó
--      20261231258000) más los bloques `entrenando_ahora` y `actividad`, con el contrato de los demás
--      bloques del Inicio: se evalúan solo si su clave viene en `p_versiones`, versión = md5 del
--      contenido, cada uno en su BEGIN ... EXCEPTION. No cambia nada más de lo que devuelve.
--   6) public.sesion_en_vivo_series(uuid): las series de UNA sesión en curso, bajo demanda (al desplegarla).
--   7) public.descartar_actividad(text, uuid): descarta un aviso para quien llama. Idempotente.
--
-- Quién ve qué (resuelto acá, no en la pantalla):
--   HEAD_COACH: toda su organización. COACH: sus asignados (titular o apoyo). Nunca la sesión propia.
--   ALUMNO: nada (sync_studio no evalúa los bloques del Inicio para un alumno y las funciones lo cortan).
--   Otra organización: nada (RLS RESTRICTIVE por org + filtro explícito).
--   Pago informado: lo lee solo quien la RLS de `pagos` deja (20261231265000: el alumno y el head coach).
--   Sin acceso financiero el aviso no viaja; el monto sale NULL si alguna vez viajara sin ese acceso.
--
-- Qué NO viaja: series, EVA, zona ni notas en los bloques; ningún texto libre en ningún lado. El dolor
-- va como un nivel (alto, medio, bajo) de una molestia sin atender de esa sesión, y solo de quien tiene
-- el consentimiento de datos de salud vigente (misma regla que private.con_consentimiento_salud).
--
-- Todo SECURITY INVOKER: se lee con la RLS de quien llama. Ninguna función referencia el schema auth
-- directo (GOZS-1826). Sin Realtime: la pantalla vuelve a pedir `sync_studio` cada minuto.
--
-- Idempotente (IF NOT EXISTS, CREATE OR REPLACE, DROP ... IF EXISTS).
-- Rollback: volver a aplicar el cuerpo de sync_studio de 20261229070000 (con private.uid_actual()),
--   DROP FUNCTION public.descartar_actividad(text, uuid), public.sesion_en_vivo_series(uuid),
--   private.studio_bloque_actividad(), private.studio_bloque_entrenando_ahora(),
--   private.en_vivo_ejercicios(uuid[]); DROP TABLE public.actividad_descartes.
-- ============================================================================
BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- ---------------------------------------------------------------------------
-- 1) Descartes de «Actividad», por persona
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.actividad_descartes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE RESTRICT,
  usuario_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  tipo text NOT NULL,
  sesion_id uuid REFERENCES public.registro_sesiones (id) ON DELETE CASCADE,
  pago_id uuid REFERENCES public.pagos (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT actividad_descartes_tipo CHECK (tipo IN ('SESION_TERMINADA', 'PAGO_INFORMADO')),
  CONSTRAINT actividad_descartes_referencia CHECK (
    (tipo = 'SESION_TERMINADA' AND sesion_id IS NOT NULL AND pago_id IS NULL)
    OR (tipo = 'PAGO_INFORMADO' AND pago_id IS NOT NULL AND sesion_id IS NULL)
  )
);
COMMENT ON TABLE public.actividad_descartes IS
  'Inicio · Actividad: avisos que cada persona descartó. Fila propia; no borra la sesión ni el pago.';

CREATE UNIQUE INDEX IF NOT EXISTS actividad_descartes_una_por_sesion
  ON public.actividad_descartes (usuario_id, sesion_id) WHERE sesion_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS actividad_descartes_una_por_pago
  ON public.actividad_descartes (usuario_id, pago_id) WHERE pago_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_actividad_descartes_organizacion_id ON public.actividad_descartes (organizacion_id);
CREATE INDEX IF NOT EXISTS idx_actividad_descartes_sesion_id
  ON public.actividad_descartes (sesion_id) WHERE sesion_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_actividad_descartes_pago_id
  ON public.actividad_descartes (pago_id) WHERE pago_id IS NOT NULL;

ALTER TABLE public.actividad_descartes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.actividad_descartes FROM PUBLIC, anon, authenticated;
-- Se lee y se suma lo propio. Sin UPDATE ni DELETE: un descarte no se edita y se va con su sesión o su pago.
GRANT SELECT, INSERT ON public.actividad_descartes TO authenticated;
GRANT ALL ON public.actividad_descartes TO service_role, org_definer;

-- La org de una fila no se cambia (mismo trigger que el resto de las tablas de negocio, 259000).
DROP TRIGGER IF EXISTS organizacion_id_inmutable ON public.actividad_descartes;
CREATE TRIGGER organizacion_id_inmutable BEFORE UPDATE OF organizacion_id ON public.actividad_descartes
  FOR EACH ROW WHEN (OLD.organizacion_id IS DISTINCT FROM NEW.organizacion_id)
  EXECUTE FUNCTION private.organizacion_id_inmutable();

-- Fila propia. Al insertar, además: solo el equipo, y solo sobre una sesión o un pago que quien inserta
-- puede leer (las subconsultas corren con su RLS) y que es de la misma organización que la fila.
DROP POLICY IF EXISTS actividad_descartes_select ON public.actividad_descartes;
CREATE POLICY actividad_descartes_select ON public.actividad_descartes FOR SELECT TO authenticated
  USING (usuario_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS actividad_descartes_insert ON public.actividad_descartes;
CREATE POLICY actividad_descartes_insert ON public.actividad_descartes FOR INSERT TO authenticated
  WITH CHECK (
    usuario_id = (SELECT auth.uid())
    AND (SELECT private.es_entrenador_o_admin())
    AND (
      (actividad_descartes.sesion_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.registro_sesiones s
        WHERE s.id = actividad_descartes.sesion_id AND s.organizacion_id = actividad_descartes.organizacion_id
      ))
      OR (actividad_descartes.pago_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.pagos p
        WHERE p.id = actividad_descartes.pago_id AND p.organizacion_id = actividad_descartes.organizacion_id
      ))
    )
  );

-- Aislamiento por org (mismo patrón que GOZS-1765 lotes 1 y 2) y su clon para org_definer.
DO $$
DECLARE
  c_tabla CONSTANT text := 'actividad_descartes';
  c_expr CONSTANT text := 'organizacion_id = (SELECT private.mi_organizacion())';
BEGIN
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', c_tabla || '_aislamiento_org', c_tabla);
  EXECUTE format(
    'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (%s) WITH CHECK (%s)',
    c_tabla || '_aislamiento_org', c_tabla, c_expr, c_expr);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', c_tabla || '_org_definer', c_tabla);
  EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO org_definer USING (true) WITH CHECK (true)',
    c_tabla || '_org_definer', c_tabla);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', c_tabla || '_aislamiento_org_def', c_tabla);
  EXECUTE format(
    'CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO org_definer '
    'USING ((SELECT private.sin_usuario()) OR (%s)) WITH CHECK ((SELECT private.sin_usuario()) OR (%s))',
    c_tabla || '_aislamiento_org_def', c_tabla, c_expr, c_expr);
END
$$;

-- ---------------------------------------------------------------------------
-- 2) Ejercicios de una o más sesiones: previstos, hechos y cuál está en curso
-- ---------------------------------------------------------------------------
-- Previsto = lo que el día de la rutina pide (una fila por ejercicio). Hecho = series completadas que ya
-- llegaron. En curso = el ejercicio del último dato si le faltan series (o si no estaba previsto); si ese
-- ya está completo, el primero previsto sin completar que le sigue en el orden del día (o, si no hay, el
-- primero sin completar). Los horarios son de llegada a la base: el teléfono manda cuando tiene señal.
CREATE OR REPLACE FUNCTION private.en_vivo_ejercicios(p_sesiones uuid[])
RETURNS TABLE (
  sesion_id uuid,
  ejercicio_id uuid,
  nombre text,
  orden integer,
  series_previstas integer,
  series_hechas integer,
  ultimo_dato_at timestamptz,
  es_actual boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
  WITH ses AS (
    SELECT s.id, s.dia_id
    FROM public.registro_sesiones s
    WHERE s.id = ANY (p_sesiones)
  ),
  previsto AS (
    SELECT s.id AS sesion_id, er.ejercicio_id, min(er.orden)::integer AS orden, sum(er.series)::integer AS series
    FROM ses s
    JOIN public.ejercicios_en_rutina er ON er.dia_id = s.dia_id
    GROUP BY s.id, er.ejercicio_id
  ),
  hecho AS (
    SELECT rs.sesion_id, rs.ejercicio_id, count(*)::integer AS series, max(rs.updated_at) AS ultimo
    FROM public.registro_series rs
    JOIN ses s ON s.id = rs.sesion_id
    WHERE rs.completada
    GROUP BY rs.sesion_id, rs.ejercicio_id
  ),
  filas AS (
    SELECT COALESCE(p.sesion_id, h.sesion_id) AS sesion_id,
           COALESCE(p.ejercicio_id, h.ejercicio_id) AS ejercicio_id,
           p.orden,
           p.series AS previstas,
           COALESCE(h.series, 0) AS hechas,
           h.ultimo
    FROM previsto p
    FULL JOIN hecho h ON h.sesion_id = p.sesion_id AND h.ejercicio_id = p.ejercicio_id
  ),
  ultimo AS (
    SELECT DISTINCT ON (f.sesion_id)
           f.sesion_id, f.ejercicio_id, f.orden,
           (f.previstas IS NULL OR f.hechas < f.previstas) AS abierto
    FROM filas f
    WHERE f.ultimo IS NOT NULL
    -- Un lote de la cola sin señal llega con la misma hora: desempata el que va más tarde en el día.
    ORDER BY f.sesion_id, f.ultimo DESC, f.orden DESC NULLS LAST, f.ejercicio_id
  ),
  proximo AS (
    SELECT DISTINCT ON (f.sesion_id) f.sesion_id, f.ejercicio_id
    FROM filas f
    LEFT JOIN ultimo u ON u.sesion_id = f.sesion_id
    WHERE f.previstas IS NOT NULL AND f.hechas < f.previstas
    ORDER BY f.sesion_id, (u.orden IS NOT NULL AND f.orden <= u.orden), f.orden, f.ejercicio_id
  )
  SELECT f.sesion_id,
         f.ejercicio_id,
         e.nombre,
         f.orden,
         f.previstas,
         f.hechas,
         f.ultimo,
         f.ejercicio_id IS NOT DISTINCT FROM COALESCE(
           (SELECT u.ejercicio_id FROM ultimo u WHERE u.sesion_id = f.sesion_id AND u.abierto),
           (SELECT x.ejercicio_id FROM proximo x WHERE x.sesion_id = f.sesion_id)
         )
  FROM filas f
  LEFT JOIN public.ejercicios e ON e.id = f.ejercicio_id;
$function$;

REVOKE ALL ON FUNCTION private.en_vivo_ejercicios(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.en_vivo_ejercicios(uuid[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3) Bloque «Entrenando ahora»
-- ---------------------------------------------------------------------------
-- Una sesión por alumno (la del último dato), con datos en las últimas 3 horas. Tope: 40, las de datos
-- más recientes; `total` dice cuántas hay. Orden de salida por nombre: la lista no salta al llegar datos.
CREATE OR REPLACE FUNCTION private.studio_bloque_entrenando_ahora()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  c_vigencia CONSTANT interval := interval '3 hours';
  c_tope CONSTANT integer := 40;
  v_uid uuid := (SELECT private.uid_actual());
  v_org uuid := (SELECT private.mi_organizacion());
  v_head boolean := COALESCE((SELECT private.es_admin()), false);
  v_out jsonb;
BEGIN
  IF v_uid IS NULL OR v_org IS NULL OR NOT COALESCE((SELECT private.es_entrenador_o_admin()), false) THEN
    RETURN jsonb_build_object('total', 0, 'sesiones', '[]'::jsonb);
  END IF;

  WITH vigentes AS MATERIALIZED (
    SELECT DISTINCT ON (s.alumno_id) s.id, s.alumno_id, s.dia_id, s.created_at, s.updated_at
    FROM public.registro_sesiones s
    WHERE s.estado = 'EN_CURSO'
      AND s.clase_id IS NULL
      AND s.organizacion_id = v_org
      AND s.alumno_id <> v_uid
      AND s.updated_at > now() - c_vigencia
      AND (
        (v_head AND s.alumno_id IN (
          SELECT m.perfil_id FROM public.organizacion_miembros m
          WHERE m.organizacion_id = v_org AND m.estado = 'ACTIVO'
        ))
        OR (NOT v_head AND s.alumno_id IN (SELECT private.mis_alumnos()))
      )
    ORDER BY s.alumno_id, s.updated_at DESC, s.id
  ),
  ses AS MATERIALIZED (
    SELECT v.* FROM vigentes v ORDER BY v.updated_at DESC, v.id LIMIT c_tope
  ),
  ej AS MATERIALIZED (
    SELECT e.* FROM private.en_vivo_ejercicios(ARRAY(SELECT s.id FROM ses s)) e
  ),
  resumen AS (
    SELECT e.sesion_id,
           count(*) FILTER (WHERE e.series_previstas IS NOT NULL)::integer AS total,
           count(*) FILTER (WHERE e.series_previstas IS NOT NULL AND e.series_hechas >= e.series_previstas)::integer AS hechos,
           COALESCE(sum(e.series_hechas), 0)::integer AS series,
           max(e.ultimo_dato_at) AS ultima_serie,
           max(e.nombre) FILTER (WHERE e.es_actual) AS actual
    FROM ej e
    GROUP BY e.sesion_id
  ),
  -- Consentimiento de datos de salud vigente: la última fila no revocada acepta el tratamiento y los
  -- datos de salud (misma regla que private.con_consentimiento_salud, 20261231267000).
  con_salud AS (
    SELECT u.user_id
    FROM (
      SELECT DISTINCT ON (c.user_id) c.user_id, c.acepta_tratamiento, c.acepta_datos_salud
      FROM public.consentimientos_datos c
      WHERE c.revocado_at IS NULL AND c.user_id IN (SELECT s.alumno_id FROM ses s)
      ORDER BY c.user_id, c.aceptado_at DESC, c.id DESC
    ) u
    WHERE u.acepta_tratamiento AND u.acepta_datos_salud
  ),
  -- Molestia sin atender reportada desde que empezó la sesión: solo el nivel, el mismo de v_dolor_activo.
  dolor AS (
    SELECT s.id AS sesion_id,
           max(CASE d.nivel WHEN 'alto' THEN 3 WHEN 'medio' THEN 2 ELSE 1 END) AS peso
    FROM ses s
    JOIN public.v_dolor_activo d
      ON d.alumno_id = s.alumno_id AND d.estado = 'PENDIENTE' AND d.created_at >= s.created_at
    WHERE s.alumno_id IN (SELECT c.user_id FROM con_salud c)
    GROUP BY s.id
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*)::integer FROM vigentes),
    'sesiones', COALESCE(jsonb_agg(
      jsonb_build_object(
        'sesion_id', s.id,
        'alumno_id', s.alumno_id,
        'alumno_nombre', COALESCE(NULLIF(btrim(p.nombre_completo), ''), 'Alumno'),
        'dia_nombre', dr.nombre,
        'rutina_nombre', pl.nombre,
        'empezo_at', s.created_at,
        'ultimo_dato_at', GREATEST(s.updated_at, COALESCE(r.ultima_serie, s.updated_at)),
        -- NULL = no se sabe cuántos pide el día (sesión libre, o un día que quien llama no puede leer).
        'ejercicios_total', NULLIF(COALESCE(r.total, 0), 0),
        'ejercicios_hechos', COALESCE(r.hechos, 0),
        'series_hechas', COALESCE(r.series, 0),
        'ejercicio_actual', r.actual,
        'dolor', CASE dl.peso WHEN 3 THEN 'alto' WHEN 2 THEN 'medio' WHEN 1 THEN 'bajo' END
      )
      ORDER BY COALESCE(NULLIF(btrim(p.nombre_completo), ''), 'Alumno'), s.id
    ), '[]'::jsonb)
  )
    INTO v_out
  FROM ses s
  LEFT JOIN public.perfiles p ON p.id = s.alumno_id
  LEFT JOIN public.dias_rutina dr ON dr.id = s.dia_id
  LEFT JOIN public.planes_entrenamiento pl ON pl.id = dr.plan_id
  LEFT JOIN resumen r ON r.sesion_id = s.id
  LEFT JOIN dolor dl ON dl.sesion_id = s.id;

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.studio_bloque_entrenando_ahora() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.studio_bloque_entrenando_ahora() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4) Bloque «Actividad»
-- ---------------------------------------------------------------------------
-- Pagos informados por confirmar (los que la RLS de pagos deja leer; hoy, el head coach) y sesiones
-- terminadas en las últimas 24 horas, sin los que quien llama descartó. Primero lo que espera respuesta.
-- No van el dolor (vive en «Para revisar hoy») ni las altas (viven en los avisos de alta de Equipo).
CREATE OR REPLACE FUNCTION private.studio_bloque_actividad()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  c_ventana CONSTANT interval := interval '24 hours';
  c_tope_sesiones CONSTANT integer := 30;
  c_tope_pagos CONSTANT integer := 20;
  v_uid uuid := (SELECT private.uid_actual());
  v_org uuid := (SELECT private.mi_organizacion());
  v_head boolean := COALESCE((SELECT private.es_admin()), false);
  v_fin boolean;
  v_out jsonb;
BEGIN
  IF v_uid IS NULL OR v_org IS NULL OR NOT COALESCE((SELECT private.es_entrenador_o_admin()), false) THEN
    RETURN jsonb_build_object('avisos', '[]'::jsonb);
  END IF;
  v_fin := v_head OR COALESCE((SELECT public.tiene_acceso_financiero()), false);

  WITH pagos AS MATERIALIZED (
    SELECT pg.id, pg.alumno_id, pg.informado_at AS cuando, pg.monto
    FROM public.pagos pg
    WHERE v_fin
      AND pg.estado = 'PENDIENTE'
      AND pg.informado_at IS NOT NULL
      AND pg.organizacion_id = v_org
      AND pg.alumno_id <> v_uid
      AND NOT EXISTS (
        SELECT 1 FROM public.actividad_descartes x WHERE x.usuario_id = v_uid AND x.pago_id = pg.id
      )
    ORDER BY pg.informado_at DESC, pg.id
    LIMIT c_tope_pagos
  ),
  terminadas AS MATERIALIZED (
    SELECT s.id, s.alumno_id, s.dia_id, COALESCE(s.finalizada_at, s.updated_at) AS cuando,
           s.duracion_minutos, s.cierre_automatico
    FROM public.registro_sesiones s
    WHERE s.estado = 'COMPLETADA'
      AND s.clase_id IS NULL
      AND s.organizacion_id = v_org
      AND s.alumno_id <> v_uid
      AND s.updated_at > now() - c_ventana
      AND COALESCE(s.finalizada_at, s.updated_at) > now() - c_ventana
      AND (
        (v_head AND s.alumno_id IN (
          SELECT m.perfil_id FROM public.organizacion_miembros m
          WHERE m.organizacion_id = v_org AND m.estado = 'ACTIVO'
        ))
        OR (NOT v_head AND s.alumno_id IN (SELECT private.mis_alumnos()))
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.actividad_descartes x WHERE x.usuario_id = v_uid AND x.sesion_id = s.id
      )
    ORDER BY COALESCE(s.finalizada_at, s.updated_at) DESC, s.id
    LIMIT c_tope_sesiones
  ),
  avisos AS (
    SELECT 0 AS grupo, pg.cuando, pg.id,
           jsonb_build_object(
             'id', 'pago:' || pg.id::text,
             'tipo', 'pago_informado',
             'ref_id', pg.id,
             'alumno_id', pg.alumno_id,
             'alumno_nombre', COALESCE(NULLIF(btrim(p.nombre_completo), ''), 'Alumno'),
             'cuando', pg.cuando,
             'monto', CASE WHEN v_fin THEN pg.monto ELSE NULL END
           ) AS aviso
    FROM pagos pg
    LEFT JOIN public.perfiles p ON p.id = pg.alumno_id
    UNION ALL
    SELECT 1 AS grupo, t.cuando, t.id,
           jsonb_build_object(
             'id', 'sesion:' || t.id::text,
             'tipo', 'sesion_terminada',
             'ref_id', t.id,
             'alumno_id', t.alumno_id,
             'alumno_nombre', COALESCE(NULLIF(btrim(p.nombre_completo), ''), 'Alumno'),
             'cuando', t.cuando,
             'dia_nombre', dr.nombre,
             'duracion_min', t.duracion_minutos,
             'cierre_automatico', t.cierre_automatico
           ) AS aviso
    FROM terminadas t
    LEFT JOIN public.perfiles p ON p.id = t.alumno_id
    LEFT JOIN public.dias_rutina dr ON dr.id = t.dia_id
  )
  SELECT jsonb_build_object(
    'avisos', COALESCE(jsonb_agg(a.aviso ORDER BY a.grupo, a.cuando DESC, a.id), '[]'::jsonb)
  )
    INTO v_out
  FROM avisos a;

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION private.studio_bloque_actividad() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.studio_bloque_actividad() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5) sync_studio: la definición vigente más los bloques `entrenando_ahora` y `actividad`
-- ---------------------------------------------------------------------------
-- Misma firma, mismo SECURITY INVOKER, mismo search_path y mismos GRANT. Los puntos 1 a 6d son los de
-- 20261229070000 tal como quedaron tras 20261231258000 (`private.uid_actual()`); lo nuevo es 6e y 6f.
CREATE OR REPLACE FUNCTION public.sync_studio(
  p_versiones jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := private.uid_actual();
  v_rol text;
  v_nombre text;
  v_tambien_entrena boolean;
  v_es_admin boolean := private.es_admin();
  v_financiero boolean;
  v_perfil_updated timestamptz;
  v_staff_data jsonb := '[]'::jsonb;

  v_ver_perfil text;
  v_ver_staff text;
  v_ver_planes_membresia text;
  v_ver_directorio text;
  v_ver_catalogo text;

  v_in jsonb := COALESCE(p_versiones, '{}'::jsonb);
  v_out jsonb := '{}'::jsonb;
  v_versiones jsonb;
  v_cambios boolean := false;

  -- Bloques del Inicio (GOZS-1560).
  v_hoy date := (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  v_bloque jsonb;
  v_ver text;
  v_desde date;
  v_hasta date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  -- 1) Perfil propio y permisos (escenario trampa T05a: si cambia `rol` o `acceso_financiero`
  --    global en `public.perfiles`, se invalidan `perfil`, `planes_membresia` y `directorio`).
  SELECT p.rol::text, COALESCE(p.nombre_completo, ''), p.updated_at, COALESCE(p.tambien_entrena, false)
    INTO v_rol, v_nombre, v_perfil_updated, v_tambien_entrena
  FROM public.perfiles p
  WHERE p.id = v_uid;

  v_financiero := v_es_admin OR (v_rol IS DISTINCT FROM 'ALUMNO' AND public.tiene_acceso_financiero());

  v_ver_perfil := md5(
    COALESCE(v_rol, '') || '|' ||
    COALESCE(v_nombre, '') || '|' ||
    v_financiero::text || '|' ||
    COALESCE(v_tambien_entrena, false)::text || '|' ||
    COALESCE(v_perfil_updated::text, '')
  );

  -- 2) Staff activo (lectura única y defensiva vía `listar_entrenadores_staff()`).
  IF v_rol IS DISTINCT FROM 'ALUMNO' THEN
    BEGIN
      SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
        INTO v_staff_data
      FROM public.listar_entrenadores_staff() s;
    EXCEPTION WHEN insufficient_privilege THEN
      v_staff_data := '[]'::jsonb;
    END;
    v_ver_staff := md5(COALESCE(v_rol, '') || '|' || v_staff_data::text);
  ELSE
    v_ver_staff := md5('ALUMNO|[]');
  END IF;

  -- 3) Versión barata de planes de membresía (incluye `v_rol` y `v_financiero` por enmascarado de `precio`).
  SELECT md5(
    COALESCE(v_rol, '') || '|' ||
    v_financiero::text || '|' ||
    COALESCE(count(*)::text, '0') || '|' ||
    COALESCE(max(pm.updated_at)::text, '')
  )
    INTO v_ver_planes_membresia
  FROM public.planes_membresia pm;

  -- 4) Versión barata de directorio (proyección O(1) + `perfiles.updated_at` de los visibles).
  SELECT md5(
    v_es_admin::text || '|' ||
    COALESCE(v_rol, '') || '|' ||
    v_financiero::text || '|' ||
    COALESCE(count(d.alumno_id)::text, '0') || '|' ||
    COALESCE(max(d.updated_at)::text, '') || '|' ||
    COALESCE(max(p.updated_at)::text, '')
  )
    INTO v_ver_directorio
  FROM private.leer_directorio_alumnos_seguro() d
  JOIN public.perfiles p ON p.id = d.alumno_id;

  -- 5) Versión del catálogo de ejercicios (GOZS-1565 / OPT-10).
  v_ver_catalogo := public.version_catalogo_ejercicios();

  IF (v_in ->> 'perfil') IS DISTINCT FROM v_ver_perfil THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object(
      'perfil', jsonb_build_object(
        'user_id', v_uid,
        'rol', COALESCE(v_rol, 'ENTRENADOR'),
        'nombre_completo', COALESCE(v_nombre, ''),
        'acceso_financiero', v_financiero,
        'tambien_entrena', COALESCE(v_tambien_entrena, false)
      )
    );
  END IF;

  IF (v_in ->> 'staff') IS DISTINCT FROM v_ver_staff AND v_rol IS DISTINCT FROM 'ALUMNO' THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object('staff', v_staff_data);
  END IF;

  IF (v_in ->> 'planes_membresia') IS DISTINCT FROM v_ver_planes_membresia THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object(
      'planes_membresia', COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pm.id,
            'nombre', pm.nombre,
            'limite_semanal', pm.limite_semanal,
            'cantidad_actividades', pm.cantidad_actividades,
            'duracion_meses', pm.duracion_meses,
            'precio', CASE WHEN v_financiero THEN pm.precio ELSE NULL END,
            'activo', pm.activo,
            'notas', pm.notas
          )
          ORDER BY pm.precio ASC, pm.id ASC
        )
        FROM public.planes_membresia pm
      ), '[]'::jsonb)
    );
  END IF;

  IF (v_in ->> 'directorio') IS DISTINCT FROM v_ver_directorio THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object(
      'contadores', COALESCE(public.contar_alumnos('{"pestana":"activos"}'::jsonb), '{}'::jsonb),
      'directorio_p1', COALESCE(
        public.vista_alumnos(NULL::jsonb, 50, '{"pestana":"activos"}'::jsonb),
        '{"filas":[],"siguiente":null}'::jsonb
      )
    );
  END IF;

  v_versiones := jsonb_build_object(
    'perfil', v_ver_perfil,
    'staff', v_ver_staff,
    'planes_membresia', v_ver_planes_membresia,
    'directorio', v_ver_directorio,
    'catalogo', v_ver_catalogo
  );

  -- 6) Bloques del Inicio (GOZS-1560 / OPT-02): solo si la clave viene en `p_versiones`.
  IF v_rol IS DISTINCT FROM 'ALUMNO' THEN
    -- 6a) Molestias activas: filas de `v_dolor_activo` (RLS del llamador), por EVA descendente.
    --     Sin `alumno_email`: ningún consumidor lo lee y el bloque queda en el snapshot local.
    IF v_in ? 'dolor_activo' THEN
      BEGIN
        SELECT COALESCE(jsonb_agg(to_jsonb(d) - 'alumno_email' ORDER BY d.eva DESC NULLS LAST, d.id), '[]'::jsonb)
          INTO v_bloque
        FROM public.v_dolor_activo d;
        v_ver := md5(v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('dolor_activo', v_ver);
        IF (v_in ->> 'dolor_activo') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('dolor_activo', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL; -- clave ausente en `versiones`: el cliente conserva lo que tenía
      END;
    END IF;

    -- 6b) Clases de hoy (día de Buenos Aires): el día va dentro del bloque y por lo tanto en la versión.
    IF v_in ? 'clases_hoy' THEN
      BEGIN
        v_bloque := private.studio_bloque_clases_hoy(v_hoy);
        v_ver := md5(v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('clases_hoy', v_ver);
        IF (v_in ->> 'clases_hoy') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('clases_hoy', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    -- 6c) Estancados: `dias_sin_pr` crece con los días, así que el día entra en la versión.
    --     `obtener_alumnos_estancados()` es INVOKER: la RLS de las marcas acota a los alumnos visibles.
    IF v_in ? 'estancados' THEN
      BEGIN
        SELECT COALESCE(
          jsonb_agg(jsonb_build_object('alumno_id', e.alumno_id, 'dias_sin_pr', e.dias_sin_pr) ORDER BY e.alumno_id),
          '[]'::jsonb
        )
          INTO v_bloque
        FROM public.obtener_alumnos_estancados() e;
        v_ver := md5(to_char(v_hoy, 'YYYY-MM-DD') || '|' || v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('estancados', v_ver);
        IF (v_in ->> 'estancados') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('estancados', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    -- 6d) KPIs del mes: del día 1 a hoy (o el rango que mande el cliente). Sin versión barata
    --     exacta: se calcula y se devuelve solo si cambió el md5 del resultado.
    IF v_in ? 'kpis_mes' THEN
      BEGIN
        v_desde := NULLIF(v_in #>> '{kpis_rango,desde}', '')::date;
        v_hasta := NULLIF(v_in #>> '{kpis_rango,hasta}', '')::date;
        IF v_desde IS NULL OR v_hasta IS NULL OR v_desde > v_hasta THEN
          v_desde := date_trunc('month', v_hoy)::date;
          v_hasta := v_hoy;
        END IF;
        SELECT jsonb_build_object(
          'desde', to_char(v_desde, 'YYYY-MM-DD'),
          'hasta', to_char(v_hasta, 'YYYY-MM-DD'),
          'fila', (SELECT to_jsonb(k) FROM public.obtener_kpis_negocio(v_desde, v_hasta) k LIMIT 1)
        )
          INTO v_bloque;
        v_ver := md5(v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('kpis_mes', v_ver);
        IF (v_in ->> 'kpis_mes') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('kpis_mes', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    -- 6e) Entrenando ahora: sesiones en curso con su resumen. La versión cambia cuando llega un dato o
    --     cuando una sesión deja de estar vigente; el reloj no entra en el contenido.
    IF v_in ? 'entrenando_ahora' THEN
      BEGIN
        v_bloque := private.studio_bloque_entrenando_ahora();
        v_ver := md5(v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('entrenando_ahora', v_ver);
        IF (v_in ->> 'entrenando_ahora') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('entrenando_ahora', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    -- 6f) Actividad: pagos informados por confirmar y sesiones terminadas, sin lo descartado por quien llama.
    IF v_in ? 'actividad' THEN
      BEGIN
        v_bloque := private.studio_bloque_actividad();
        v_ver := md5(v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('actividad', v_ver);
        IF (v_in ->> 'actividad') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('actividad', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'sin_cambios', NOT v_cambios,
    'versiones', v_versiones,
    'bloques', v_out
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_studio(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_studio(jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6) Series de una sesión en curso, bajo demanda
-- ---------------------------------------------------------------------------
-- Se pide al desplegar la sesión, nunca en el arranque. La misma puerta que el bloque: equipo de la
-- organización, head coach toda la org y coach sus asignados, sesión EN_CURSO con datos en las últimas
-- 3 horas y nunca la propia. Lo que no pasa la puerta responde igual que lo que no existe (P0002).
-- Sin texto libre: ni notas, ni la nota de dolor, ni el video.
CREATE OR REPLACE FUNCTION public.sesion_en_vivo_series(p_sesion_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  c_vigencia CONSTANT interval := interval '3 hours';
  v_uid uuid := (SELECT private.uid_actual());
  v_org uuid;
  v_head boolean;
  v_ultimo timestamptz;
  v_out jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  v_org := (SELECT private.mi_organizacion());
  IF v_org IS NULL OR NOT COALESCE((SELECT private.es_entrenador_o_admin()), false) THEN
    RAISE EXCEPTION 'Sin acceso a las sesiones en curso' USING ERRCODE = '42501';
  END IF;
  v_head := COALESCE((SELECT private.es_admin()), false);

  SELECT s.updated_at
    INTO v_ultimo
  FROM public.registro_sesiones s
  WHERE s.id = p_sesion_id
    AND s.estado = 'EN_CURSO'
    AND s.clase_id IS NULL
    AND s.organizacion_id = v_org
    AND s.alumno_id <> v_uid
    AND s.updated_at > now() - c_vigencia
    AND (
      (v_head AND s.alumno_id IN (
        SELECT m.perfil_id FROM public.organizacion_miembros m
        WHERE m.organizacion_id = v_org AND m.estado = 'ACTIVO'
      ))
      OR (NOT v_head AND s.alumno_id IN (SELECT private.mis_alumnos()))
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No encontramos esa sesión en curso' USING ERRCODE = 'P0002';
  END IF;

  SELECT jsonb_build_object(
    'sesion_id', p_sesion_id,
    'ultimo_dato_at', GREATEST(v_ultimo, COALESCE(max(e.ultimo_dato_at), v_ultimo)),
    'ejercicios', COALESCE(jsonb_agg(
      jsonb_build_object(
        'ejercicio_id', e.ejercicio_id,
        'nombre', e.nombre,
        'series_previstas', e.series_previstas,
        'series_hechas', e.series_hechas,
        'es_actual', e.es_actual,
        'series', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'numero', rs.numero_serie,
              'peso_kg', rs.peso_kg,
              'reps', rs.reps_hechas,
              'rpe', rs.rpe_real,
              'tipo', rs.set_type
            )
            ORDER BY rs.numero_serie
          )
          FROM public.registro_series rs
          WHERE rs.sesion_id = p_sesion_id AND rs.ejercicio_id = e.ejercicio_id AND rs.completada
        ), '[]'::jsonb)
      )
      ORDER BY e.orden NULLS LAST, e.ultimo_dato_at NULLS LAST, e.ejercicio_id
    ), '[]'::jsonb)
  )
    INTO v_out
  FROM private.en_vivo_ejercicios(ARRAY[p_sesion_id]) e;

  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.sesion_en_vivo_series(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sesion_en_vivo_series(uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.sesion_en_vivo_series(uuid) IS
  'Inicio · Entrenando ahora: series de una sesión en curso, al desplegarla. Equipo de la org; head coach toda la org, coach sus asignados. Sin texto libre. INVOKER.';

-- ---------------------------------------------------------------------------
-- 7) Descartar un aviso de «Actividad»
-- ---------------------------------------------------------------------------
-- Recibe el tipo (lista cerrada) y el id de la sesión o del pago; la persona, la organización y la
-- fecha las pone la base. Solo sobre algo que quien llama puede leer. Repetirlo no hace nada.
CREATE OR REPLACE FUNCTION public.descartar_actividad(p_tipo text, p_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT private.uid_actual());
  v_org uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  v_org := (SELECT private.mi_organizacion());
  IF v_org IS NULL OR NOT COALESCE((SELECT private.es_entrenador_o_admin()), false) THEN
    RAISE EXCEPTION 'Sin acceso a la actividad de Inicio' USING ERRCODE = '42501';
  END IF;
  IF p_id IS NULL OR p_tipo IS NULL OR p_tipo NOT IN ('SESION_TERMINADA', 'PAGO_INFORMADO') THEN
    RAISE EXCEPTION 'Aviso inválido' USING ERRCODE = '22023';
  END IF;

  IF p_tipo = 'SESION_TERMINADA' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.registro_sesiones s
      WHERE s.id = p_id AND s.organizacion_id = v_org AND s.estado = 'COMPLETADA' AND s.alumno_id <> v_uid
    ) THEN
      RAISE EXCEPTION 'Aviso inexistente' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.actividad_descartes (organizacion_id, usuario_id, tipo, sesion_id)
    VALUES (v_org, v_uid, p_tipo, p_id)
    ON CONFLICT (usuario_id, sesion_id) WHERE sesion_id IS NOT NULL DO NOTHING;
  ELSE
    IF NOT EXISTS (
      SELECT 1 FROM public.pagos pg
      WHERE pg.id = p_id AND pg.organizacion_id = v_org AND pg.informado_at IS NOT NULL AND pg.alumno_id <> v_uid
    ) THEN
      RAISE EXCEPTION 'Aviso inexistente' USING ERRCODE = 'P0002';
    END IF;
    INSERT INTO public.actividad_descartes (organizacion_id, usuario_id, tipo, pago_id)
    VALUES (v_org, v_uid, p_tipo, p_id)
    ON CONFLICT (usuario_id, pago_id) WHERE pago_id IS NOT NULL DO NOTHING;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.descartar_actividad(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.descartar_actividad(text, uuid) TO authenticated, service_role;

COMMENT ON FUNCTION public.descartar_actividad(text, uuid) IS
  'Inicio · Actividad: oculta un aviso solo para quien llama. No toca la sesión ni el pago. INVOKER, idempotente.';

COMMIT;
