-- ============================================================================
-- GOZS-1494: Funcional/boxeo sin días fijos con cupo mensual por asistencias;
-- rutinas online sin cantidad de días.
--
-- 1. alumno_actividades.sin_dias_fijos: el alumno de Funcional/Boxeo no tiene
--    clases fijas; su frecuencia (Nx semanal) se vuelve un cupo mensual fijo de
--    N × 4 clases (2x = 8, 4x = 16) por ciclo de cobro. Pase libre: sin cupo.
-- 2. Rutinas online: precio fijo mensual, sin cantidad de días. La fila RUTINAS
--    pasa a admitir veces_por_semana NULL sin pase libre (y las existentes se
--    normalizan a ese estado).
-- 3. cupo_clases_alumno(p_alumno_id): cupo, clases usadas y restantes del ciclo
--    vigente por actividad. SECURITY INVOKER: la RLS de alumno_actividades,
--    contrataciones y reservas decide qué ve cada uno (el alumno, lo suyo; el
--    entrenador, lo de sus alumnos).
--
-- Ciclo: ventana mensual anclada a contrataciones.fecha_fin (la fecha que vence
-- la cuota, GOZS-1485): [fin - 1 mes, fin) con fin = primer fecha_fin + k meses
-- posterior a hoy. Al vencer, el ciclo siguiente arranca de cero (las clases no
-- usadas no se acumulan). Sin contratación, el mes calendario.
--
-- Uso = asistencia (mismo criterio que resumen_clases_alumno): reserva ANOTADO
-- en una clase PROGRAMADA de la actividad que ya empezó, dentro del ciclo. Una
-- asistencia anulada (ausente, quitada o clase cancelada) deja de contar y la
-- clase vuelve a estar disponible. Llegar a 0 no bloquea: es un aviso.
-- ============================================================================

BEGIN;

ALTER TABLE public.alumno_actividades
  ADD COLUMN IF NOT EXISTS sin_dias_fijos BOOLEAN NOT NULL DEFAULT false;

-- Rutinas online no lleva frecuencia: quien escriba la fila (alta, edición o
-- asignar_suscripcion_y_cobro, que hoy manda pase libre o veces) queda normalizado.
CREATE OR REPLACE FUNCTION public.fn_alumno_actividades_rutinas_sin_frecuencia()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.actividad = 'RUTINAS' THEN
    NEW.veces_por_semana := NULL;
    NEW.pase_libre := false;
    NEW.sin_dias_fijos := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_alumno_actividades_rutinas_sin_frecuencia ON public.alumno_actividades;
CREATE TRIGGER trg_alumno_actividades_rutinas_sin_frecuencia
  BEFORE INSERT OR UPDATE ON public.alumno_actividades
  FOR EACH ROW EXECUTE FUNCTION public.fn_alumno_actividades_rutinas_sin_frecuencia();

REVOKE ALL ON FUNCTION public.fn_alumno_actividades_rutinas_sin_frecuencia() FROM PUBLIC, anon, authenticated;

ALTER TABLE public.alumno_actividades
  DROP CONSTRAINT IF EXISTS chk_alumno_actividades_frecuencia;

UPDATE public.alumno_actividades
SET veces_por_semana = NULL, pase_libre = false, sin_dias_fijos = false
WHERE actividad = 'RUTINAS'
  AND (veces_por_semana IS NOT NULL OR pase_libre OR sin_dias_fijos);

ALTER TABLE public.alumno_actividades
  ADD CONSTRAINT chk_alumno_actividades_frecuencia CHECK (
    CASE
      WHEN actividad = 'RUTINAS' THEN NOT pase_libre AND veces_por_semana IS NULL
      ELSE (pase_libre AND veces_por_semana IS NULL) OR (NOT pase_libre AND veces_por_semana IS NOT NULL)
    END
  );

ALTER TABLE public.alumno_actividades
  DROP CONSTRAINT IF EXISTS chk_alumno_actividades_sin_dias_fijos;
ALTER TABLE public.alumno_actividades
  ADD CONSTRAINT chk_alumno_actividades_sin_dias_fijos
    CHECK (NOT sin_dias_fijos OR actividad IN ('FUNCIONAL', 'BOXEO'));

