-- T-31 (roadmap de rendimiento, ADR-006): frontera de marcas incremental (GOZS-1452).
--
-- `obtener_alumnos_estancados()` y `v_prs` recorrían todo el historial de series en cada lectura.
-- Ahora leen `private.marcas_alumno_ejercicio`, un resumen por (alumno, ejercicio) que mantienen los
-- triggers de `registro_series` y `registro_sesiones`. No cambia qué es una marca ni qué es estar
-- estancado: solo dónde se calcula. Las dos definiciones siguen siendo las de antes:
--   * Frontera (estancados, GOZS-1256): series completadas, reps >= 1 y no calentamiento, de
--     cualquier estado de sesión, en orden (fecha, numero_serie, id). Una serie es marca si hay
--     historial, ninguna previa la iguala o supera en peso Y reps y (peso corporal o peso >= 80 % del
--     máximo previo). La regla vive en `private.marcas_paso` y la usan el trigger, el recálculo y la
--     reconciliación.
--   * Mejor serie (v_prs, GOZS-725): completada, sesión COMPLETADA, peso > 0, reps > 0 y no
--     calentamiento; la de más peso, después más reps, la más vieja y por id.
-- Mantenimiento:
--   * INSERT: si las series nuevas del par van después de la última procesada, se aplica el paso
--     sobre la frontera (costo: su tamaño). Si alguna llega con fecha anterior (cola offline,
--     sesión cargada tarde), se recalcula el par: la marca depende del orden.
--   * UPDATE / DELETE de series y cambio de fecha de la sesión: se recalcula solo ese par.
--   * Cambio de estado de la sesión: solo cambia la mejor serie; se recalcula esa parte.
-- La tabla está en `private` porque es derivada: el respaldo no la guarda y
-- `restaurar_filas_respaldo` la reconstruye al restaurar `registro_series`.
-- Idempotente: IF NOT EXISTS, CREATE OR REPLACE, DROP ... IF EXISTS. El backfill se puede repetir.

BEGIN;

-- 1. Tabla de resumen ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.marcas_alumno_ejercicio (
  alumno_id uuid NOT NULL REFERENCES public.perfiles(id) ON DELETE CASCADE,
  ejercicio_id uuid NOT NULL REFERENCES public.ejercicios(id) ON DELETE CASCADE,
  -- Frontera de Pareto (peso, reps), su peso máximo y fechas para estancados.
  pesos numeric[] NOT NULL DEFAULT '{}',
  reps integer[] NOT NULL DEFAULT '{}',
  max_peso numeric NOT NULL DEFAULT 0,
  primera_fecha timestamptz,
  ultimo_pr_at timestamptz,
  -- Para saber si hubo marca en la ventana sin releer el par: la última marca que ya había pasado
  -- al calcular y las marcas con fecha futura (sesiones cargadas por adelantado; casi siempre vacío).
  ultimo_pr_pasado_at timestamptz,
  prs_futuros_at timestamptz[] NOT NULL DEFAULT '{}',
  -- Última serie procesada: una serie nueva anterior a esta obliga a recalcular el par.
  ultima_fecha timestamptz,
  ultima_numero_serie integer,
  ultima_serie_id uuid,
  -- Mejor serie (v_prs).
  mejor_peso numeric(6,2),
  mejor_reps integer,
  mejor_fecha timestamptz,
  mejor_serie_id uuid,
  actualizado_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (alumno_id, ejercicio_id)
);

CREATE INDEX IF NOT EXISTS idx_marcas_alumno_ejercicio_ejercicio
  ON private.marcas_alumno_ejercicio (ejercicio_id);

ALTER TABLE private.marcas_alumno_ejercicio ENABLE ROW LEVEL SECURITY;

-- Lectura con el mismo criterio que registro_series (T-30a). Sin escritura para authenticated.
DROP POLICY IF EXISTS "marcas_alumno_ejercicio_select_alumno_o_entrenador" ON private.marcas_alumno_ejercicio;
CREATE POLICY "marcas_alumno_ejercicio_select_alumno_o_entrenador" ON private.marcas_alumno_ejercicio
  FOR SELECT TO authenticated
  USING ((alumno_id = (SELECT auth.uid())) OR (alumno_id IN (SELECT private.mis_alumnos())) OR (SELECT private.es_admin()));

