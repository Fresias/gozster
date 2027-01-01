-- Métricas · «Lesiones y molestias» (Coach Studio): matriz alumno × zona del cuerpo.
--
-- Cruza lo declarado en el cuestionario inicial (`alumno_cuestionario_inicial.zonas_lesion`) con el dolor
-- activo (`v_dolor_activo`: estado PENDIENTE o ATENDIDO) de los alumnos al alcance de quien llama.
--
-- public.metricas_salud_matriz(p_desde, p_limite, p_version_consentimiento)
--   Una lectura agregada para la tarjeta de Métricas. Se pide al entrar a la pantalla, nunca en el arranque
--   (ADR-007: el arranque sigue siendo solo `sync_studio`).
--     p_desde                    filas ya leídas (0 en la primera página).
--     p_limite                   1..100, por defecto 30.
--     p_version_consentimiento   versión del texto legal que la app da por vigente; solo puede achicar el
--                                resultado (ver private.con_consentimiento_salud).
--   Devuelve { alcance, resumen, filas, siguiente }. `alcance` dice qué miró la base: ORGANIZACION (head
--   coach) o ASIGNADOS (coach). Cada fila trae id y nombre del alumno, las zonas que declaró, la
--   fecha del cuestionario y, por zona con dolor activo, EVA, síntoma de alarma, estado, fecha y cantidad de
--   reportes. Orden: dolor sin atender (más grave primero), dolor atendido, solo declarado; después, nombre.
--
-- public.metricas_salud_rutina(p_alumno_id, p_version_consentimiento)
--   Para la fila elegida y bajo demanda: los ejercicios de la rutina ACTIVA del alumno que el catálogo marca
--   con `cuidar_molestia`. El cruce con las zonas lo hace la app (src/lib/zonas-cuerpo.ts): acá no se duplica
--   la tabla de equivalencias.
--
-- Quién ve qué (decisión de producto del 29 dic 2026, la misma regla que `ficha_alumno`):
--   HEAD_COACH: los alumnos activos de su organización. COACH: sus asignados (titular o apoyo).
--   ALUMNO y sin sesión: 42501. Otra organización: nada (RLS RESTRICTIVE por org + filtro explícito).
--
-- Datos de salud (Ley 25.326):
--   * Quien no tiene un consentimiento de datos de salud vigente no viaja: ni sus zonas ni su dolor. Cuenta
--     solo en `resumen.alumnos`; la app lo muestra como «sin datos de salud», sin distinguir el motivo.
--   * Nunca viaja texto libre: ni `molestias_o_lesiones_previas`, ni `notas_alumno`, ni `notas_profesor`, ni
--     `sintomas_alarma`. Solo zonas, EVA, una bandera de alarma, estado y fechas.
--
-- SECURITY INVOKER: todo se lee con la RLS de quien llama (como los bloques de `sync_studio` y `ficha_alumno`).
-- No se abre nada que hoy no se pueda leer; se suma el corte por rol, el de consentimiento y el de columnas.
-- La sesión se lee con private.uid_actual() (GOZS-1826: ninguna INVOKER referencia el schema auth directo).
-- Sin tablas nuevas ni cambios en lo que se guarda. Idempotente (CREATE OR REPLACE).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Consentimiento de datos de salud vigente, como conjunto
-- ---------------------------------------------------------------------------
-- Vigente = la fila más reciente NO revocada de cada alumno acepta el tratamiento y los datos de salud.
-- Revocar (`revocar_consentimiento_datos`) marca todas las filas, así que deja al alumno sin vigente.
-- Con `p_version`, además esa fila tiene que ser de esa versión del texto: quien todavía no aceptó el
-- texto nuevo, o cambió de opinión en una fila posterior, no entra. El parámetro solo puede achicar.
CREATE OR REPLACE FUNCTION private.con_consentimiento_salud(p_alumnos uuid[], p_version text DEFAULT NULL)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
  SELECT u.user_id
  FROM (
    SELECT DISTINCT ON (c.user_id)
           c.user_id, c.version, c.acepta_tratamiento, c.acepta_datos_salud
    FROM public.consentimientos_datos c
    WHERE c.revocado_at IS NULL
      AND c.user_id = ANY (p_alumnos)
    ORDER BY c.user_id, c.aceptado_at DESC, c.id DESC
  ) u
  WHERE u.acepta_tratamiento
    AND u.acepta_datos_salud
    AND (p_version IS NULL OR u.version = p_version);
$$;

