-- GOZS-1651 (OPT-06): registrar el entrenamiento con una sola escritura por envio.
-- La cola offline del alumno (sendSessionGroup) y el cierre (syncSessionToSupabase) hacian 2 viajes
-- por envio: upsert de registro_sesiones y despues upsert de registro_series. Esta RPC hace las dos
-- escrituras en una transaccion y devuelve lo que cambio.
--
-- SECURITY INVOKER: todo se escribe bajo la RLS del alumno (registro_sesiones y registro_series solo
-- dejan insertar y actualizar al alumno duenio o a un admin). No cambia tablas, politicas ni triggers.
--
-- Entrada p_lote:
--   { "sesion": { id, alumno_id?, dia_id?, dia_sugerido_id?, motivo_cambio_dia?,
--                 estado? ('COMPLETADA' solo al cerrar), duracion_minutos?, finalizada_at?, cierre_automatico? },
--     "series": [ { ejercicio_id, numero_serie, peso_kg, reps_hechas, rpe_real, set_type,
--                   pain_reported, pain_notes, video_url } ],               -- registro completo
--     "series_parciales": [ { ejercicio_id, numero_serie, peso_kg, reps_hechas } ] }  -- solo peso y reps
--
-- Reglas (las mismas que el cliente de antes):
--   * lote que no cierra: INSERT .. ON CONFLICT (id) DO NOTHING con estado EN_CURSO; una serie tardia
--     no reabre una sesion COMPLETADA;
--   * lote que cierra: INSERT .. ON CONFLICT (id) DO UPDATE solo de las claves presentes;
--   * dia borrado por el entrenador (FK 23503): se reintenta con dia_id y dia_sugerido_id en NULL;
--   * series por (sesion_id, ejercicio_id, numero_serie); una fila invalida no tira las validas.
-- Idempotencia: cada DO UPDATE lleva WHERE .. IS DISTINCT FROM. Reenviar un lote ya aplicado no
-- reescribe filas: no sube updated_at ni dispara los triggers de volumen y marcas.
--
-- Salida: { sesion: {id, estado, dia_id, finalizada_at, duracion_minutos, volumen_total_kg,
--           effective_volume_kg, updated_at}, series: [{id, ejercicio_id, numero_serie, updated_at}],
--           sin_cambios: n, rechazadas: [{ejercicio_id, numero_serie, codigo, parcial}], dia_descartado: bool }

