-- GOZS-1653 (OPT-13): "Mi progreso" agregado en el servidor e historial del alumno paginado por cursor.
-- Reemplaza las lecturas REST de src/store/athlete/slice-series-progreso.ts (hasta 1.000 series y 400
-- sesiones agregadas en el telefono; 100 sesiones con todas sus series para el historial).
-- SECURITY INVOKER: las filas salen de registro_sesiones, registro_series y ejercicios bajo la RLS del
-- usuario, y ademas se filtra por (SELECT auth.uid()): la pantalla es del propio alumno.
--
-- Reglas copiadas del cliente (src/lib/mi-progreso.ts):
--   * zona America/Argentina/Buenos_Aires; mes calendario en curso y mes anterior;
--   * sesiones_mes cuenta filas de registro_sesiones del alumno sin filtrar estado (decision de Gabriel:
--     las sesiones en curso cuentan, igual que hoy);
--   * volumen_mes_kg = suma de effective_volume_kg de las sesiones del mes en curso;
--   * serie valida: completada, reps_hechas >= 1, set_type distinto de W y WARMUP;
--   * ejercicios principales: hasta 4, por sesiones distintas en los ultimos 90 dias (2.160 horas),
--     desempate por mayor peso maximo y despues por id; sin series en 90 dias se usa todo el historial;
--   * puntos: 1 por sesion, ultimas 12 sesiones del ejercicio, orden cronologico;
--     epley_max_kg = max de peso * (1 + reps / 30) sobre series con reps <= 12 y peso > 0, o 0;
--   * a_peso_corporal = hay puntos y todos tienen peso_max_kg = 0; nombre con respaldo 'Ejercicio'.
-- Diferencia deliberada: sin tope de 1.000 series ni de 400 sesiones.
--
-- mi_progreso_alumno_al recibe el reloj para poder probar el cambio de mes (la version incluye el dia
-- local). No abre datos: sigue filtrando por auth.uid() con RLS; solo cambia en que mes cae lo propio.

