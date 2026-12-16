-- Migration: 20261225120000_cuestionario_experiencia.sql
-- GOZS-1523: el cuestionario inicial suma "Experiencia entrenando".
-- - experiencia_nivel: opción cerrada (nunca / < 6 meses / 6 meses a 2 años / > 2 años).
-- - entrena_fuerza_actualmente: casilla.
-- - experiencia_disciplina: deporte o disciplina (texto opcional).
-- Las filas enviadas antes de este cambio quedan en NULL ("sin dato"); no se les vuelve a pedir el
-- cuestionario. La obligatoriedad vive en la validación del cliente: un CHECK NOT NULL rechazaría para
-- siempre un envío que quedó en la cola offline de una versión anterior de la app.
-- RLS sin cambios: las políticas de alumno_cuestionario_inicial cubren las columnas nuevas.

BEGIN;

ALTER TABLE public.alumno_cuestionario_inicial
  ADD COLUMN IF NOT EXISTS experiencia_nivel TEXT,
  ADD COLUMN IF NOT EXISTS entrena_fuerza_actualmente BOOLEAN,
  ADD COLUMN IF NOT EXISTS experiencia_disciplina TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cuestionario_experiencia_nivel') THEN
    ALTER TABLE public.alumno_cuestionario_inicial
      ADD CONSTRAINT chk_cuestionario_experiencia_nivel
      CHECK (experiencia_nivel IS NULL OR experiencia_nivel IN ('NUNCA', 'MENOS_6_MESES', 'DE_6_MESES_A_2_ANOS', 'MAS_2_ANOS'));
  END IF;
END $$;

COMMIT;
