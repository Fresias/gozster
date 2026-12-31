-- ============================================================================
-- Ficha del alumno · panel «Ejercicios por día» (decisión 9 del dueño, 29/12/2026).
--
-- El panel muestra, para cada ejercicio de la rutina del alumno, la mejor carga efectiva de sus últimas
-- 8 sesiones, y deja que cada coach destaque los ejercicios que quiere tener a mano. Convive con el
-- panel de 1RM: no lo reemplaza.
--
-- 1) public.ejercicios_destacados: qué ejercicios destacó cada coach para cada alumno. Por ejercicio_id,
--    nunca por nombre. Una fila por (coach, alumno, ejercicio). No va en canvas_layout_entrenador (una
--    fila por coach con tope de 8 KB).
--      · RLS de fila propia: cada coach lee, crea y borra solo lo suyo, y solo sobre un alumno al que
--        llega (head coach de su organización o alumno asignado, el mismo conjunto que la ficha).
--      · organizacion_id NOT NULL, tomada del alumno (trigger) e inmutable; RESTRICTIVE por organización
--        y su clon para org_definer, como el resto de las tablas de negocio.
--      · Sin UPDATE: destacar es insertar y dejar de destacar es borrar.
-- 2) public.destacar_ejercicio_alumno(p_alumno_id, p_ejercicio_id, p_destacado): la única escritura que
--    usa la app. INVOKER (la RLS de arriba decide), idempotente, con la puerta de la ficha más la
--    organización del alumno, y un tope de 60 destacados por coach y alumno. Devuelve los destacados de
--    ese coach para ese alumno.
-- 3) public.ficha_alumno: suma el bloque `cargas_por_ejercicio`. El resto de la función es el de
--    20261231255000, sin cambios (mismos parámetros, misma puerta, mismos bloques, SECURITY INVOKER).
--      · `plan_id`: la rutina sobre la que se armó, elegida como la elige Studio (la ACTIVA; si no hay,
--        la más nueva). NULL si el alumno no tiene rutinas.
--      · `ejercicios`: por cada ejercicio de esa rutina con sesiones, sus últimas 8 sesiones (de la más
--        vieja a la más nueva, cada ejercicio con sus propias fechas). Por sesión: `marcas`, el mejor
--        peso por cantidad de repeticiones entre las series efectivas con kilos (como `marcas.mejores`:
--        el cliente saca de ahí la mejor carga y aplica la regla de progreso de src/lib/progresion.ts,
--        sin fórmulas en SQL), y `tope`, la mayor cantidad de repeticiones o segundos de una serie
--        efectiva (para los ejercicios sin kilos).
--        Serie efectiva: completada, con repeticiones y que no es de calentamiento.
--      · `destacados`: los ejercicio_id que destacó quien llama para este alumno.
--    Se agrega en SQL para no paginar el historial en el cliente; con `solo_historial` no viaja.
--
-- Idempotente: CREATE TABLE/INDEX IF NOT EXISTS, CREATE OR REPLACE y DROP ... IF EXISTS.
-- Rollback: recrear public.ficha_alumno con el cuerpo de 20261231255000; DROP FUNCTION
-- public.destacar_ejercicio_alumno(uuid, uuid, boolean); DROP TABLE public.ejercicios_destacados.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Ejercicios destacados por coach y alumno
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ejercicios_destacados (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organizacion_id uuid NOT NULL REFERENCES public.organizaciones (id) ON DELETE RESTRICT,
  -- La identidad sale de private.uid_actual(), no de auth. directo (GOZS-1826).
  entrenador_id uuid NOT NULL DEFAULT private.uid_actual() REFERENCES public.perfiles (id) ON DELETE CASCADE,
  alumno_id uuid NOT NULL REFERENCES public.perfiles (id) ON DELETE CASCADE,
  ejercicio_id uuid NOT NULL REFERENCES public.ejercicios (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ejercicios_destacados_uno_por_ejercicio UNIQUE (entrenador_id, alumno_id, ejercicio_id),
  CONSTRAINT ejercicios_destacados_no_a_si_mismo CHECK (entrenador_id <> alumno_id)
);
COMMENT ON TABLE public.ejercicios_destacados IS
  'Ficha · Ejercicios por día: ejercicios que un coach destacó para un alumno. Fila propia de cada coach; no la ve nadie más.';
CREATE INDEX IF NOT EXISTS idx_ejercicios_destacados_organizacion_id ON public.ejercicios_destacados (organizacion_id);
CREATE INDEX IF NOT EXISTS idx_ejercicios_destacados_alumno_id ON public.ejercicios_destacados (alumno_id);
CREATE INDEX IF NOT EXISTS idx_ejercicios_destacados_ejercicio_id ON public.ejercicios_destacados (ejercicio_id);

ALTER TABLE public.ejercicios_destacados ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ejercicios_destacados FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.ejercicios_destacados TO authenticated;
GRANT ALL ON public.ejercicios_destacados TO service_role, org_definer;

-- La organización de la fila es la del alumno (mismo trigger que las demás tablas con alumno_id, 247000)
-- y no se cambia (259000).
DROP TRIGGER IF EXISTS trg_organizacion_id_por_defecto ON public.ejercicios_destacados;
CREATE TRIGGER trg_organizacion_id_por_defecto BEFORE INSERT ON public.ejercicios_destacados
  FOR EACH ROW EXECUTE FUNCTION private.completar_organizacion_id('alumno');
DROP TRIGGER IF EXISTS organizacion_id_inmutable ON public.ejercicios_destacados;
CREATE TRIGGER organizacion_id_inmutable BEFORE UPDATE OF organizacion_id ON public.ejercicios_destacados
  FOR EACH ROW WHEN (OLD.organizacion_id IS DISTINCT FROM NEW.organizacion_id)
  EXECUTE FUNCTION private.organizacion_id_inmutable();

-- Fila propia: lo que destaca un coach no lo ve ni lo toca otro, tampoco el head coach ni el alumno.
DROP POLICY IF EXISTS ejercicios_destacados_select ON public.ejercicios_destacados;
CREATE POLICY ejercicios_destacados_select ON public.ejercicios_destacados
  FOR SELECT TO authenticated
  USING (entrenador_id = (SELECT auth.uid()));

-- Solo sobre un alumno al que llega: el mismo conjunto que abre la ficha.
DROP POLICY IF EXISTS ejercicios_destacados_insert ON public.ejercicios_destacados;
CREATE POLICY ejercicios_destacados_insert ON public.ejercicios_destacados
  FOR INSERT TO authenticated
  WITH CHECK (
    entrenador_id = (SELECT auth.uid())
    AND ((SELECT private.es_admin()) OR alumno_id IN (SELECT private.mis_alumnos()))
  );

DROP POLICY IF EXISTS ejercicios_destacados_delete ON public.ejercicios_destacados;
CREATE POLICY ejercicios_destacados_delete ON public.ejercicios_destacados
  FOR DELETE TO authenticated
  USING (entrenador_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS ejercicios_destacados_aislamiento_org ON public.ejercicios_destacados;
CREATE POLICY ejercicios_destacados_aislamiento_org ON public.ejercicios_destacados
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (organizacion_id = (SELECT private.mi_organizacion()))
  WITH CHECK (organizacion_id = (SELECT private.mi_organizacion()));

DROP POLICY IF EXISTS ejercicios_destacados_org_definer ON public.ejercicios_destacados;
CREATE POLICY ejercicios_destacados_org_definer ON public.ejercicios_destacados
  FOR ALL TO org_definer USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS ejercicios_destacados_aislamiento_org_def ON public.ejercicios_destacados;
CREATE POLICY ejercicios_destacados_aislamiento_org_def ON public.ejercicios_destacados
  AS RESTRICTIVE FOR ALL TO org_definer
  USING ((SELECT private.sin_usuario()) OR (organizacion_id = (SELECT private.mi_organizacion())))
  WITH CHECK ((SELECT private.sin_usuario()) OR (organizacion_id = (SELECT private.mi_organizacion())));

-- ---------------------------------------------------------------------------
-- 2) Destacar o dejar de destacar un ejercicio de un alumno
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.destacar_ejercicio_alumno(
  p_alumno_id uuid,
  p_ejercicio_id uuid,
  p_destacado boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := private.uid_actual();
  c_tope CONSTANT integer := 60;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF p_alumno_id IS NULL OR p_ejercicio_id IS NULL OR p_destacado IS NULL THEN
    RAISE EXCEPTION 'Faltan el alumno, el ejercicio o si queda destacado' USING ERRCODE = '22023';
  END IF;

  -- La misma puerta que ficha_alumno, más la organización escrita: un head coach no llega a un alumno de
  -- otra organización. El mensaje no dice si el alumno existe.
  IF p_alumno_id = v_uid
     OR (SELECT private.org_de_perfil(p_alumno_id)) IS DISTINCT FROM (SELECT private.mi_organizacion())
     OR NOT (
       COALESCE((SELECT private.es_admin()), false)
       OR p_alumno_id IN (SELECT private.mis_alumnos())
     )
  THEN
    RAISE EXCEPTION 'Sin acceso a la ficha de este alumno' USING ERRCODE = '42501';
  END IF;

  IF p_destacado THEN
    -- El ejercicio tiene que ser uno que quien llama puede ver (RLS de ejercicios): la tabla no sirve para
    -- averiguar si existe un ejercicio de otra organización.
    IF NOT EXISTS (SELECT 1 FROM public.ejercicios e WHERE e.id = p_ejercicio_id) THEN
      RAISE EXCEPTION 'Ejercicio no encontrado' USING ERRCODE = 'P0002';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.ejercicios_destacados d
      WHERE d.entrenador_id = v_uid AND d.alumno_id = p_alumno_id AND d.ejercicio_id = p_ejercicio_id
    ) AND (
      SELECT count(*) FROM public.ejercicios_destacados d
      WHERE d.entrenador_id = v_uid AND d.alumno_id = p_alumno_id
    ) >= c_tope THEN
      RAISE EXCEPTION 'Tope de ejercicios destacados por alumno alcanzado (%)', c_tope USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.ejercicios_destacados (entrenador_id, alumno_id, ejercicio_id)
    VALUES (v_uid, p_alumno_id, p_ejercicio_id)
    ON CONFLICT (entrenador_id, alumno_id, ejercicio_id) DO NOTHING;
  ELSE
    DELETE FROM public.ejercicios_destacados d
    WHERE d.entrenador_id = v_uid AND d.alumno_id = p_alumno_id AND d.ejercicio_id = p_ejercicio_id;
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(d.ejercicio_id ORDER BY d.created_at, d.ejercicio_id)
    FROM public.ejercicios_destacados d
    WHERE d.entrenador_id = v_uid AND d.alumno_id = p_alumno_id
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.destacar_ejercicio_alumno(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.destacar_ejercicio_alumno(uuid, uuid, boolean) TO authenticated, service_role;
COMMENT ON FUNCTION public.destacar_ejercicio_alumno(uuid, uuid, boolean) IS
  'Ficha · Ejercicios por día: destaca (true) o deja de destacar (false) un ejercicio de un alumno para quien llama. Misma puerta que ficha_alumno. Idempotente. Devuelve sus destacados para ese alumno. INVOKER.';

-- ---------------------------------------------------------------------------
-- 3) ficha_alumno: bloque `cargas_por_ejercicio`. El resto es la definición de 20261231255000.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ficha_alumno(p_alumno_id uuid, p_sesiones jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := private.uid_actual();
  v_limite integer := LEAST(GREATEST(COALESCE((p_sesiones ->> 'limite')::integer, 10), 1), 50);
  v_cur_fecha timestamptz := (p_sesiones -> 'cursor' ->> 'fecha')::timestamptz;
  v_cur_id uuid := (p_sesiones -> 'cursor' ->> 'id')::uuid;
  v_solo_historial boolean := COALESCE((p_sesiones ->> 'solo_historial')::boolean, false);
  v_filas jsonb;
  v_siguiente jsonb;
  v_out jsonb;
  v_plan uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  IF (v_cur_fecha IS NULL) <> (v_cur_id IS NULL) THEN
    RAISE EXCEPTION 'Cursor incompleto: hacen falta fecha e id' USING ERRCODE = '22023';
  END IF;

  -- Entrenador asignado, entrenador de apoyo o ADMIN (mismo conjunto que las políticas RLS).
  -- El alumno no usa esta RPC: su pantalla es sync_alumno.
  IF NOT (
    (SELECT private.es_admin())
    OR p_alumno_id IN (SELECT private.mis_alumnos())
  ) THEN
    RAISE EXCEPTION 'Sin acceso a la ficha de este alumno' USING ERRCODE = '42501';
  END IF;

  -- Historial: se pide una fila de más para saber si hay otra página. Entra por idx_registro_sesiones_alumno_fecha.
  WITH pagina AS (
    SELECT s.id, s.alumno_id, s.fecha, s.dia_id, s.dia_sugerido_id, s.duracion_minutos, s.volumen_total_kg,
           s.effective_volume_kg, s.estado, s.motivo_cambio_dia, s.clase_id, s.finalizada_at, s.cierre_automatico
    FROM public.registro_sesiones s
    WHERE s.alumno_id = p_alumno_id
      AND (v_cur_fecha IS NULL OR (s.fecha, s.id) < (v_cur_fecha, v_cur_id))
    ORDER BY s.fecha DESC, s.id DESC
    LIMIT v_limite + 1
  ),
  visibles AS (
    SELECT * FROM pagina ORDER BY fecha DESC, id DESC LIMIT v_limite
  )
  SELECT
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'sesion', to_jsonb(v),
        'series', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', rs.id, 'sesion_id', rs.sesion_id, 'ejercicio_id', rs.ejercicio_id,
              'ejercicioNombre', COALESCE(e.nombre, 'Ejercicio'),
              'numero_serie', rs.numero_serie, 'peso_kg', rs.peso_kg, 'reps_hechas', rs.reps_hechas,
              'rpe_real', rs.rpe_real, 'completada', rs.completada, 'set_type', rs.set_type,
              'pain_reported', rs.pain_reported, 'pain_notes', rs.pain_notes,
              'notas', rs.notas, 'video_url', rs.video_url
            ) ORDER BY rs.numero_serie, rs.id
          )
          FROM public.registro_series rs
          LEFT JOIN public.ejercicios e ON e.id = rs.ejercicio_id
          WHERE rs.sesion_id = v.id
        ), '[]'::jsonb)
      ) ORDER BY v.fecha DESC, v.id DESC
    ), '[]'::jsonb),
    CASE WHEN (SELECT count(*) FROM pagina) > v_limite
         THEN (SELECT jsonb_build_object('fecha', u.fecha, 'id', u.id)
               FROM visibles u ORDER BY u.fecha, u.id LIMIT 1)
         ELSE NULL END
    INTO v_filas, v_siguiente
  FROM visibles v;

  v_out := jsonb_build_object(
    'historial', jsonb_build_object('filas', v_filas, 'siguiente', v_siguiente)
  );

  IF v_solo_historial THEN
    RETURN v_out;
  END IF;

  -- «Ejercicios por día»: la rutina que Studio muestra como activa (la ACTIVA; si no hay, la más nueva).
  SELECT pl.id INTO v_plan
  FROM public.planes_entrenamiento pl
  WHERE pl.alumno_id = p_alumno_id
  ORDER BY (pl.estado = 'ACTIVO') DESC, pl.created_at DESC, pl.id DESC
  LIMIT 1;

  RETURN v_out || jsonb_build_object(
    -- Adherencia: fechas de los últimos 371 días y la primera sesión. Reemplaza 2 lecturas.
    'adherencia', jsonb_build_object(
      'fechas', COALESCE((
        SELECT jsonb_agg(f.fecha ORDER BY f.fecha DESC)
        FROM (
          SELECT s.fecha
          FROM public.registro_sesiones s
          WHERE s.alumno_id = p_alumno_id
            AND s.fecha >= now() - interval '371 days'
          ORDER BY s.fecha DESC
          LIMIT 1000
        ) f
      ), '[]'::jsonb),
      'primera', (
        SELECT s.fecha FROM public.registro_sesiones s
        WHERE s.alumno_id = p_alumno_id
        ORDER BY s.fecha ASC
        LIMIT 1
      )
    ),
    -- Cuestionario inicial y la bandera del perfil que antes se leía en un segundo viaje.
    'cuestionario', (
      SELECT to_jsonb(c) FROM public.alumno_cuestionario_inicial c WHERE c.alumno_id = p_alumno_id
    ),
    -- Total real de sesiones: "N en total" y "Registros (N)" no dependen de la paginación.
    'total_sesiones', (
      SELECT count(*) FROM public.registro_sesiones s WHERE s.alumno_id = p_alumno_id
    ),
    -- Marcas sobre todo el historial, sin fórmulas: el cliente calcula el 1RM (Epley/Brzycki de
    -- src/lib/formulas-1rm.ts) sobre el mejor peso por (ejercicio, repeticiones); para reps fijas el 1RM
    -- crece con el peso, así que el máximo sobre estas filas es el máximo sobre todas las series.
    'marcas', jsonb_build_object(
      'mejores', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'ejercicio_id', m.ejercicio_id, 'ejercicioNombre', COALESCE(e.nombre, 'Ejercicio'),
                 'reps', m.reps, 'peso_kg', m.peso_kg
               ) ORDER BY m.ejercicio_id, m.reps)
        FROM (
          SELECT rs.ejercicio_id, rs.reps_hechas AS reps, max(rs.peso_kg) AS peso_kg
          FROM public.registro_series rs
          WHERE rs.alumno_id = p_alumno_id AND rs.peso_kg > 0 AND rs.reps_hechas > 0
          GROUP BY rs.ejercicio_id, rs.reps_hechas
        ) m
        LEFT JOIN public.ejercicios e ON e.id = m.ejercicio_id
      ), '[]'::jsonb),
      -- Insignia PR: sesiones en las que un ejercicio superó su mejor peso de todas las sesiones anteriores
      -- (la primera vez no cuenta), en orden (fecha, id). Así una sesión vieja no cargada también compite.
      'prs', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('sesion_id', w.sesion_id, 'ejercicio_id', w.ejercicio_id, 'peso_kg', w.peso_kg))
        FROM (
          SELECT x.sesion_id, x.ejercicio_id, x.peso_kg,
                 max(x.peso_kg) OVER (PARTITION BY x.ejercicio_id ORDER BY x.fecha, x.sesion_id
                                      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previo
          FROM (
            SELECT rs.sesion_id, rs.ejercicio_id, max(rs.peso_kg) AS peso_kg, ses.fecha
            FROM public.registro_series rs
            JOIN public.registro_sesiones ses ON ses.id = rs.sesion_id
            WHERE rs.alumno_id = p_alumno_id AND ses.alumno_id = p_alumno_id AND rs.peso_kg > 0
            GROUP BY rs.sesion_id, rs.ejercicio_id, ses.fecha
          ) x
        ) w
        WHERE w.previo > 0 AND w.peso_kg > w.previo
      ), '[]'::jsonb)
    ),
    'cuestionario_requerido', (
      SELECT p.cuestionario_requerido FROM public.perfiles p WHERE p.id = p_alumno_id
    ),
    -- Árbol de rutinas solo de los planes de este alumno (antes se bajaba el de todos los planes).
    'rutinas', jsonb_build_object(
      'dias', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', d.id, 'plan_id', d.plan_id, 'nombre', d.nombre, 'orden', d.orden,
                                          'repetible', d.repetible)
                         ORDER BY d.plan_id, d.orden)
        FROM public.dias_rutina d
        JOIN public.planes_entrenamiento pl ON pl.id = d.plan_id
        WHERE pl.alumno_id = p_alumno_id
      ), '[]'::jsonb),
      'ejercicios_en_rutina', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'id', er.id, 'dia_id', er.dia_id, 'ejercicio_id', er.ejercicio_id, 'orden', er.orden,
                 'series', er.series, 'repeticiones', er.repeticiones,
                 'descanso_segundos', er.descanso_segundos, 'descanso_max_segundos', er.descanso_max_segundos,
                 'rpe_objetivo', er.rpe_objetivo, 'notas', er.notas, 'es_superserie', er.es_superserie,
                 'grupo_superserie', er.grupo_superserie, 'tempo', er.tempo,
                 'force_rpe_required', er.force_rpe_required, 'tempo_activo', er.tempo_activo,
                 'tipo_serie', er.tipo_serie, 'tipo_medicion', er.tipo_medicion,
                 'tiempo_objetivo_segundos', er.tiempo_objetivo_segundos, 'es_unilateral', er.es_unilateral
               ) ORDER BY er.dia_id, er.orden)
        FROM public.ejercicios_en_rutina er
        JOIN public.dias_rutina d ON d.id = er.dia_id
        JOIN public.planes_entrenamiento pl ON pl.id = d.plan_id
        WHERE pl.alumno_id = p_alumno_id
      ), '[]'::jsonb)
    ),
    -- «Ejercicios por día»: últimas 8 sesiones de cada ejercicio de la rutina, cada uno con sus fechas.
    -- Por sesión, el mejor peso por cantidad de repeticiones (el cliente saca la mejor carga y aplica la
    -- regla de progreso de src/lib/progresion.ts) y el tope de repeticiones o segundos (ejercicios sin kilos).
    'cargas_por_ejercicio', jsonb_build_object(
      'plan_id', v_plan,
      'ejercicios', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'ejercicio_id', q.ejercicio_id, 'nombre', COALESCE(e.nombre, 'Ejercicio'),
                 'bloque_num', e.bloque_num, 'tipo_registro', e.tipo_registro,
                 'sesiones', q.sesiones
               ) ORDER BY q.ejercicio_id)
        FROM (
          SELECT u.ejercicio_id,
                 jsonb_agg(jsonb_build_object(
                   'sesion_id', u.sesion_id, 'fecha', u.fecha, 'marcas', u.marcas, 'tope', u.tope
                 ) ORDER BY u.fecha, u.sesion_id) AS sesiones
          FROM (
            SELECT t.ejercicio_id, t.sesion_id, t.fecha, t.marcas, t.tope,
                   row_number() OVER (PARTITION BY t.ejercicio_id ORDER BY t.fecha DESC, t.sesion_id DESC) AS puesto
            FROM (
              SELECT m.ejercicio_id, m.sesion_id, ses.fecha,
                     COALESCE(
                       jsonb_agg(jsonb_build_object('peso_kg', m.peso_kg, 'reps', m.reps)
                                 ORDER BY m.peso_kg DESC, m.reps DESC) FILTER (WHERE m.peso_kg > 0),
                       '[]'::jsonb
                     ) AS marcas,
                     max(m.reps) AS tope
              FROM (
                SELECT rs.ejercicio_id, rs.sesion_id, rs.reps_hechas AS reps, max(rs.peso_kg) AS peso_kg
                FROM public.registro_series rs
                WHERE rs.alumno_id = p_alumno_id
                  AND rs.ejercicio_id IN (
                    SELECT er.ejercicio_id
                    FROM public.ejercicios_en_rutina er
                    JOIN public.dias_rutina d ON d.id = er.dia_id
                    WHERE d.plan_id = v_plan
                  )
                  AND rs.completada
                  AND rs.reps_hechas > 0
                  AND upper(btrim(COALESCE(rs.set_type, ''))) NOT IN ('W', 'WARMUP')
                GROUP BY rs.ejercicio_id, rs.sesion_id, rs.reps_hechas
              ) m
              JOIN public.registro_sesiones ses ON ses.id = m.sesion_id AND ses.alumno_id = p_alumno_id
              GROUP BY m.ejercicio_id, m.sesion_id, ses.fecha
            ) t
          ) u
          WHERE u.puesto <= 8
          GROUP BY u.ejercicio_id
        ) q
        LEFT JOIN public.ejercicios e ON e.id = q.ejercicio_id
      ), '[]'::jsonb),
      -- Los destaca cada coach para sí: la RLS de ejercicios_destacados ya deja ver solo la fila propia.
      'destacados', COALESCE((
        SELECT jsonb_agg(x.ejercicio_id ORDER BY x.created_at, x.ejercicio_id)
        FROM public.ejercicios_destacados x
        WHERE x.alumno_id = p_alumno_id AND x.entrenador_id = v_uid
      ), '[]'::jsonb)
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_alumno(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_alumno(uuid, jsonb) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Respaldo: la tabla nueva se suma a las restaurables (mismo patrón que 20261231266000). GOZS-1855.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  c_firma CONSTANT text := 'public.restaurar_filas_respaldo(text,jsonb)';
  c_ancla CONSTANT text := '''bajas_head_coach_votos'', ''actividad_descartes'',';
  v_def text := pg_get_functiondef(c_firma::regprocedure);
BEGIN
  IF position('ejercicios_destacados' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(c_ancla IN v_def) = 0 THEN
    RAISE EXCEPTION '% no contiene el anclaje esperado', c_firma;
  END IF;
  EXECUTE replace(
    v_def, c_ancla,
    '''bajas_head_coach_votos'', ''actividad_descartes'', ''ejercicios_destacados'','
  );
END;
$$;

COMMIT;