CREATE OR REPLACE FUNCTION public.mi_progreso_alumno_al(p_version text, p_ahora timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_uid       uuid := (SELECT auth.uid());
  v_ahora     timestamptz := coalesce(p_ahora, now());
  v_hoy       date;
  v_mes_ini   timestamptz;
  v_mes_ant   timestamptz;
  v_mes_sig   timestamptz;
  v_corte     timestamptz;
  v_version   text;
  v_recientes boolean;
  v_resumen   jsonb;
  v_ejs       jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  v_hoy     := (v_ahora AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  v_mes_ini := date_trunc('month', v_hoy)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires';
  v_mes_ant := (date_trunc('month', v_hoy) - interval '1 month')::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires';
  v_mes_sig := (date_trunc('month', v_hoy) + interval '1 month')::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires';
  v_corte   := v_ahora - interval '2160 hours';

  -- Version barata: el dia local (los cortes de mes y de 90 dias dependen del reloj) mas cantidad y ultima
  -- modificacion de las sesiones del alumno. Editar o borrar una serie sube registro_sesiones.updated_at por
  -- los triggers de volumen (recalcular_volumen_sesion_stmt_*).
  SELECT md5(concat_ws('|', v_hoy::text, count(*)::text, coalesce(max(s.updated_at)::text, '-')))
    INTO v_version
    FROM public.registro_sesiones s
   WHERE s.alumno_id = v_uid;

  IF p_version IS NOT NULL AND p_version = v_version THEN
    RETURN jsonb_build_object('version', v_version, 'sinCambios', true);
  END IF;

  SELECT jsonb_build_object(
           'sesiones_mes',          count(*) FILTER (WHERE s.fecha >= v_mes_ini AND s.fecha < v_mes_sig),
           'sesiones_mes_anterior', count(*) FILTER (WHERE s.fecha >= v_mes_ant AND s.fecha < v_mes_ini),
           'volumen_mes_kg',        coalesce(sum(s.effective_volume_kg) FILTER (WHERE s.fecha >= v_mes_ini AND s.fecha < v_mes_sig), 0))
    INTO v_resumen
    FROM public.registro_sesiones s
   WHERE s.alumno_id = v_uid
     AND s.fecha >= v_mes_ant AND s.fecha < v_mes_sig;

  SELECT EXISTS (
           SELECT 1
             FROM public.registro_sesiones s
             JOIN public.registro_series rs ON rs.sesion_id = s.id
            WHERE s.alumno_id = v_uid AND s.fecha >= v_corte
              AND rs.completada AND rs.reps_hechas >= 1
              AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W', 'WARMUP'))
    INTO v_recientes;

  WITH principales AS (
    SELECT rs.ejercicio_id,
           count(DISTINCT rs.sesion_id) AS n_sesiones,
           max(coalesce(rs.peso_kg, 0)) AS peso_max
      FROM public.registro_series rs
      JOIN public.registro_sesiones s ON s.id = rs.sesion_id
     WHERE rs.alumno_id = v_uid
       AND s.alumno_id = v_uid
       AND (NOT v_recientes OR s.fecha >= v_corte)
       AND rs.completada AND rs.reps_hechas >= 1
       AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W', 'WARMUP')
     GROUP BY rs.ejercicio_id
     ORDER BY n_sesiones DESC, peso_max DESC, rs.ejercicio_id
     LIMIT 4
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'ejercicio_id',    p.ejercicio_id,
           'nombre',          coalesce(e.nombre, 'Ejercicio'),
           'a_peso_corporal', pts.n > 0 AND pts.peso_tope = 0,
           'puntos',          pts.puntos)
           ORDER BY p.n_sesiones DESC, p.peso_max DESC, p.ejercicio_id), '[]'::jsonb)
    INTO v_ejs
    FROM principales p
    LEFT JOIN public.ejercicios e ON e.id = p.ejercicio_id
    CROSS JOIN LATERAL (
      SELECT count(*) AS n,
             coalesce(max(u.peso_max_kg), 0) AS peso_tope,
             coalesce(jsonb_agg(jsonb_build_object(
               'fecha',        u.fecha,
               'peso_max_kg',  u.peso_max_kg,
               'reps_max',     u.reps_max,
               'epley_max_kg', u.epley_max_kg) ORDER BY u.fecha), '[]'::jsonb) AS puntos
        FROM (
          SELECT s.fecha,
                 max(coalesce(rs.peso_kg, 0)) AS peso_max_kg,
                 max(rs.reps_hechas)          AS reps_max,
                 coalesce(max(rs.peso_kg::double precision * (1 + rs.reps_hechas / 30.0::double precision))
                            FILTER (WHERE rs.reps_hechas <= 12 AND rs.peso_kg > 0), 0) AS epley_max_kg
            FROM public.registro_series rs
            JOIN public.registro_sesiones s ON s.id = rs.sesion_id
           WHERE rs.alumno_id = v_uid
             AND rs.ejercicio_id = p.ejercicio_id
             AND rs.completada AND rs.reps_hechas >= 1
             AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W', 'WARMUP')
           GROUP BY s.id, s.fecha
           ORDER BY s.fecha DESC
           LIMIT 12
        ) u
    ) pts;

  RETURN jsonb_build_object('version', v_version) || v_resumen || jsonb_build_object('ejercicios', v_ejs);
END;
$function$;

REVOKE ALL ON FUNCTION public.mi_progreso_alumno_al(text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_progreso_alumno_al(text, timestamptz) TO authenticated;

-- Contrato publico de la pantalla: el reloj es el del servidor.
CREATE OR REPLACE FUNCTION public.mi_progreso_alumno(p_version text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
  SELECT public.mi_progreso_alumno_al(p_version, now());
$function$;

REVOKE ALL ON FUNCTION public.mi_progreso_alumno(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mi_progreso_alumno(text) TO authenticated;

-- Historial paginado por cursor (fecha DESC, id DESC), con columnas explicitas.
-- El cursor es la pareja (fecha, id) de la ultima sesion de la pagina anterior; sin cursor devuelve la primera.
-- `records` se calcula en el servidor contra TODO el historial anterior del alumno, porque con paginas el
-- cliente ya no tiene las sesiones viejas para comparar (hoy lo hace contarRecordsPorSesion sobre 100 sesiones,
-- src/components/athlete/historial-sesiones.tsx:56). Regla copiada: por ejercicio de la sesion, mejor peso sin
-- aproximaciones (set_type W o WARMUP); cuenta si el ejercicio ya aparecio antes y el mejor peso supera al
-- maximo anterior.
CREATE OR REPLACE FUNCTION public.historial_sesiones_alumno(
  p_antes_fecha timestamptz DEFAULT NULL,
  p_antes_id    uuid DEFAULT NULL,
  p_limite      integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
  WITH yo AS (SELECT (SELECT auth.uid()) AS uid),
  lim AS (SELECT LEAST(GREATEST(coalesce(p_limite, 20), 1), 50) AS n),
  pagina AS (
    SELECT s.id, s.alumno_id, s.dia_id, s.fecha, s.duracion_minutos, s.volumen_total_kg, s.effective_volume_kg,
           s.motivo_cambio_dia, s.dia_sugerido_id, s.estado
      FROM public.registro_sesiones s, yo
     WHERE s.alumno_id = yo.uid
       -- Sin "p IS NULL OR ...": con COALESCE el corte por fecha queda como condicion de indice
       -- (idx_registro_sesiones_alumno_fecha) tambien en el plan generico de la funcion.
       AND s.fecha <= coalesce(p_antes_fecha, 'infinity'::timestamptz)
       AND (s.fecha, s.id) < (coalesce(p_antes_fecha, 'infinity'::timestamptz),
                              coalesce(p_antes_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
     ORDER BY s.fecha DESC, s.id DESC
     LIMIT (SELECT n + 1 FROM lim)
  ),
  visibles AS (
    SELECT * FROM pagina ORDER BY fecha DESC, id DESC LIMIT (SELECT n FROM lim)
  ),
  -- Mejor peso por (sesion, ejercicio) del alumno hasta la sesion mas nueva de la pagina, en una sola pasada
  -- por las sesiones del alumno. Una version anterior de este borrador comparaba con una subconsulta por
  -- sesion y ejercicio y leia 34.871 buffers por pagina en local; esta lee una vez el historial del alumno.
  mejores AS (
    SELECT rs.sesion_id, rs.ejercicio_id, s.fecha, max(rs.peso_kg) AS mejor
      FROM public.registro_series rs
      JOIN public.registro_sesiones s ON s.id = rs.sesion_id, yo
     WHERE rs.alumno_id = yo.uid
       AND s.alumno_id = yo.uid
       AND s.fecha <= (SELECT max(v.fecha) FROM visibles v)
       AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W', 'WARMUP')
     GROUP BY rs.sesion_id, rs.ejercicio_id, s.fecha
  ),
  marcados AS (
    SELECT m.sesion_id,
           m.mejor > max(m.mejor) OVER (PARTITION BY m.ejercicio_id ORDER BY m.fecha, m.sesion_id
                                        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS es_record
      FROM mejores m
  ),
  -- MATERIALIZED: sin esto Postgres 16 mete la CTE dentro de la subconsulta por fila y la recalcula una vez por
  -- sesion de la pagina (45.597 buffers medidos en local con 20 sesiones).
  records AS MATERIALIZED (
    SELECT k.sesion_id, count(*) FILTER (WHERE k.es_record) AS n
      FROM marcados k
     WHERE k.sesion_id IN (SELECT v.id FROM visibles v)
     GROUP BY k.sesion_id
  ),
  filas AS (
    SELECT v.fecha, v.id,
           jsonb_build_object(
             'id', v.id, 'alumno_id', v.alumno_id, 'dia_id', v.dia_id, 'fecha', v.fecha, 'estado', v.estado,
             'duracion_minutos', v.duracion_minutos, 'volumen_total_kg', v.volumen_total_kg,
             'effective_volume_kg', v.effective_volume_kg, 'motivo_cambio_dia', v.motivo_cambio_dia,
             'dia_sugerido_id', v.dia_sugerido_id,
             'records', coalesce(r.n, 0),
             'series', (
               SELECT coalesce(jsonb_agg(jsonb_build_object(
                        'id', rs.id, 'sesion_id', rs.sesion_id, 'ejercicio_id', rs.ejercicio_id,
                        'ejercicio_nombre', e.nombre, 'numero_serie', rs.numero_serie, 'peso_kg', rs.peso_kg,
                        'reps_hechas', rs.reps_hechas, 'rpe_real', rs.rpe_real, 'completada', rs.completada,
                        'set_type', rs.set_type, 'pain_reported', rs.pain_reported, 'pain_notes', rs.pain_notes,
                        'video_url', rs.video_url, 'created_at', rs.created_at, 'updated_at', rs.updated_at)
                        ORDER BY rs.created_at, rs.ejercicio_id, rs.numero_serie), '[]'::jsonb)
                 FROM public.registro_series rs
                 LEFT JOIN public.ejercicios e ON e.id = rs.ejercicio_id
                WHERE rs.sesion_id = v.id
             )
           ) AS j
      FROM visibles v
      LEFT JOIN records r ON r.sesion_id = v.id
  )
  SELECT jsonb_build_object(
           'sesiones',  coalesce((SELECT jsonb_agg(f.j ORDER BY f.fecha DESC, f.id DESC) FROM filas f), '[]'::jsonb),
           'siguiente', CASE WHEN (SELECT count(*) FROM pagina) > (SELECT n FROM lim)
                             THEN (SELECT jsonb_build_object('fecha', u.fecha, 'id', u.id)
                                     FROM visibles u ORDER BY u.fecha, u.id LIMIT 1)
                             ELSE NULL END);
$function$;

REVOKE ALL ON FUNCTION public.historial_sesiones_alumno(timestamptz, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.historial_sesiones_alumno(timestamptz, uuid, integer) TO authenticated;
