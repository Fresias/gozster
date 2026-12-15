-- T-30a (roadmap de rendimiento, ADR-006, patrones P-22 y P-23): RLS orientada a conjuntos en las
-- 3 tablas calientes (GOZS-1450).
--
-- Antes, `private.es_entrenador_de(alumno_id)` hacía un EXISTS sobre `perfiles` por cada fila, y la
-- policy de `registro_series` además hacía un EXISTS a `registro_sesiones` que volvía a pasar por la
-- RLS de esa tabla: el helper corría dos veces por serie. Ahora:
--   1. `private.mis_alumnos()` da el conjunto de alumnos del entrenador (titular o de apoyo): es la
--      misma condición que `es_entrenador_de`, calculada una vez por consulta (hashed SubPlan).
--   2. `registro_series.alumno_id` desnormalizado. Lo fija SIEMPRE un trigger desde la sesión, antes
--      del WITH CHECK: el cliente no puede declarar otro dueño. La cola offline sigue sin mandarlo.
--   3. Las policies de `registro_sesiones` (SELECT), `registro_series` (las 4) y `perfiles` (SELECT)
--      comparan contra el conjunto, sin EXISTS por fila.
-- No cambia qué ve cada rol, solo cómo se calcula (lo comprueba
-- `src/__tests__/rls-conjuntos-registro-series.spec.ts`). `es_entrenador_de` no se borra: lo usan
-- las demás policies (T-30b) y RPC con un alumno puntual.
-- Idempotente: IF NOT EXISTS, CREATE OR REPLACE, DROP ... IF EXISTS y ALTER POLICY.

BEGIN;

-- 1. Conjunto de alumnos del entrenador -----------------------------------------------------------
CREATE OR REPLACE FUNCTION private.mis_alumnos()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id
  FROM public.perfiles p
  WHERE p.profesor_asignado_id = (SELECT auth.uid())
     OR p.profesor_apoyo_id = (SELECT auth.uid());
$$;

REVOKE ALL ON FUNCTION private.mis_alumnos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.mis_alumnos() TO authenticated, service_role;

-- 2. Dueño desnormalizado en registro_series ------------------------------------------------------
ALTER TABLE public.registro_series ADD COLUMN IF NOT EXISTS alumno_id uuid;

-- El dueño sale de la sesión, pise lo que pise el cliente. Si la sesión no existe responde como la FK
-- de sesion_id (23503): la cola offline lo trata como rechazo permanente y no reintenta en bucle.
CREATE OR REPLACE FUNCTION private.registro_series_fijar_alumno()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alumno_id uuid;
BEGIN
  SELECT s.alumno_id INTO v_alumno_id
  FROM public.registro_sesiones s
  WHERE s.id = NEW.sesion_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La sesión % de la serie no existe', NEW.sesion_id
      USING ERRCODE = '23503';
  END IF;

  NEW.alumno_id := v_alumno_id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.registro_series_fijar_alumno() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.registro_sesiones_propagar_alumno()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.registro_series SET alumno_id = NEW.alumno_id WHERE sesion_id = NEW.id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.registro_sesiones_propagar_alumno() FROM PUBLIC, anon, authenticated;

-- 3. Backfill por lotes de sesiones (usa el índice único que empieza por sesion_id). Los triggers de
-- usuario se apagan para no tocar updated_at (la sincronización delta re-bajaría todo el historial),
-- no recalcular volúmenes ni duplicar alertas de dolor.
ALTER TABLE public.registro_series DISABLE TRIGGER USER;

DO $$
DECLARE
  v_ultimo uuid := '00000000-0000-0000-0000-000000000000';
  v_lote uuid[];
BEGIN
  LOOP
    SELECT array_agg(t.id ORDER BY t.id) INTO v_lote
    FROM (
      SELECT s.id FROM public.registro_sesiones s
      WHERE s.id > v_ultimo
      ORDER BY s.id
      LIMIT 2000
    ) t;
    EXIT WHEN v_lote IS NULL;

    UPDATE public.registro_series rs
    SET alumno_id = s.alumno_id
    FROM public.registro_sesiones s
    WHERE s.id = ANY (v_lote)
      AND rs.sesion_id = s.id
      AND rs.alumno_id IS DISTINCT FROM s.alumno_id;

    v_ultimo := v_lote[array_length(v_lote, 1)];
  END LOOP;
