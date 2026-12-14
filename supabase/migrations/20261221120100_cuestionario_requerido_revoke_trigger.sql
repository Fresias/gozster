-- Migration: 20261221120100_cuestionario_requerido_revoke_trigger.sql
-- GOZS-1495: la función trigger de cuestionario_requerido no se invoca por API
-- (invariante G2 de catalogo-seguridad-invariantes: triggers sin EXECUTE para PUBLIC, anon ni authenticated).

BEGIN;

REVOKE EXECUTE ON FUNCTION public.fn_proteger_cuestionario_requerido() FROM PUBLIC, anon, authenticated;

COMMIT;
