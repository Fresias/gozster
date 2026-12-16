-- GOZS-1530 (QA ronda 1/2):
--   1. `fn_proteger_tambien_entrena`: exige `OLD.rol IN ('ENTRENADOR', 'ADMIN')` cuando el propio
--      usuario intenta cambiar `tambien_entrena` por UPDATE directo (un ALUMNO no puede tocarlo).
--   2. `vista_ranking`: cuando el llamante cumple `public.es_alumno(rol, tambien_entrena)` (rol dual
--      o alumno), compite en su propio ranking fijando `v_yo := NULL`. El bloque `-- página:inicio`
--      .. `-- página:fin` y el plan por índice quedan intactos.
-- Append-only e idempotente.

BEGIN;

CREATE OR REPLACE FUNCTION public.fn_proteger_tambien_entrena()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.tambien_entrena IS NOT DISTINCT FROM OLD.tambien_entrena THEN
    RETURN NEW;
  END IF;
  IF auth.role() IS NULL
     OR auth.role() = 'service_role'
     OR public.es_admin()
     OR (OLD.id = auth.uid() AND OLD.rol IN ('ENTRENADOR', 'ADMIN')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Solo un administrador o el propio entrenador puede cambiar «También entrena»'
    USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.fn_proteger_tambien_entrena() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_def text := pg_get_functiondef('public.vista_ranking(uuid,uuid,jsonb,integer)'::regprocedure);
  v_viejo CONSTANT text := 'WHERE NOT public.es_alumno(p.rol, p.tambien_entrena);';
BEGIN
  IF position('v_yo := NULL' IN v_def) > 0 THEN
    RETURN; -- ya aplicada
  END IF;
  IF position(v_viejo IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1530: vista_ranking no contiene el filtro esperado de es_alumno';
  END IF;
  v_def := replace(v_def, v_viejo, v_viejo || '
  IF v_yo IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.perfiles p WHERE p.id = v_yo AND public.es_alumno(p.rol, p.tambien_entrena)
  ) THEN
    v_yo := NULL;
  END IF;');
  EXECUTE v_def;
END;
$$;

COMMIT;
