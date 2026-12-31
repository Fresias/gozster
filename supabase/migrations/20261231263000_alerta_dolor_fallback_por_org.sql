-- GOZS-1777 (auditoría multi-org, hallazgo #13): el último fallback de fn_crear_alerta_dolor()
-- asignaba la alerta al staff más antiguo de toda la plataforma. Un alumno de PIRULO sin coach
-- terminaba con la alerta (y su dato de salud) en manos de un entrenador de GOZS.
-- Se redefine sobre su versión vigente (20261123140000) cambiando solo ese fallback: staff ACTIVO
-- de la org del alumno, primero HEAD_COACH y después COACH, el más antiguo en la org. Si la org no
-- tiene staff, sigue el fallback previo (el propio alumno). Además search_path = '' (todas las
-- referencias ya están calificadas). Sigue siendo función trigger con su dueño actual: queda fuera
-- de la conversión a org_definer (20261231249000) y CREATE OR REPLACE no cambia el dueño.
-- El resto de los puntos del issue ya los cubrió GOZS-1788 (20261231254000).

CREATE OR REPLACE FUNCTION public.fn_crear_alerta_dolor()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alumno_id UUID;
  v_dia_id UUID;
  v_profesor_id UUID;
  v_ejercicio_nombre TEXT;
  v_musculos TEXT[];
  v_zona_articular TEXT := 'OTRO';
  v_notes_upper TEXT;
BEGIN
  IF current_setting('app.skip_serie_pain_alert', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.pain_reported = true AND (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND (OLD.pain_reported IS FALSE OR OLD.pain_reported IS NULL))) THEN
    IF EXISTS (
      SELECT 1
      FROM public.alumno_historial_dolor h
      WHERE h.sesion_id = NEW.sesion_id
        AND h.ejercicio_id = NEW.ejercicio_id
        AND h.numero_serie = NEW.numero_serie
    ) THEN
      RETURN NEW;
    END IF;

    SELECT s.alumno_id, s.dia_id
    INTO v_alumno_id, v_dia_id
    FROM public.registro_sesiones s
    WHERE s.id = NEW.sesion_id;

    IF v_alumno_id IS NULL THEN
      RETURN NEW;
    END IF;

    IF v_dia_id IS NOT NULL THEN
      SELECT pe.profesor_id
      INTO v_profesor_id
      FROM public.dias_rutina dr
      JOIN public.planes_entrenamiento pe ON pe.id = dr.plan_id
      WHERE dr.id = v_dia_id;
    END IF;

    IF v_profesor_id IS NULL THEN
      SELECT p.profesor_asignado_id
      INTO v_profesor_id
      FROM public.perfiles p
      WHERE p.id = v_alumno_id;
    END IF;

    -- Sin coach del plan ni asignado: staff activo de la org del alumno, nunca de otra org.
    IF v_profesor_id IS NULL THEN
      SELECT m.perfil_id
      INTO v_profesor_id
      FROM public.organizacion_miembros a
      JOIN public.organizacion_miembros m
        ON m.organizacion_id = a.organizacion_id
      WHERE a.perfil_id = v_alumno_id
        AND m.rol IN ('HEAD_COACH', 'COACH')
        AND m.estado = 'ACTIVO'
      ORDER BY (m.rol = 'HEAD_COACH') DESC, m.created_at ASC, m.perfil_id ASC
      LIMIT 1;
    END IF;

    IF v_profesor_id IS NULL THEN
      v_profesor_id := v_alumno_id;
    END IF;

    SELECT e.nombre, e.musculos_principales
    INTO v_ejercicio_nombre, v_musculos
    FROM public.ejercicios e
    WHERE e.id = NEW.ejercicio_id;

    v_notes_upper := UPPER(COALESCE(NEW.pain_notes, ''));
    IF v_notes_upper LIKE '%HOMBRO%' THEN
      v_zona_articular := 'HOMBRO';
    ELSIF v_notes_upper LIKE '%RODILLA%' THEN
      v_zona_articular := 'RODILLA';
    ELSIF v_notes_upper LIKE '%LUMBAR%' OR v_notes_upper LIKE '%ESPALDA BAJA%' THEN
      v_zona_articular := 'LUMBAR';
    ELSIF v_notes_upper LIKE '%CODO%' THEN
      v_zona_articular := 'CODO';
    ELSIF v_notes_upper LIKE '%CUELLO%' OR v_notes_upper LIKE '%CERVICAL%' THEN
      v_zona_articular := 'CUELLO';
    ELSIF v_notes_upper LIKE '%CADERA%' THEN
      v_zona_articular := 'CADERA';
    ELSIF v_notes_upper LIKE '%TOBILLO%' THEN
      v_zona_articular := 'TOBILLO';
    ELSIF v_musculos IS NOT NULL THEN
      IF EXISTS (SELECT 1 FROM unnest(v_musculos) m WHERE upper(m) IN ('HOMBRO', 'HOMBROS', 'DELTOIDES')) THEN
        v_zona_articular := 'HOMBRO';
      ELSIF EXISTS (SELECT 1 FROM unnest(v_musculos) m WHERE upper(m) IN ('CUADRICEPS', 'ISQUIOS', 'ISQUIOTIBIALES', 'RODILLA', 'PIERNAS')) THEN
        v_zona_articular := 'RODILLA';
      ELSIF EXISTS (SELECT 1 FROM unnest(v_musculos) m WHERE upper(m) IN ('LUMBARES', 'LUMBAR', 'ESPALDA BAJA', 'ESPALDA')) THEN
        v_zona_articular := 'LUMBAR';
      ELSIF EXISTS (SELECT 1 FROM unnest(v_musculos) m WHERE upper(m) IN ('BICEPS', 'TRICEPS', 'CODO', 'BRAZOS', 'ANTEBRAZO')) THEN
        v_zona_articular := 'CODO';
      ELSIF EXISTS (SELECT 1 FROM unnest(v_musculos) m WHERE upper(m) IN ('GLUTEOS', 'CADERA')) THEN
        v_zona_articular := 'CADERA';
      ELSIF EXISTS (SELECT 1 FROM unnest(v_musculos) m WHERE upper(m) IN ('GEMELOS', 'PANTORRILLAS', 'TOBILLO')) THEN
        v_zona_articular := 'TOBILLO';
      ELSE
        v_zona_articular := 'OTRO';
      END IF;
    ELSE
      v_zona_articular := 'OTRO';
    END IF;

    INSERT INTO public.alertas_entrenador (
      alumno_id, profesor_id, ejercicio_id, serie_id,
      tipo_alerta, severidad, titulo, detalle, estado
    ) VALUES (
      v_alumno_id, v_profesor_id, NEW.ejercicio_id, NEW.id,
      'DOLOR_ARTICULAR', 'ALTA',
      'Alerta de Dolor: ' || COALESCE(v_ejercicio_nombre, 'Ejercicio'),
      COALESCE(NEW.pain_notes, 'El alumno reportó molestia o dolor en serie ' || NEW.numero_serie),
      'PENDIENTE'
    );

    INSERT INTO public.alumno_historial_dolor (
      alumno_id, ejercicio_id, zona_articular, severidad,
      notas_alumno, fecha_reporte
    ) VALUES (
      v_alumno_id, NEW.ejercicio_id, v_zona_articular, 'MODERADO',
      COALESCE(NEW.pain_notes, 'Dolor registrado en serie ' || NEW.numero_serie),
      CURRENT_DATE
    );
  END IF;

  RETURN NEW;
END;
$$;