CREATE OR REPLACE FUNCTION public.cupo_clases_alumno(p_alumno_id UUID)
RETURNS TABLE (
  actividad TEXT,
  pase_libre BOOLEAN,
  cupo_mensual INT,
  clases_usadas INT,
  clases_restantes INT,
  ciclo_inicio DATE,
  ciclo_fin DATE
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH hoy AS (
    SELECT (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS d
  ),
  acts AS (
    SELECT a.actividad, a.pase_libre, a.veces_por_semana
    FROM public.alumno_actividades a
    WHERE a.alumno_id = p_alumno_id
      AND a.actividad IN ('FUNCIONAL', 'BOXEO')
      AND (a.pase_libre OR a.sin_dias_fijos)
  ),
  ancla AS (
    SELECT
      acts.*,
      (
        SELECT c.fecha_fin
        FROM public.contrataciones c
        WHERE c.alumno_id = p_alumno_id
          AND c.fecha_fin IS NOT NULL
          AND (c.actividad IS NULL OR c.actividad = acts.actividad)
        ORDER BY (c.actividad IS NOT DISTINCT FROM acts.actividad) DESC, c.fecha_fin DESC, c.created_at DESC
        LIMIT 1
      ) AS fecha_fin
    FROM acts
  ),
  ciclo AS (
    SELECT
      ancla.actividad,
      ancla.pase_libre,
      ancla.veces_por_semana,
      CASE
        WHEN ancla.fecha_fin IS NULL THEN date_trunc('month', hoy.d::timestamp)::date
        ELSE (ancla.fecha_fin + make_interval(months => k.meses - 1))::date
      END AS inicio,
      CASE
        WHEN ancla.fecha_fin IS NULL THEN (date_trunc('month', hoy.d::timestamp) + INTERVAL '1 month')::date
        ELSE (ancla.fecha_fin + make_interval(months => k.meses))::date
      END AS fin
    FROM ancla
    CROSS JOIN hoy
    LEFT JOIN LATERAL (
      -- Menor k con fecha_fin + k meses > hoy (siempre es m o m + 1, con m la
      -- diferencia de meses calendario); cada candidato se calcula desde fecha_fin
      -- para no arrastrar el recorte de fin de mes.
      SELECT cand.meses
      FROM (
        SELECT (EXTRACT(YEAR FROM hoy.d)::INT - EXTRACT(YEAR FROM ancla.fecha_fin)::INT) * 12
             + (EXTRACT(MONTH FROM hoy.d)::INT - EXTRACT(MONTH FROM ancla.fecha_fin)::INT) + s.delta AS meses
        FROM (VALUES (0), (1)) AS s(delta)
      ) cand
      WHERE (ancla.fecha_fin + make_interval(months => cand.meses))::date > hoy.d
      ORDER BY cand.meses
      LIMIT 1
    ) k ON ancla.fecha_fin IS NOT NULL
  ),
  uso AS (
    SELECT
      ciclo.actividad,
      (
        SELECT count(*)::INT
        FROM public.reservas r
        JOIN public.clases cl ON cl.id = r.clase_id
        WHERE r.alumno_id = p_alumno_id
          AND r.estado = 'ANOTADO'
          AND cl.estado = 'PROGRAMADA'
          AND cl.actividad = ciclo.actividad
          AND cl.inicio <= now()
          AND (cl.inicio AT TIME ZONE 'America/Argentina/Buenos_Aires')::date >= ciclo.inicio
          AND (cl.inicio AT TIME ZONE 'America/Argentina/Buenos_Aires')::date < ciclo.fin
      ) AS usadas
    FROM ciclo
  )
  SELECT
    ciclo.actividad,
    ciclo.pase_libre,
    CASE WHEN ciclo.pase_libre THEN NULL ELSE ciclo.veces_por_semana * 4 END,
    uso.usadas,
    CASE WHEN ciclo.pase_libre THEN NULL ELSE ciclo.veces_por_semana * 4 - uso.usadas END,
    ciclo.inicio,
    ciclo.fin
  FROM ciclo
  JOIN uso ON uso.actividad = ciclo.actividad
  ORDER BY ciclo.actividad;
$$;

REVOKE ALL ON FUNCTION public.cupo_clases_alumno(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cupo_clases_alumno(UUID) TO authenticated;

COMMIT;