REVOKE ALL ON FUNCTION private.con_consentimiento_salud(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.con_consentimiento_salud(uuid[], text) TO authenticated, service_role;

COMMENT ON FUNCTION private.con_consentimiento_salud(uuid[], text) IS
  'Métricas de salud: de los alumnos dados, los que tienen consentimiento de datos de salud vigente (última fila no revocada). INVOKER: lee con la RLS de quien llama.';

-- ---------------------------------------------------------------------------
-- 2) La matriz
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.metricas_salud_matriz(
  p_desde integer DEFAULT NULL,
  p_limite integer DEFAULT NULL,
  p_version_consentimiento text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT private.uid_actual());
  v_org uuid;
  v_head boolean;
  v_desde integer := GREATEST(COALESCE(p_desde, 0), 0);
  v_limite integer := LEAST(GREATEST(COALESCE(p_limite, 30), 1), 100);
  v_version text := NULLIF(left(btrim(COALESCE(p_version_consentimiento, '')), 40), '');
  v_out jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  -- Solo el equipo de una organización. El alumno no tiene esta pantalla: sin este corte la RLS le dejaría
  -- leer su propia fila.
  v_org := (SELECT private.mi_organizacion());
  IF v_org IS NULL OR NOT COALESCE((SELECT private.es_entrenador_o_admin()), false) THEN
    RAISE EXCEPTION 'Sin acceso a las métricas de salud' USING ERRCODE = '42501';
  END IF;
  v_head := COALESCE((SELECT private.es_admin()), false);

  WITH alcance AS MATERIALIZED (
    -- HEAD_COACH: miembros activos de su organización. COACH: sus asignados con membresía ACTIVA en mi
    -- organización. Desde 20261231261000 (GOZS-1824) mis_alumnos() también devuelve al alumno con la
    -- membresía en BAJA (para el historial), así que el estado va escrito en las dos ramas.
    -- El filtro por org va escrito aunque la RLS también lo corte.
    SELECT p.id, p.nombre_completo
    FROM public.perfiles p
    WHERE (
            (NOT v_head AND p.id IN (SELECT private.mis_alumnos()) AND p.id IN (
                  SELECT m.perfil_id
                  FROM public.organizacion_miembros m
                  WHERE m.organizacion_id = v_org AND m.estado = 'ACTIVO'
                ))
            OR (v_head AND p.id IN (
                  SELECT m.perfil_id
                  FROM public.organizacion_miembros m
                  WHERE m.organizacion_id = v_org AND m.estado = 'ACTIVO'
                ))
          )
      AND p.id <> v_uid
      AND public.es_alumno(p.rol, p.tambien_entrena)
      AND p.estado_cuenta IS DISTINCT FROM 'BAJA_ADMINISTRATIVA'
  ),
  con_salud AS MATERIALIZED (
    SELECT a.id, a.nombre_completo
    FROM alcance a
    WHERE a.id IN (
      SELECT private.con_consentimiento_salud(ARRAY(SELECT x.id FROM alcance x), v_version)
    )
  ),
  declarado AS (
    -- `sin_zona`: dijo que tiene una lesión pero la fila no trae zonas (cuestionario anterior a GOZS-1495,
    -- que solo tenía texto libre). No viaja el texto: solo que hay algo declarado sin zona.
    SELECT q.alumno_id,
           COALESCE(q.zonas_lesion, '{}'::text[]) AS zonas,
           (cardinality(COALESCE(q.zonas_lesion, '{}'::text[])) = 0
             AND (q.tiene_lesiones IS TRUE
                  OR (q.tiene_lesiones IS NULL AND btrim(COALESCE(q.molestias_o_lesiones_previas, '')) <> ''))
           ) AS sin_zona,
           q.completado_at
    FROM public.alumno_cuestionario_inicial q
    WHERE q.alumno_id IN (SELECT s.id FROM con_salud s)
  ),
  dolor AS (
    -- Un renglón por alumno y zona. Si hay algún reporte sin atender, la celda es de los sin atender;
    -- si no, de los atendidos. EVA nula cuenta 5, como en la vista.
    SELECT d.alumno_id,
           d.zona_articular AS zona,
           bool_or(d.estado = 'PENDIENTE') AS pendiente,
           max(COALESCE(d.eva, 5)) FILTER (WHERE d.estado = 'PENDIENTE') AS eva_p,
           max(COALESCE(d.eva, 5)) FILTER (WHERE d.estado <> 'PENDIENTE') AS eva_a,
           bool_or(d.es_sintoma_alarma IS TRUE OR d.severidad = 'CRITICA') FILTER (WHERE d.estado = 'PENDIENTE') AS alarma_p,
           bool_or(d.es_sintoma_alarma IS TRUE OR d.severidad = 'CRITICA') FILTER (WHERE d.estado <> 'PENDIENTE') AS alarma_a,
           max(d.fecha_reporte) FILTER (WHERE d.estado = 'PENDIENTE') AS fecha_p,
           max(d.fecha_reporte) FILTER (WHERE d.estado <> 'PENDIENTE') AS fecha_a,
           count(*) FILTER (WHERE d.estado = 'PENDIENTE') AS reportes_p,
           count(*) FILTER (WHERE d.estado <> 'PENDIENTE') AS reportes_a
    FROM public.v_dolor_activo d
    WHERE d.alumno_id IN (SELECT s.id FROM con_salud s)
    GROUP BY d.alumno_id, d.zona_articular
  ),
  dolor_zona AS (
    SELECT z.alumno_id, z.zona, z.pendiente,
           CASE WHEN z.pendiente THEN z.eva_p ELSE z.eva_a END AS eva,
           COALESCE(CASE WHEN z.pendiente THEN z.alarma_p ELSE z.alarma_a END, false) AS alarma,
           CASE WHEN z.pendiente THEN z.fecha_p ELSE z.fecha_a END AS fecha,
           CASE WHEN z.pendiente THEN z.reportes_p ELSE z.reportes_a END AS reportes
    FROM dolor z
  ),
  dolor_alumno AS (
    -- Nivel con la misma regla que la vista y que `nivelDesdeEva`: alarma o EVA 7+ = 3, EVA 4 a 6 = 2, resto 1.
    SELECT n.alumno_id,
           bool_or(n.pendiente) AS pendiente,
           max(n.nivel) FILTER (WHERE n.pendiente) AS nivel_p,
           max(n.eva) FILTER (WHERE n.pendiente) AS eva_p,
           max(n.nivel) AS nivel,
           max(n.eva) AS eva,
           jsonb_agg(jsonb_build_object(
             'zona', n.zona,
             'eva', n.eva,
             'alarma', n.alarma,
             'estado', CASE WHEN n.pendiente THEN 'PENDIENTE' ELSE 'ATENDIDO' END,
             'fecha', n.fecha,
             'reportes', n.reportes
           ) ORDER BY n.zona) AS dolores
    FROM (
      SELECT z.*, CASE WHEN z.alarma OR z.eva >= 7 THEN 3 WHEN z.eva >= 4 THEN 2 ELSE 1 END AS nivel
      FROM dolor_zona z
    ) n
    GROUP BY n.alumno_id
  ),
  filas AS (
    SELECT s.id AS alumno_id,
           COALESCE(NULLIF(btrim(s.nombre_completo), ''), 'Alumno') AS nombre,
           COALESCE(q.zonas, '{}'::text[]) AS declaradas,
           COALESCE(q.sin_zona, false) AS declarado_sin_zona,
           q.completado_at AS cuestionario_at,
           COALESCE(da.dolores, '[]'::jsonb) AS dolores,
           CASE WHEN da.pendiente THEN 0 WHEN da.alumno_id IS NOT NULL THEN 1 ELSE 2 END AS grupo,
           COALESCE(CASE WHEN da.pendiente THEN da.nivel_p ELSE da.nivel END, 0) AS nivel,
           COALESCE(CASE WHEN da.pendiente THEN da.eva_p ELSE da.eva END, 0) AS eva
    FROM con_salud s
    LEFT JOIN declarado q ON q.alumno_id = s.id AND (cardinality(q.zonas) > 0 OR q.sin_zona)
    LEFT JOIN dolor_alumno da ON da.alumno_id = s.id
    WHERE q.alumno_id IS NOT NULL OR da.alumno_id IS NOT NULL
  ),
  ordenadas AS (
    SELECT f.*,
           row_number() OVER (ORDER BY f.grupo, f.nivel DESC, f.eva DESC, lower(f.nombre), f.alumno_id) AS orden
    FROM filas f
  )
  SELECT jsonb_build_object(
    -- Lo que la base aplicó, para que la pantalla lo diga sin deducirlo del rol.
    'alcance', CASE WHEN v_head THEN 'ORGANIZACION' ELSE 'ASIGNADOS' END,
    'resumen', jsonb_build_object(
      'alumnos', (SELECT count(*) FROM alcance),
      'con_datos_salud', (SELECT count(*) FROM con_salud),
      'con_algo', (SELECT count(*) FROM filas),
      'con_dolor_activo', (SELECT count(*) FROM filas f WHERE f.grupo < 2),
      'con_dolor_pendiente', (SELECT count(*) FROM filas f WHERE f.grupo = 0)
    ),
    'filas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'alumno_id', o.alumno_id,
               'nombre', o.nombre,
               'declaradas', to_jsonb(o.declaradas),
               'declarado_sin_zona', o.declarado_sin_zona,
               'cuestionario_at', o.cuestionario_at,
               'dolores', o.dolores
             ) ORDER BY o.orden)
      FROM ordenadas o
      WHERE o.orden > v_desde AND o.orden <= v_desde + v_limite
    ), '[]'::jsonb),
    'siguiente', CASE WHEN (SELECT count(*) FROM filas) > v_desde + v_limite
                      THEN to_jsonb(v_desde + v_limite) ELSE 'null'::jsonb END
  )
  INTO v_out;

  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION public.metricas_salud_matriz(integer, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.metricas_salud_matriz(integer, integer, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.metricas_salud_matriz(integer, integer, text) IS
  'Métricas · Lesiones y molestias: por alumno al alcance (head coach: su organización; coach: sus asignados) las zonas declaradas en el cuestionario y el dolor activo por zona. Solo alumnos con consentimiento de datos de salud vigente; sin texto libre. INVOKER.';

-- ---------------------------------------------------------------------------
-- 3) La rutina de la fila elegida
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.metricas_salud_rutina(
  p_alumno_id uuid,
  p_version_consentimiento text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT private.uid_actual());
  v_org uuid;
  v_version text := NULLIF(left(btrim(COALESCE(p_version_consentimiento, '')), 40), '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  v_org := (SELECT private.mi_organizacion());
  IF v_org IS NULL OR NOT COALESCE((SELECT private.es_entrenador_o_admin()), false) THEN
    RAISE EXCEPTION 'Sin acceso a las métricas de salud' USING ERRCODE = '42501';
  END IF;

  -- La misma puerta que `ficha_alumno`, más la organización escrita: un head coach no llega a un alumno de
  -- otra organización ni para recibir una respuesta vacía. El mensaje no dice si el alumno existe.
  IF p_alumno_id IS NULL
     OR p_alumno_id = v_uid
     OR (SELECT private.org_de_perfil(p_alumno_id)) IS DISTINCT FROM v_org
     OR NOT (
       COALESCE((SELECT private.es_admin()), false)
       OR p_alumno_id IN (SELECT private.mis_alumnos())
     )
  THEN
    RAISE EXCEPTION 'Sin acceso a este alumno' USING ERRCODE = '42501';
  END IF;

  -- Sin consentimiento de datos de salud vigente no se arma el cruce (la matriz tampoco lo trae).
  IF NOT EXISTS (
    SELECT 1 FROM private.con_consentimiento_salud(ARRAY[p_alumno_id], v_version)
  ) THEN
    RETURN jsonb_build_object('con_datos_salud', false, 'con_rutina', false, 'ejercicios', '[]'::jsonb);
  END IF;

  RETURN jsonb_build_object(
    'con_datos_salud', true,
    'con_rutina', EXISTS (
      SELECT 1 FROM public.planes_entrenamiento pl
      WHERE pl.alumno_id = p_alumno_id AND pl.estado = 'ACTIVO'
    ),
    -- Solo los ejercicios que el catálogo marca con alguna molestia a cuidar; a qué zona corresponde cada
    -- una lo resuelve la app con su tabla de equivalencias.
    'ejercicios', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'plan', x.plan, 'dia', x.dia, 'dia_orden', x.dia_orden,
               'ejercicio', x.ejercicio, 'cuidar', to_jsonb(x.cuidar)
             ) ORDER BY x.plan_creado DESC, x.plan_id, x.dia_orden, x.orden, x.id)
      FROM (
        SELECT pl.id AS plan_id, pl.created_at AS plan_creado, pl.nombre AS plan,
               d.nombre AS dia, d.orden AS dia_orden,
               er.id, er.orden, e.nombre AS ejercicio, e.cuidar_molestia AS cuidar
        FROM public.planes_entrenamiento pl
        JOIN public.dias_rutina d ON d.plan_id = pl.id
        JOIN public.ejercicios_en_rutina er ON er.dia_id = d.id
        JOIN public.ejercicios e ON e.id = er.ejercicio_id
        WHERE pl.alumno_id = p_alumno_id
          AND pl.estado = 'ACTIVO'
          AND cardinality(e.cuidar_molestia) > 0
        ORDER BY pl.created_at DESC, pl.id, d.orden, er.orden, er.id
        LIMIT 200
      ) x
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.metricas_salud_rutina(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.metricas_salud_rutina(uuid, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.metricas_salud_rutina(uuid, text) IS
  'Métricas · Lesiones y molestias: ejercicios de la rutina activa de un alumno que el catálogo marca con molestias a cuidar. Misma puerta que ficha_alumno, más organización y consentimiento de datos de salud. INVOKER.';

COMMIT;
