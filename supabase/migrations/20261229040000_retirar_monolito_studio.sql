-- ============================================================================
-- ADR-007 T05b (GOZS-1543): Retiro definitivo del monolito de arranque Studio
--
-- Todos los consumidores de `/studio` ya operan sobre `public.sync_studio(jsonb)`
-- y las RPCs lazy por dominio (`vista_alumnos`, `vista_pagos`, `vista_auditoria`,
-- `vista_ranking`, `obtener_agenda_rango`, `obtener_kpis_negocio`,
-- `obtener_ficha_alumno_actividades`).
--
-- Append-only e idempotente (timestamp > 20261229030000).
-- ============================================================================

BEGIN;

DROP FUNCTION IF EXISTS public.bootstrap_studio(integer, jsonb);
DROP FUNCTION IF EXISTS public.obtener_dataset_studio();

COMMIT;
