-- GOZS-1443 (T-13, ADR-006): Realtime como señal para resincronizar el plan del alumno.
--
-- La Athlete App escucha INSERT y UPDATE de public.planes_entrenamiento con filter alumno_id=eq.<uid>
-- y, al recibirlos, pide sync_alumno (T-12). El evento solo avisa; el dato viaja por la RPC.
--
-- No hace falta tocar guardar_rutina: cada guardado en sitio ejecuta UPDATE sobre la fila del plan
-- (trg_planes_entrenamiento_updated_at mueve updated_at) aunque solo cambien días o ejercicios, y la
-- versión nueva hace UPDATE de la anterior e INSERT de la nueva. Una sola tabla basta: no se publica
-- dias_rutina ni ejercicios_en_rutina.
--
-- REPLICA IDENTITY queda DEFAULT: el filtro y la RLS de Realtime se evalúan sobre la fila nueva y el
-- cliente no usa la fila vieja. La RLS de SELECT vigente (el alumno ve lo suyo, el entrenador lo de sus
-- alumnos) decide quién recibe cada evento.

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'planes_entrenamiento'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.planes_entrenamiento;
  END IF;
END
$$;