CREATE OR REPLACE FUNCTION public.registrar_entrenamiento_lote(p_lote jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_uid        uuid := (SELECT auth.uid());
  v_ses        jsonb := coalesce(p_lote->'sesion', '{}'::jsonb);
  v_id         uuid;
  v_alumno     uuid;
  v_finaliza   boolean;
  v_dia        uuid;
  v_dia_sug    uuid;
  v_dur        integer;
  v_descartado boolean := false;
  v_series     jsonb := '[]'::jsonb;
  v_rech       jsonb := '[]'::jsonb;
  v_total      integer := 0;
  v_fila       jsonb;
  v_una        jsonb;
  v_n_series   integer;
  v_n_parc     integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_lote) IS DISTINCT FROM 'object' OR NULLIF(v_ses->>'id', '') IS NULL THEN
    RAISE EXCEPTION 'Lote sin sesion.id' USING ERRCODE = '22023';
  END IF;
  v_n_series := CASE WHEN jsonb_typeof(p_lote->'series') = 'array' THEN jsonb_array_length(p_lote->'series') ELSE 0 END;
  v_n_parc   := CASE WHEN jsonb_typeof(p_lote->'series_parciales') = 'array' THEN jsonb_array_length(p_lote->'series_parciales') ELSE 0 END;
  IF v_n_series + v_n_parc > 500 THEN
    RAISE EXCEPTION 'Lote demasiado grande' USING ERRCODE = '22023';
  END IF;

  v_id       := (v_ses->>'id')::uuid;
  v_alumno   := coalesce(NULLIF(v_ses->>'alumno_id', '')::uuid, v_uid);
  v_finaliza := (v_ses->>'estado') = 'COMPLETADA';
  v_dia      := NULLIF(v_ses->>'dia_id', '')::uuid;
  v_dia_sug  := NULLIF(v_ses->>'dia_sugerido_id', '')::uuid;
  v_dur      := LEAST(GREATEST((v_ses->>'duracion_minutos')::numeric, 0), 480)::integer;

  -- 1. Cabecera. Dos intentos como hoy: si el dia ya no existe (23503) se guarda sin dia.
  FOR intento IN 1..2 LOOP
    BEGIN
      IF v_finaliza IS TRUE THEN
        INSERT INTO public.registro_sesiones AS t
               (id, alumno_id, dia_id, dia_sugerido_id, motivo_cambio_dia, duracion_minutos, estado,
                finalizada_at, cierre_automatico)
        VALUES (v_id, v_alumno, v_dia, v_dia_sug, v_ses->>'motivo_cambio_dia', v_dur, 'COMPLETADA',
                (v_ses->>'finalizada_at')::timestamptz, coalesce((v_ses->>'cierre_automatico')::boolean, false))
        ON CONFLICT (id) DO UPDATE SET
               dia_id            = CASE WHEN v_ses ? 'dia_id' OR v_descartado THEN EXCLUDED.dia_id ELSE t.dia_id END,
               dia_sugerido_id   = CASE WHEN v_ses ? 'dia_sugerido_id' OR v_descartado THEN EXCLUDED.dia_sugerido_id ELSE t.dia_sugerido_id END,
               motivo_cambio_dia = CASE WHEN v_ses ? 'motivo_cambio_dia' THEN EXCLUDED.motivo_cambio_dia ELSE t.motivo_cambio_dia END,
               duracion_minutos  = CASE WHEN v_ses ? 'duracion_minutos' THEN EXCLUDED.duracion_minutos ELSE t.duracion_minutos END,
               estado            = 'COMPLETADA',
               finalizada_at     = CASE WHEN v_ses ? 'finalizada_at' THEN EXCLUDED.finalizada_at ELSE t.finalizada_at END,
               cierre_automatico = CASE WHEN v_ses ? 'cierre_automatico' THEN EXCLUDED.cierre_automatico ELSE t.cierre_automatico END
         WHERE (t.estado, t.dia_id, t.dia_sugerido_id, t.motivo_cambio_dia, t.duracion_minutos, t.finalizada_at, t.cierre_automatico)
               IS DISTINCT FROM
               ('COMPLETADA',
                CASE WHEN v_ses ? 'dia_id' OR v_descartado THEN EXCLUDED.dia_id ELSE t.dia_id END,
                CASE WHEN v_ses ? 'dia_sugerido_id' OR v_descartado THEN EXCLUDED.dia_sugerido_id ELSE t.dia_sugerido_id END,
                CASE WHEN v_ses ? 'motivo_cambio_dia' THEN EXCLUDED.motivo_cambio_dia ELSE t.motivo_cambio_dia END,
                CASE WHEN v_ses ? 'duracion_minutos' THEN EXCLUDED.duracion_minutos ELSE t.duracion_minutos END,
                CASE WHEN v_ses ? 'finalizada_at' THEN EXCLUDED.finalizada_at ELSE t.finalizada_at END,
                CASE WHEN v_ses ? 'cierre_automatico' THEN EXCLUDED.cierre_automatico ELSE t.cierre_automatico END);
      ELSE
        INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, motivo_cambio_dia, estado)
        VALUES (v_id, v_alumno, v_dia, v_dia_sug, v_ses->>'motivo_cambio_dia', 'EN_CURSO')
        ON CONFLICT (id) DO NOTHING;
      END IF;
      EXIT;
    EXCEPTION WHEN foreign_key_violation THEN
      IF intento = 2 OR (v_dia IS NULL AND v_dia_sug IS NULL) THEN
        RAISE;
      END IF;
      v_dia := NULL;
      v_dia_sug := NULL;
      v_descartado := true;
    END;
  END LOOP;

  -- 2. Series completas. Primero todas juntas (1 sentencia, 1 disparo de los triggers por sentencia).
  --    Si alguna fila viola una restriccion, se repite fila por fila para salvar las validas.
  IF v_n_series > 0 THEN
    BEGIN
      WITH cambiadas AS (
        INSERT INTO public.registro_series AS t
               (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, set_type,
                pain_reported, pain_notes, video_url)
        SELECT v_id, x.ejercicio_id, x.numero_serie, coalesce(x.peso_kg, 0), coalesce(x.reps_hechas, 0), x.rpe_real,
               true, coalesce(x.set_type, 'NORMAL'), coalesce(x.pain_reported, false), x.pain_notes, x.video_url
          FROM jsonb_to_recordset(p_lote->'series') AS x(
                 ejercicio_id uuid, numero_serie integer, peso_kg numeric, reps_hechas integer, rpe_real numeric,
                 set_type text, pain_reported boolean, pain_notes text, video_url text)
        ON CONFLICT (sesion_id, ejercicio_id, numero_serie) DO UPDATE SET
               peso_kg = EXCLUDED.peso_kg, reps_hechas = EXCLUDED.reps_hechas, rpe_real = EXCLUDED.rpe_real,
               completada = true, set_type = EXCLUDED.set_type, pain_reported = EXCLUDED.pain_reported,
               pain_notes = EXCLUDED.pain_notes, video_url = EXCLUDED.video_url
         WHERE (t.peso_kg, t.reps_hechas, t.rpe_real, t.completada, t.set_type, t.pain_reported, t.pain_notes, t.video_url)
               IS DISTINCT FROM
               (EXCLUDED.peso_kg, EXCLUDED.reps_hechas, EXCLUDED.rpe_real, true, EXCLUDED.set_type,
                EXCLUDED.pain_reported, EXCLUDED.pain_notes, EXCLUDED.video_url)
        RETURNING t.id, t.ejercicio_id, t.numero_serie, t.updated_at
      )
      SELECT v_series || coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb) INTO v_series FROM cambiadas c;
      v_total := v_total + v_n_series;
    -- cardinality_violation: la misma serie dos veces en el lote; fila por fila la ultima gana.
    EXCEPTION WHEN check_violation OR foreign_key_violation OR not_null_violation OR cardinality_violation
                OR numeric_value_out_of_range OR invalid_text_representation OR string_data_right_truncation THEN
      FOR v_fila IN SELECT e FROM jsonb_array_elements(p_lote->'series') AS e LOOP
        BEGIN
          WITH cambiadas AS (
            INSERT INTO public.registro_series AS t
                   (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, set_type,
                    pain_reported, pain_notes, video_url)
            SELECT v_id, x.ejercicio_id, x.numero_serie, coalesce(x.peso_kg, 0), coalesce(x.reps_hechas, 0), x.rpe_real,
                   true, coalesce(x.set_type, 'NORMAL'), coalesce(x.pain_reported, false), x.pain_notes, x.video_url
              FROM jsonb_to_record(v_fila) AS x(
                     ejercicio_id uuid, numero_serie integer, peso_kg numeric, reps_hechas integer, rpe_real numeric,
                     set_type text, pain_reported boolean, pain_notes text, video_url text)
            ON CONFLICT (sesion_id, ejercicio_id, numero_serie) DO UPDATE SET
                   peso_kg = EXCLUDED.peso_kg, reps_hechas = EXCLUDED.reps_hechas, rpe_real = EXCLUDED.rpe_real,
                   completada = true, set_type = EXCLUDED.set_type, pain_reported = EXCLUDED.pain_reported,
                   pain_notes = EXCLUDED.pain_notes, video_url = EXCLUDED.video_url
             WHERE (t.peso_kg, t.reps_hechas, t.rpe_real, t.completada, t.set_type, t.pain_reported, t.pain_notes, t.video_url)
                   IS DISTINCT FROM
                   (EXCLUDED.peso_kg, EXCLUDED.reps_hechas, EXCLUDED.rpe_real, true, EXCLUDED.set_type,
                    EXCLUDED.pain_reported, EXCLUDED.pain_notes, EXCLUDED.video_url)
            RETURNING t.id, t.ejercicio_id, t.numero_serie, t.updated_at
          )
          SELECT to_jsonb(c) INTO v_una FROM cambiadas c;
          IF v_una IS NOT NULL THEN
            v_series := v_series || jsonb_build_array(v_una);
          END IF;
          v_total := v_total + 1;
        EXCEPTION WHEN check_violation OR foreign_key_violation OR not_null_violation
                    OR numeric_value_out_of_range OR invalid_text_representation OR string_data_right_truncation THEN
          v_rech := v_rech || jsonb_build_array(jsonb_build_object(
                      'ejercicio_id', v_fila->'ejercicio_id', 'numero_serie', v_fila->'numero_serie',
                      'codigo', SQLSTATE, 'parcial', false));
        END;
      END LOOP;
    END;
  END IF;

  -- 3. Ediciones parciales (solo peso y reps), fila por fila porque son pocas y raras.
  IF v_n_parc > 0 THEN
    FOR v_fila IN SELECT e FROM jsonb_array_elements(p_lote->'series_parciales') AS e LOOP
      BEGIN
        WITH cambiadas AS (
          INSERT INTO public.registro_series AS t (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas)
          SELECT v_id, x.ejercicio_id, x.numero_serie, coalesce(x.peso_kg, 0), coalesce(x.reps_hechas, 0)
            FROM jsonb_to_record(v_fila) AS x(ejercicio_id uuid, numero_serie integer, peso_kg numeric, reps_hechas integer)
          ON CONFLICT (sesion_id, ejercicio_id, numero_serie) DO UPDATE SET
                 peso_kg = EXCLUDED.peso_kg, reps_hechas = EXCLUDED.reps_hechas
           WHERE (t.peso_kg, t.reps_hechas) IS DISTINCT FROM (EXCLUDED.peso_kg, EXCLUDED.reps_hechas)
          RETURNING t.id, t.ejercicio_id, t.numero_serie, t.updated_at
        )
        SELECT to_jsonb(c) INTO v_una FROM cambiadas c;
        IF v_una IS NOT NULL THEN
          v_series := v_series || jsonb_build_array(v_una);
        END IF;
        v_total := v_total + 1;
      EXCEPTION WHEN check_violation OR foreign_key_violation OR not_null_violation
                  OR numeric_value_out_of_range OR invalid_text_representation THEN
        v_rech := v_rech || jsonb_build_array(jsonb_build_object(
                    'ejercicio_id', v_fila->'ejercicio_id', 'numero_serie', v_fila->'numero_serie',
                    'codigo', SQLSTATE, 'parcial', true));
      END;
    END LOOP;
  END IF;

  RETURN jsonb_build_object(
    'sesion', (SELECT jsonb_build_object(
                        'id', s.id, 'estado', s.estado, 'dia_id', s.dia_id, 'finalizada_at', s.finalizada_at,
                        'duracion_minutos', s.duracion_minutos, 'volumen_total_kg', s.volumen_total_kg,
                        'effective_volume_kg', s.effective_volume_kg, 'updated_at', s.updated_at)
                 FROM public.registro_sesiones s WHERE s.id = v_id),
    'series', v_series,
    'sin_cambios', v_total - jsonb_array_length(v_series),
    'rechazadas', v_rech,
    'dia_descartado', v_descartado);
END;
$function$;

REVOKE ALL ON FUNCTION public.registrar_entrenamiento_lote(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_entrenamiento_lote(jsonb) TO authenticated;

COMMENT ON FUNCTION public.registrar_entrenamiento_lote(jsonb) IS
  'GOZS-1651 (OPT-06): una escritura por envio de la cola del alumno (sesion + series). SECURITY INVOKER, idempotente.';