END;
$$;

ALTER TABLE public.registro_series ENABLE TRIGGER USER;

ALTER TABLE public.registro_series ALTER COLUMN alumno_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.registro_series'::regclass AND conname = 'registro_series_alumno_id_fkey'
  ) THEN
    ALTER TABLE public.registro_series
      ADD CONSTRAINT registro_series_alumno_id_fkey
      FOREIGN KEY (alumno_id) REFERENCES public.perfiles(id) ON DELETE CASCADE;
  END IF;
END;
$$;

-- Sirve al filtro por dueño de la RLS y a las lecturas de progreso y récords por alumno y ejercicio.
CREATE INDEX IF NOT EXISTS idx_registro_series_alumno_ejercicio
  ON public.registro_series (alumno_id, ejercicio_id, peso_kg DESC, reps_hechas DESC);

-- "00" para que corra antes que los demás BEFORE (se disparan en orden alfabético).
DROP TRIGGER IF EXISTS trg_registro_series_00_fijar_alumno ON public.registro_series;
CREATE TRIGGER trg_registro_series_00_fijar_alumno
  BEFORE INSERT OR UPDATE OF sesion_id, alumno_id ON public.registro_series
  FOR EACH ROW EXECUTE FUNCTION private.registro_series_fijar_alumno();

DROP TRIGGER IF EXISTS trg_registro_sesiones_propagar_alumno ON public.registro_sesiones;
CREATE TRIGGER trg_registro_sesiones_propagar_alumno
  AFTER UPDATE OF alumno_id ON public.registro_sesiones
  FOR EACH ROW WHEN (OLD.alumno_id IS DISTINCT FROM NEW.alumno_id)
  EXECUTE FUNCTION private.registro_sesiones_propagar_alumno();

-- 4. Policies: mismo predicado lógico, calculado como conjunto -----------------------------------
ALTER POLICY "registro_sesiones_select_alumno_o_entrenador" ON public.registro_sesiones
  USING ((alumno_id = (SELECT auth.uid())) OR (alumno_id IN (SELECT private.mis_alumnos())) OR (SELECT private.es_admin()));

ALTER POLICY "registro_series_select_alumno_o_entrenador" ON public.registro_series
  USING ((alumno_id = (SELECT auth.uid())) OR (alumno_id IN (SELECT private.mis_alumnos())) OR (SELECT private.es_admin()));

ALTER POLICY "registro_series_insert_propio_alumno" ON public.registro_series
  WITH CHECK ((alumno_id = (SELECT auth.uid())) OR (SELECT private.es_admin()));

ALTER POLICY "registro_series_update_propio_alumno" ON public.registro_series
  USING ((alumno_id = (SELECT auth.uid())) OR (SELECT private.es_admin()))
  WITH CHECK ((alumno_id = (SELECT auth.uid())) OR (SELECT private.es_admin()));

ALTER POLICY "registro_series_delete_propio_alumno" ON public.registro_series
  USING ((alumno_id = (SELECT auth.uid())) OR (SELECT private.es_admin()));

-- En perfiles la fila ES el alumno: `es_entrenador_de(id)` equivale a comparar sus dos columnas de
-- entrenador, sin función ni subconsulta.
ALTER POLICY "perfiles_select_propio_o_entrenador" ON public.perfiles
  USING (((SELECT auth.uid()) = id) OR (profesor_asignado_id = (SELECT auth.uid())) OR (profesor_apoyo_id = (SELECT auth.uid())) OR (SELECT private.es_admin()));

-- 5. Respaldo: un respaldo previo no trae alumno_id. Al restaurar registro_series se deja prendido
-- solo el trigger que fija el dueño desde la sesión (las sesiones se restauran antes).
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

  RETURN v_insertadas;
END;
$$;

REVOKE ALL ON FUNCTION public.restaurar_filas_respaldo(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restaurar_filas_respaldo(TEXT, JSONB) TO service_role;

COMMIT;
