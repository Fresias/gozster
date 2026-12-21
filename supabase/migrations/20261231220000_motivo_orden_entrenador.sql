-- GOZS-1710: nuevo motivo de cambio de día «Orden del entrenador» (spike GOZS-1707).
-- Amplía el CHECK de registro_sesiones.motivo_cambio_dia con ORDEN_ENTRENADOR, además de los 4
-- valores existentes. RLS: sin cambios.
-- Idempotente: DROP CONSTRAINT IF EXISTS + ADD con la lista completa.
-- Despliegue: esta migración va antes del front; un cliente nuevo contra la base vieja haría
-- rebotar la sesión en la cola offline con 23514.

BEGIN;

ALTER TABLE public.registro_sesiones
  DROP CONSTRAINT IF EXISTS registro_sesiones_motivo_cambio_dia_check;

ALTER TABLE public.registro_sesiones
  ADD CONSTRAINT registro_sesiones_motivo_cambio_dia_check
  CHECK (motivo_cambio_dia IS NULL OR motivo_cambio_dia IN
    ('CANSANCIO_DEPORTE', 'MOLESTIA', 'POCO_TIEMPO', 'EQUIPO_OCUPADO', 'ORDEN_ENTRENADOR'));

COMMIT;
