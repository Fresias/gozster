-- ============================================================================
-- GOZS-1829 (re-auditoría GOZS-1828, H1b): INSERT con organizacion_id ajeno.
--
-- Los BEFORE INSERT corren en orden alfabético: trg_organizacion_id_por_defecto (247000) corre
-- antes que trg_registro_series_00_fijar_alumno y trg_sparring_box_00_fijar_reserva. Cuando
-- private.completar_organizacion_id('alumno') busca la org, NEW.alumno_id es lo que mandó el
-- cliente (NULL o un alumno de otra org): con NULL conserva la org del cliente y con otro alumno
-- toma la org de ese alumno. Después el trigger "fijar" pone el dueño real y la RESTRICTIVE
-- <tabla>_aislamiento_org deja pasar por alumno_id = auth.uid(). La fila quedaba en la otra org.
--
-- Barrido (todas las tablas de public con organizacion_id): solo estas dos tablas tienen un
-- BEFORE INSERT que fija el dueño y corre después del de org. Las demás o no tienen alumno_id
-- (la RESTRICTIVE exige organizacion_id = mi_organizacion()) o toman la org del alumno que manda
-- el cliente, y ese alumno tiene que ser auth.uid() o uno de mis alumnos de mi org.
-- Lo cubre multi-org-insert-org-ajena-gozs-1829.db.spec.ts.
--
-- Fix: las funciones "fijar" también fijan la org en el INSERT, desde el padre (la sesión de la
-- serie; la reserva del sparring). Corren después del trigger de org, así que pisan lo que haya
-- quedado. No se renombran los triggers: restaurar_filas_respaldo los habilita por nombre.
-- Solo en INSERT: en UPDATE la org es inmutable (20261231259000) y no se reescribe acá.
--
-- Rollback: volver a crear las dos funciones con el cuerpo de 20261215120000 y 20261231200000.
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION private.registro_series_fijar_alumno()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alumno_id uuid;
  v_org uuid;
BEGIN
  SELECT s.alumno_id, s.organizacion_id INTO v_alumno_id, v_org
  FROM public.registro_sesiones s
  WHERE s.id = NEW.sesion_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'La sesión % de la serie no existe', NEW.sesion_id
      USING ERRCODE = '23503';
  END IF;

  NEW.alumno_id := v_alumno_id;
  IF TG_OP = 'INSERT' THEN
    NEW.organizacion_id := v_org;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.registro_series_fijar_alumno() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.sparring_box_fijar_reserva()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alumno uuid;
  v_inicio timestamptz;
  v_org uuid;
BEGIN
  SELECT r.alumno_id, c.inicio, r.organizacion_id
    INTO v_alumno, v_inicio, v_org
  FROM public.reservas r
  JOIN public.clases c ON c.id = r.clase_id
  WHERE r.id = NEW.reserva_id;

  IF v_alumno IS NULL THEN
    RAISE EXCEPTION 'La reserva del sparring no existe' USING ERRCODE = '23503';
  END IF;

  NEW.alumno_id := v_alumno;
  NEW.fecha := v_inicio;
  IF TG_OP = 'INSERT' THEN
    NEW.organizacion_id := v_org;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sparring_box_fijar_reserva() FROM PUBLIC, anon;

COMMIT;