REVOKE ALL ON private.marcas_alumno_ejercicio FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON private.marcas_alumno_ejercicio TO authenticated, service_role;

-- Registro de la reconciliación (R-05).
CREATE TABLE IF NOT EXISTS private.marcas_reconciliacion (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ejecutada_at timestamptz NOT NULL DEFAULT now(),
  alumno_id uuid NOT NULL,
  ejercicio_id uuid NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('faltante', 'sobrante', 'distinta')),
  guardada jsonb,
  calculada jsonb
);

ALTER TABLE private.marcas_reconciliacion ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.marcas_reconciliacion FROM PUBLIC, anon, authenticated;
GRANT SELECT ON private.marcas_reconciliacion TO service_role;

-- 2. La regla (única) ----------------------------------------------------------------------------
-- Un paso de la frontera: ¿la serie (p_peso, p_rep) es marca? y la frontera y el máximo después.
-- Copia literal del cuerpo del bucle de obtener_alumnos_estancados (20261208010000).
CREATE OR REPLACE FUNCTION private.marcas_paso(
  p_pesos numeric[], p_reps integer[], p_max_peso numeric, p_peso numeric, p_rep integer,
  OUT es_pr boolean, OUT pesos numeric[], OUT reps integer[], OUT max_peso numeric
)
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_n integer := coalesce(array_length(p_pesos, 1), 0);
  i integer;
BEGIN
  es_pr := false;
  pesos := p_pesos;
  reps := p_reps;
  max_peso := greatest(p_max_peso, p_peso);

  FOR i IN 1 .. v_n LOOP
    IF p_pesos[i] >= p_peso AND p_reps[i] >= p_rep THEN
      RETURN;  -- dominada: no es marca y la frontera no cambia
    END IF;
  END LOOP;

  -- Sin historial (frontera vacía) nunca es marca; con historial aplica el piso del 80 %.
  es_pr := v_n > 0 AND (p_peso = 0 OR p_peso >= 0.8 * p_max_peso);

  -- La serie entra a la frontera y saca a las que domina.
  pesos := ARRAY[p_peso];
  reps := ARRAY[p_rep];
  FOR i IN 1 .. v_n LOOP
    IF NOT (p_pesos[i] <= p_peso AND p_reps[i] <= p_rep) THEN
      pesos := pesos || p_pesos[i];
      reps := reps || p_reps[i];
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_paso(numeric[], integer[], numeric, numeric, integer) FROM PUBLIC, anon, authenticated;

