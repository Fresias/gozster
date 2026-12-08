-- GOZS-1257: el cron 'gozster_enviar_push' fallaba cada minuto con 23502 (url
-- NULL en net.http_request_queue) cuando Vault no tenía 'gozster_functions_url'
-- o 'gozster_service_key' y había filas pendientes en push_cola.
--
-- 1) invocar_enviar_push(): solo llama a net.http_post si hay pendientes Y
--    ambos secretos existen. Sin configuración no inserta nada en la cola de
--    pg_net: deja un NOTICE (no va al log por defecto) y un WARNING una vez por
--    día (primer minuto UTC) para que la falta de config siga siendo visible.
-- 2) Re-agenda 'gozster_enviar_push' con la función. cron.schedule con el mismo
--    nombre actualiza el job existente: aplicar dos veces deja un solo job.
--    Si pg_cron no existe (PGlite en tests) se omite con NOTICE.

BEGIN;

CREATE OR REPLACE FUNCTION public.invocar_enviar_push()
RETURNS TEXT
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_url TEXT;
  v_key TEXT;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.push_cola WHERE enviado_at IS NULL) THEN
    RETURN 'sin_pendientes';
  END IF;

  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'gozster_functions_url';
  SELECT decrypted_secret INTO v_key FROM vault.decrypted_secrets WHERE name = 'gozster_service_key';

  IF NULLIF(v_url, '') IS NULL OR NULLIF(v_key, '') IS NULL THEN
    IF to_char(now() AT TIME ZONE 'UTC', 'HH24:MI') = '00:00' THEN
      RAISE WARNING 'enviar-push sin configurar: faltan secretos de Vault gozster_functions_url/gozster_service_key';
    ELSE
      RAISE NOTICE 'enviar-push sin configurar: faltan secretos de Vault gozster_functions_url/gozster_service_key';
    END IF;
    RETURN 'sin_configuracion';
  END IF;

  PERFORM net.http_post(
    url := rtrim(v_url, '/') || '/enviar-push',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || v_key,
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb
  );
  RETURN 'invocada';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.invocar_enviar_push() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  PERFORM cron.schedule('gozster_enviar_push', '* * * * *', 'SELECT public.invocar_enviar_push()');
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): agendar enviar-push a mano', SQLERRM;
END;
$$;

COMMIT;
