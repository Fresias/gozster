-- GOZS-1835 · Pase multi-org a prod · 1) Chequeo previo (solo lectura, ANTES de migrar).
-- Correr en el SQL Editor de gozster-prod. No escribe nada. Devuelve conteos, no datos personales.
-- Condiciones para seguir con el pase:
--   gonzalo_existe = 1                  (si no, 20261231247000 aborta: no adivina el head coach)
--   admins_sin_gonzalo = 1              (Gabriel; 0 = no habría superadmin, >1 = 247000 aborta)
--   entrenadores_sin_gonzalo = 0        (si es > 0, quedan COACH: correr 4-roles-solo-alumnos.sql después)
--   organizaciones_existe = 0           (prod todavía no tiene multi-org)
SELECT 'gonzalo_existe' AS chequeo,
       count(*)::bigint AS valor
  FROM public.perfiles WHERE id = 'f4819866-b758-424e-90b2-555b7887c601'
UNION ALL
SELECT 'gonzalo_rol_' || rol::text, 1
  FROM public.perfiles WHERE id = 'f4819866-b758-424e-90b2-555b7887c601'
UNION ALL
SELECT 'admins_sin_gonzalo', count(*)
  FROM public.perfiles WHERE rol = 'ADMIN' AND id <> 'f4819866-b758-424e-90b2-555b7887c601'
UNION ALL
SELECT 'entrenadores_sin_gonzalo', count(*)
  FROM public.perfiles WHERE rol = 'ENTRENADOR' AND id <> 'f4819866-b758-424e-90b2-555b7887c601'
UNION ALL
SELECT 'alumnos', count(*) FROM public.perfiles WHERE rol = 'ALUMNO'
UNION ALL
SELECT 'perfiles_total', count(*) FROM public.perfiles
UNION ALL
SELECT 'alumnos_de_entrenador_no_gonzalo', count(*)
  FROM public.perfiles a JOIN public.perfiles c ON c.id = a.profesor_asignado_id
 WHERE c.rol = 'ENTRENADOR' AND c.id <> 'f4819866-b758-424e-90b2-555b7887c601'
UNION ALL
SELECT 'organizaciones_existe', count(*)
  FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'organizaciones';