-- Mejor serie del par según v_prs (usa idx_registro_series_alumno_ejercicio).
CREATE OR REPLACE FUNCTION private.marcas_mejor(p_alumno uuid, p_ejercicio uuid)
RETURNS TABLE (peso_kg numeric, reps integer, fecha timestamptz, serie_id uuid)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT s.peso_kg, s.reps_hechas, se.fecha, s.id
  FROM public.registro_series s
  JOIN public.registro_sesiones se ON se.id = s.sesion_id
  WHERE s.alumno_id = p_alumno
    AND s.ejercicio_id = p_ejercicio
    AND s.completada
    AND se.estado = 'COMPLETADA'
    AND s.peso_kg > 0
    AND s.reps_hechas > 0
    AND s.set_type NOT IN ('WARMUP', 'W')
  ORDER BY s.peso_kg DESC, s.reps_hechas DESC, se.fecha ASC, s.id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION private.marcas_mejor(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Agrega una marca a las fechas del resumen: futura (respecto de now()) o pasada.
CREATE OR REPLACE FUNCTION private.marcas_anotar_pr(INOUT m private.marcas_alumno_ejercicio, p_fecha timestamptz)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  m.ultimo_pr_at := greatest(m.ultimo_pr_at, p_fecha);
  IF p_fecha > now() THEN
    m.prs_futuros_at := m.prs_futuros_at || p_fecha;
  ELSE
    m.ultimo_pr_pasado_at := greatest(m.ultimo_pr_pasado_at, p_fecha);
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_anotar_pr(private.marcas_alumno_ejercicio, timestamptz) FROM PUBLIC, anon, authenticated;

-- Cálculo completo de un par desde sus series (no escribe).
CREATE OR REPLACE FUNCTION private.marcas_calcular_par(p_alumno uuid, p_ejercicio uuid)
RETURNS private.marcas_alumno_ejercicio
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  m private.marcas_alumno_ejercicio;
  r record;
  st record;
BEGIN
  m.alumno_id := p_alumno;
  m.ejercicio_id := p_ejercicio;
  m.pesos := '{}';
  m.reps := '{}';
  m.max_peso := 0;
  m.prs_futuros_at := '{}';
  m.actualizado_at := now();

  FOR r IN
    SELECT s.id, s.numero_serie, s.peso_kg, s.reps_hechas, se.fecha
    FROM public.registro_series s
    JOIN public.registro_sesiones se ON se.id = s.sesion_id
    WHERE s.alumno_id = p_alumno
      AND s.ejercicio_id = p_ejercicio
      AND s.completada
      AND s.reps_hechas >= 1
      AND upper(btrim(coalesce(s.set_type, ''))) NOT IN ('W', 'WARMUP')
    ORDER BY se.fecha, s.numero_serie, s.id
  LOOP
    SELECT * INTO st FROM private.marcas_paso(m.pesos, m.reps, m.max_peso, r.peso_kg, r.reps_hechas);
    IF st.es_pr THEN
      m := private.marcas_anotar_pr(m, r.fecha);
    END IF;
    m.pesos := st.pesos;
    m.reps := st.reps;
    m.max_peso := st.max_peso;
    m.primera_fecha := least(m.primera_fecha, r.fecha);
    m.ultima_fecha := r.fecha;
    m.ultima_numero_serie := r.numero_serie;
    m.ultima_serie_id := r.id;
  END LOOP;

  SELECT b.peso_kg, b.reps, b.fecha, b.serie_id
  INTO m.mejor_peso, m.mejor_reps, m.mejor_fecha, m.mejor_serie_id
  FROM private.marcas_mejor(p_alumno, p_ejercicio) b;

  RETURN m;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_calcular_par(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Escribe un resumen calculado (o borra la fila si el par ya no tiene series que cuenten).
CREATE OR REPLACE FUNCTION private.marcas_guardar(m private.marcas_alumno_ejercicio)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF m.ultima_serie_id IS NULL AND m.mejor_serie_id IS NULL THEN
    DELETE FROM private.marcas_alumno_ejercicio
    WHERE alumno_id = m.alumno_id AND ejercicio_id = m.ejercicio_id;
    RETURN;
  END IF;

  m.actualizado_at := now();
  INSERT INTO private.marcas_alumno_ejercicio VALUES (m.*)
  ON CONFLICT (alumno_id, ejercicio_id) DO UPDATE SET
    pesos = EXCLUDED.pesos,
    reps = EXCLUDED.reps,
    max_peso = EXCLUDED.max_peso,
    primera_fecha = EXCLUDED.primera_fecha,
    ultimo_pr_at = EXCLUDED.ultimo_pr_at,
    ultimo_pr_pasado_at = EXCLUDED.ultimo_pr_pasado_at,
    prs_futuros_at = EXCLUDED.prs_futuros_at,
    ultima_fecha = EXCLUDED.ultima_fecha,
    ultima_numero_serie = EXCLUDED.ultima_numero_serie,
    ultima_serie_id = EXCLUDED.ultima_serie_id,
    mejor_peso = EXCLUDED.mejor_peso,
    mejor_reps = EXCLUDED.mejor_reps,
    mejor_fecha = EXCLUDED.mejor_fecha,
    mejor_serie_id = EXCLUDED.mejor_serie_id,
    actualizado_at = EXCLUDED.actualizado_at;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_guardar(private.marcas_alumno_ejercicio) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.marcas_recalcular_par(p_alumno uuid, p_ejercicio uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.marcas_guardar(private.marcas_calcular_par(p_alumno, p_ejercicio));
$$;

REVOKE ALL ON FUNCTION private.marcas_recalcular_par(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Serializa el mantenimiento por alumno: dos transacciones que escriben series del mismo alumno no
-- calculan el resumen sobre la misma foto. Por alumno y no por par, para no llenar la tabla de locks
-- en lotes grandes.
CREATE OR REPLACE FUNCTION private.marcas_bloquear_alumno(p_alumno uuid)
RETURNS void
LANGUAGE sql
SET search_path = ''
AS $$
  SELECT pg_advisory_xact_lock(1452, hashtext(p_alumno::text));
$$;

REVOKE ALL ON FUNCTION private.marcas_bloquear_alumno(uuid) FROM PUBLIC, anon, authenticated;

-- Alta incremental: aplica el paso a las series nuevas si van después de la última procesada.
CREATE OR REPLACE FUNCTION private.marcas_agregar_series(p_alumno uuid, p_ejercicio uuid, p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  m private.marcas_alumno_ejercicio;
  r record;
  st record;
  v_primera boolean := true;
BEGIN
  SELECT * INTO m FROM private.marcas_alumno_ejercicio
  WHERE alumno_id = p_alumno AND ejercicio_id = p_ejercicio;

  IF NOT FOUND OR m.ultima_serie_id IS NULL THEN
    PERFORM private.marcas_recalcular_par(p_alumno, p_ejercicio);
    RETURN;
  END IF;

  FOR r IN
    SELECT s.id, s.numero_serie, s.peso_kg, s.reps_hechas, se.fecha
    FROM public.registro_series s
    JOIN public.registro_sesiones se ON se.id = s.sesion_id
    WHERE s.id = ANY (p_ids)
      AND s.alumno_id = p_alumno
      AND s.ejercicio_id = p_ejercicio
      AND s.completada
      AND s.reps_hechas >= 1
      AND upper(btrim(coalesce(s.set_type, ''))) NOT IN ('W', 'WARMUP')
    ORDER BY se.fecha, s.numero_serie, s.id
  LOOP
    IF v_primera THEN
      IF (r.fecha, r.numero_serie, r.id) < (m.ultima_fecha, m.ultima_numero_serie, m.ultima_serie_id) THEN
        -- Llega antes que historial ya procesado: cambia qué series posteriores son marca.
        PERFORM private.marcas_recalcular_par(p_alumno, p_ejercicio);
        RETURN;
      END IF;
      v_primera := false;
    END IF;

    SELECT * INTO st FROM private.marcas_paso(m.pesos, m.reps, m.max_peso, r.peso_kg, r.reps_hechas);
    IF st.es_pr THEN
      m := private.marcas_anotar_pr(m, r.fecha);
    END IF;
    m.pesos := st.pesos;
    m.reps := st.reps;
    m.max_peso := st.max_peso;
    m.primera_fecha := least(m.primera_fecha, r.fecha);
    m.ultima_fecha := r.fecha;
    m.ultima_numero_serie := r.numero_serie;
    m.ultima_serie_id := r.id;
  END LOOP;

  -- Mejor serie: compara la mejor de las nuevas con la guardada (mismo orden que v_prs).
  SELECT s.peso_kg, s.reps_hechas, se.fecha, s.id INTO r
  FROM public.registro_series s
  JOIN public.registro_sesiones se ON se.id = s.sesion_id
  WHERE s.id = ANY (p_ids)
    AND s.alumno_id = p_alumno
    AND s.ejercicio_id = p_ejercicio
    AND s.completada
    AND se.estado = 'COMPLETADA'
    AND s.peso_kg > 0
    AND s.reps_hechas > 0
    AND s.set_type NOT IN ('WARMUP', 'W')
  ORDER BY s.peso_kg DESC, s.reps_hechas DESC, se.fecha ASC, s.id
  LIMIT 1;

  IF FOUND AND (
    m.mejor_serie_id IS NULL
    OR (r.peso_kg, r.reps_hechas) > (m.mejor_peso, m.mejor_reps)
    OR ((r.peso_kg, r.reps_hechas) = (m.mejor_peso, m.mejor_reps) AND (r.fecha, r.id) < (m.mejor_fecha, m.mejor_serie_id))
  ) THEN
    m.mejor_peso := r.peso_kg;
    m.mejor_reps := r.reps_hechas;
    m.mejor_fecha := r.fecha;
    m.mejor_serie_id := r.id;
  END IF;

  PERFORM private.marcas_guardar(m);
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_agregar_series(uuid, uuid, uuid[]) FROM PUBLIC, anon, authenticated;

-- 3. Triggers ------------------------------------------------------------------------------------
-- Por sentencia y con tablas de transición: un lote de la cola offline procesa cada par una vez.
CREATE OR REPLACE FUNCTION private.marcas_tg_series()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  p record;
  v_alumno uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    FOR p IN
      SELECT n.alumno_id, n.ejercicio_id, array_agg(n.id) AS ids
      FROM nuevas n
      GROUP BY n.alumno_id, n.ejercicio_id
      ORDER BY n.alumno_id, n.ejercicio_id
    LOOP
      IF v_alumno IS DISTINCT FROM p.alumno_id THEN
        PERFORM private.marcas_bloquear_alumno(p.alumno_id);
        v_alumno := p.alumno_id;
      END IF;
      PERFORM private.marcas_agregar_series(p.alumno_id, p.ejercicio_id, p.ids);
    END LOOP;

  ELSIF TG_OP = 'UPDATE' THEN
    FOR p IN
      SELECT DISTINCT x.alumno_id, x.ejercicio_id
      FROM viejas o
      JOIN nuevas n ON n.id = o.id
      CROSS JOIN LATERAL (VALUES (o.alumno_id, o.ejercicio_id), (n.alumno_id, n.ejercicio_id)) AS x(alumno_id, ejercicio_id)
      WHERE (o.alumno_id, o.ejercicio_id, o.sesion_id, o.numero_serie, o.peso_kg, o.reps_hechas, o.completada, o.set_type)
            IS DISTINCT FROM
            (n.alumno_id, n.ejercicio_id, n.sesion_id, n.numero_serie, n.peso_kg, n.reps_hechas, n.completada, n.set_type)
      ORDER BY x.alumno_id, x.ejercicio_id
    LOOP
      IF v_alumno IS DISTINCT FROM p.alumno_id THEN
        PERFORM private.marcas_bloquear_alumno(p.alumno_id);
        v_alumno := p.alumno_id;
      END IF;
      PERFORM private.marcas_recalcular_par(p.alumno_id, p.ejercicio_id);
    END LOOP;

  ELSE  -- DELETE
    FOR p IN
      SELECT DISTINCT o.alumno_id, o.ejercicio_id
      FROM viejas o
      ORDER BY o.alumno_id, o.ejercicio_id
    LOOP
      IF v_alumno IS DISTINCT FROM p.alumno_id THEN
        PERFORM private.marcas_bloquear_alumno(p.alumno_id);
        v_alumno := p.alumno_id;
      END IF;
      PERFORM private.marcas_recalcular_par(p.alumno_id, p.ejercicio_id);
    END LOOP;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_tg_series() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_registro_series_marcas_ins ON public.registro_series;
CREATE TRIGGER trg_registro_series_marcas_ins
  AFTER INSERT ON public.registro_series
  REFERENCING NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.marcas_tg_series();

DROP TRIGGER IF EXISTS trg_registro_series_marcas_upd ON public.registro_series;
CREATE TRIGGER trg_registro_series_marcas_upd
  AFTER UPDATE ON public.registro_series
  REFERENCING OLD TABLE AS viejas NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.marcas_tg_series();

DROP TRIGGER IF EXISTS trg_registro_series_marcas_del ON public.registro_series;
CREATE TRIGGER trg_registro_series_marcas_del
  AFTER DELETE ON public.registro_series
  REFERENCING OLD TABLE AS viejas
  FOR EACH STATEMENT EXECUTE FUNCTION private.marcas_tg_series();

-- Sesión: la fecha cambia el orden (recálculo del par); el estado solo la mejor serie de v_prs.
CREATE OR REPLACE FUNCTION private.marcas_tg_sesion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  p record;
  m private.marcas_alumno_ejercicio;
BEGIN
  PERFORM private.marcas_bloquear_alumno(NEW.alumno_id);
  FOR p IN
    SELECT DISTINCT s.alumno_id, s.ejercicio_id
    FROM public.registro_series s
    WHERE s.sesion_id = NEW.id
    ORDER BY s.alumno_id, s.ejercicio_id
  LOOP
    IF OLD.fecha IS DISTINCT FROM NEW.fecha THEN
      PERFORM private.marcas_recalcular_par(p.alumno_id, p.ejercicio_id);
      CONTINUE;
    END IF;

    SELECT * INTO m FROM private.marcas_alumno_ejercicio
    WHERE alumno_id = p.alumno_id AND ejercicio_id = p.ejercicio_id;
    IF NOT FOUND THEN
      PERFORM private.marcas_recalcular_par(p.alumno_id, p.ejercicio_id);
      CONTINUE;
    END IF;
    SELECT b.peso_kg, b.reps, b.fecha, b.serie_id
    INTO m.mejor_peso, m.mejor_reps, m.mejor_fecha, m.mejor_serie_id
    FROM private.marcas_mejor(p.alumno_id, p.ejercicio_id) b;  -- sin fila: quedan en NULL
    PERFORM private.marcas_guardar(m);
  END LOOP;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_tg_sesion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_registro_sesiones_marcas ON public.registro_sesiones;
CREATE TRIGGER trg_registro_sesiones_marcas
  AFTER UPDATE OF estado, fecha ON public.registro_sesiones
  FOR EACH ROW
  WHEN (OLD.estado IS DISTINCT FROM NEW.estado OR OLD.fecha IS DISTINCT FROM NEW.fecha)
  EXECUTE FUNCTION private.marcas_tg_sesion();

-- 4. Lecturas ------------------------------------------------------------------------------------
-- Estancado: entrenó en los últimos 30 días, su primera serie válida tiene >= 30 días y no hubo
-- marca en la ventana. dias_sin_pr = días desde la última marca (o la primera serie). Lee el resumen
-- (una fila por ejercicio) y, para "entrenó en la ventana", solo las sesiones de los últimos 30 días.
-- SECURITY INVOKER: la RLS del resumen y de registro_series limita a los alumnos visibles.
CREATE OR REPLACE FUNCTION public.obtener_alumnos_estancados()
RETURNS TABLE (alumno_id uuid, dias_sin_pr integer)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH ventana AS (
    SELECT now() AS ahora, now() - interval '30 days' AS desde
  ),
  por_alumno AS (
    SELECT m.alumno_id,
           min(m.primera_fecha) AS min_fecha,
           max(m.ultimo_pr_at) AS ultimo_pr,
           bool_or(
             coalesce(m.ultimo_pr_pasado_at BETWEEN v.desde AND v.ahora, false)
             OR EXISTS (SELECT 1 FROM unnest(m.prs_futuros_at) f WHERE f BETWEEN v.desde AND v.ahora)
           ) AS pr_ventana
    FROM private.marcas_alumno_ejercicio m
    CROSS JOIN ventana v
    WHERE m.ultima_serie_id IS NOT NULL
    GROUP BY m.alumno_id
  )
  SELECT a.alumno_id,
         floor(extract(epoch FROM v.ahora - greatest(a.ultimo_pr, a.min_fecha)) / 86400)::integer AS dias_sin_pr
  FROM por_alumno a
  CROSS JOIN ventana v
  WHERE a.min_fecha <= v.desde
    AND NOT a.pr_ventana
    -- Subconsulta con LIMIT (no un EXISTS): el planner no la convierte en semi-join sobre todas las
    -- sesiones y la resuelve por alumno con idx_registro_sesiones_alumno_fecha.
    AND coalesce((
      SELECT true
      FROM public.registro_sesiones se
      JOIN public.registro_series s ON s.sesion_id = se.id
      WHERE se.alumno_id = a.alumno_id
        AND se.fecha >= v.desde
        AND se.fecha <= v.ahora
        AND s.completada
        AND s.reps_hechas >= 1
        AND upper(btrim(coalesce(s.set_type, ''))) NOT IN ('W', 'WARMUP')
      LIMIT 1
    ), false)
  ORDER BY dias_sin_pr DESC, a.alumno_id;
$$;

COMMENT ON FUNCTION public.obtener_alumnos_estancados() IS
  'GOZS-226/1256: alumnos con 30+ días sin PR habiendo entrenado. GOZS-1452: lee private.marcas_alumno_ejercicio. SECURITY INVOKER: respeta RLS.';

REVOKE ALL ON FUNCTION public.obtener_alumnos_estancados() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_alumnos_estancados() TO authenticated, service_role;

CREATE OR REPLACE VIEW public.v_prs
WITH (security_invoker = true)
AS
SELECT m.alumno_id,
       m.ejercicio_id,
       m.mejor_peso AS peso_kg,
       m.mejor_reps AS reps,
       m.mejor_fecha::date AS fecha,
       m.mejor_serie_id AS serie_id
FROM private.marcas_alumno_ejercicio m
WHERE m.mejor_serie_id IS NOT NULL
ORDER BY m.alumno_id, m.ejercicio_id;

REVOKE ALL ON public.v_prs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_prs TO authenticated, service_role;

-- 5. Backfill por alumno -------------------------------------------------------------------------
DELETE FROM private.marcas_alumno_ejercicio m
WHERE NOT EXISTS (
  SELECT 1 FROM public.registro_series s
  WHERE s.alumno_id = m.alumno_id AND s.ejercicio_id = m.ejercicio_id
);

DO $$
DECLARE
  v_alumno uuid;
  v_ejercicio uuid;
BEGIN
  FOR v_alumno IN
    SELECT p.id FROM public.perfiles p
    WHERE EXISTS (SELECT 1 FROM public.registro_series s WHERE s.alumno_id = p.id)
    ORDER BY p.id
  LOOP
    FOR v_ejercicio IN
      SELECT DISTINCT s.ejercicio_id FROM public.registro_series s WHERE s.alumno_id = v_alumno
    LOOP
      PERFORM private.marcas_recalcular_par(v_alumno, v_ejercicio);
    END LOOP;
  END LOOP;
END;
$$;

-- 6. Reconciliación (R-05) -----------------------------------------------------------------------
-- Forma comparable de un resumen: la frontera como conjunto y las marcas futuras que ya pasaron
-- movidas a ultimo_pr_pasado_at (un resumen viejo y uno recién calculado dicen lo mismo).
CREATE OR REPLACE FUNCTION private.marcas_comparable(m private.marcas_alumno_ejercicio)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT to_jsonb(m) - 'actualizado_at' - 'pesos' - 'reps' - 'ultimo_pr_pasado_at' - 'prs_futuros_at'
    || jsonb_build_object(
      'frontera', (SELECT coalesce(jsonb_agg(jsonb_build_array(t.p, t.r) ORDER BY t.p, t.r), '[]'::jsonb)
                   FROM unnest(m.pesos, m.reps) AS t(p, r)),
      'ultimo_pr_pasado_at', (SELECT max(f) FROM unnest(m.prs_futuros_at || m.ultimo_pr_pasado_at) AS f WHERE f <= now()),
      'prs_futuros_at', (SELECT coalesce(jsonb_agg(f ORDER BY f), '[]'::jsonb) FROM unnest(m.prs_futuros_at) AS f WHERE f > now())
    );
$$;

REVOKE ALL ON FUNCTION private.marcas_comparable(private.marcas_alumno_ejercicio) FROM PUBLIC, anon, authenticated;

-- Recalcula todos los pares y devuelve las diferencias con la tabla. Con p_corregir (por defecto)
-- corrige cada diferencia, bajo el lock del alumno y volviendo a comparar, y la registra en
-- private.marcas_reconciliacion. Una tabla sana no devuelve filas.
CREATE OR REPLACE FUNCTION private.marcas_reconciliar(p_corregir boolean DEFAULT true)
RETURNS TABLE (alumno_id uuid, ejercicio_id uuid, tipo text, guardada jsonb, calculada jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  p record;
  c private.marcas_alumno_ejercicio;
  g private.marcas_alumno_ejercicio;
  v_hay boolean;
  v_tipo text;
  v_intento integer;
BEGIN
  FOR p IN
    SELECT x.a, x.e FROM (
      SELECT s.alumno_id AS a, s.ejercicio_id AS e FROM public.registro_series s
      UNION
      SELECT m.alumno_id, m.ejercicio_id FROM private.marcas_alumno_ejercicio m
    ) x
    ORDER BY x.a, x.e
  LOOP
    -- Primera pasada sin lock; si difiere y hay que corregir, se repite bajo el lock del alumno.
    FOR v_intento IN 1 .. CASE WHEN p_corregir THEN 2 ELSE 1 END LOOP
      IF v_intento = 2 THEN
        PERFORM private.marcas_bloquear_alumno(p.a);
      END IF;
      c := private.marcas_calcular_par(p.a, p.e);
      SELECT * INTO g FROM private.marcas_alumno_ejercicio m WHERE m.alumno_id = p.a AND m.ejercicio_id = p.e;
      v_hay := FOUND;
      v_tipo := CASE
        WHEN c.ultima_serie_id IS NULL AND c.mejor_serie_id IS NULL THEN CASE WHEN v_hay THEN 'sobrante' END
        WHEN NOT v_hay THEN 'faltante'
        WHEN private.marcas_comparable(g) IS DISTINCT FROM private.marcas_comparable(c) THEN 'distinta'
      END;
      EXIT WHEN v_tipo IS NULL;
    END LOOP;
    CONTINUE WHEN v_tipo IS NULL;

    alumno_id := p.a;
    ejercicio_id := p.e;
    tipo := v_tipo;
    guardada := CASE WHEN v_hay THEN private.marcas_comparable(g) END;
    calculada := CASE WHEN v_tipo <> 'sobrante' THEN private.marcas_comparable(c) END;
    RETURN NEXT;

    IF p_corregir THEN
      INSERT INTO private.marcas_reconciliacion (alumno_id, ejercicio_id, tipo, guardada, calculada)
      VALUES (p.a, p.e, v_tipo, guardada, calculada);
      PERFORM private.marcas_guardar(c);
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_reconciliar(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.marcas_reconciliar(boolean) TO service_role;

-- Todas las noches (03:40 de Buenos Aires). Se omite con NOTICE si pg_cron no existe (PGlite).
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;

  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname = 'gozster_reconciliar_marcas';

  PERFORM cron.schedule(
    'gozster_reconciliar_marcas',
    '40 6 * * *',
    'SELECT count(*) FROM private.marcas_reconciliar()'
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): agendar private.marcas_reconciliar() a mano', SQLERRM;
END;
$$;

-- 7. Respaldo: la tabla es derivada y no se guarda. Al restaurar registro_series (con los triggers
-- de usuario apagados) se reconstruyen los pares de las filas restauradas.
CREATE OR REPLACE FUNCTION public.restaurar_filas_respaldo(p_tabla TEXT, p_filas JSONB)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_insertadas INT;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Solo service_role puede restaurar respaldos'
      USING ERRCODE = '42501';
  END IF;

  IF p_tabla NOT IN (
    'perfiles', 'ejercicios', 'ejercicios_relaciones', 'ejercicios_escaleras_progresion',
    'ejercicios_sustitutos_molestia', 'ejercicios_avisos_bloque',
    'planes_entrenamiento', 'dias_rutina',
    'ejercicios_en_rutina', 'registro_sesiones', 'registro_series', 'conversaciones',
    'mensajes', 'push_suscripciones', 'push_cola', 'alertas_entrenador',
    'alumno_historial_dolor', 'alumno_cuestionario_inicial', 'feriados', 'errores_app',
    'planes_membresia', 'planes_membresia_precios',
    'contrataciones', 'alumno_actividades', 'cobros', 'pagos',
    'auditoria_cambios', 'sustituciones_ejercicios', 'clases_horario', 'clases_fijas',
    'clases', 'clases_profesores', 'reservas', 'feedback_clase', 'logros_racha',
    'planes_compartidos', 'consentimientos_datos', 'web_vitals'
  ) THEN
    RAISE EXCEPTION 'Tabla no restaurable: %', p_tabla
      USING ERRCODE = '22023';
  END IF;

  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' THEN
    RAISE EXCEPTION 'p_filas debe ser un array JSON'
      USING ERRCODE = '22023';
  END IF;

  EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', p_tabla);
  IF p_tabla = 'registro_series' THEN
    ALTER TABLE public.registro_series ENABLE TRIGGER trg_registro_series_00_fijar_alumno;
  END IF;
  EXECUTE format(
    'INSERT INTO public.%1$I SELECT * FROM jsonb_populate_recordset(NULL::public.%1$I, $1) ON CONFLICT (id) DO NOTHING',
    p_tabla
  ) USING p_filas;
  GET DIAGNOSTICS v_insertadas = ROW_COUNT;
  EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', p_tabla);

  IF p_tabla = 'registro_series' THEN
    PERFORM private.marcas_recalcular_par(x.alumno_id, x.ejercicio_id)
    FROM (
      SELECT DISTINCT s.alumno_id, s.ejercicio_id
      FROM public.registro_series s
      WHERE s.id IN (SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(p_filas) AS e)
    ) x;
  END IF;

  RETURN v_insertadas;
END;
$$;

REVOKE ALL ON FUNCTION public.restaurar_filas_respaldo(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restaurar_filas_respaldo(TEXT, JSONB) TO service_role;

COMMIT;
