-- GOZS-1369: Security/Performance Advisors de Supabase.
--
-- 1) Lint 0029 (SECURITY DEFINER ejecutable por authenticated vía /rest/v1/rpc/*). Triage:
--    (a) Se quedan DEFINER: las RPC que usa la app y validan permisos adentro con auth.uid(),
--        es_admin(), es_entrenador_de(), etc. (tabla completa en el comentario final de GOZS-1369).
--    (b) Pasan a SECURITY INVOKER porque RLS ya alcanza:
--        calcular_volumen_semanal, detectar_sobrecarga_progresiva, obtener_records_historicos
--        (solo leen registro_sesiones/registro_series, cuya política SELECT es el mismo filtro
--        "propio OR es_entrenador_de OR es_admin" que tienen adentro) y cancelar_clase
--        (envoltorio de cancelar_clase_con_aviso, que es DEFINER y valida al profesor).
--    (c) Salen de la API:
--        - Helpers de RLS (es_admin, es_entrenador_o_admin, es_entrenador_de,
--          es_entrenador_financiero_de, es_profesor_de_clase, plan_compartido_conmigo) se mueven
--          al esquema no expuesto `private`. Las políticas y vistas los referencian por OID, así
--          que siguen apuntando a la misma función. En `public` queda un envoltorio SECURITY
--          INVOKER con la misma firma para el código que los llama por nombre (RPC DEFINER,
--          funciones SQL): solo informa sobre el propio usuario, no es DEFINER y no dispara 0029.
--        - puede_gestionar_clases_fijas (solo la llaman asignar/quitar_clase_fija) y
--          evaluar_vencimientos_contrataciones (cron/job_diario_contrataciones): REVOKE EXECUTE a
--          PUBLIC/anon/authenticated; queda service_role.
--        - rls_auto_enable (solo existe en prod, creada desde el dashboard): REVOKE si existe.
--    search_path: todas las DEFINER de public ya lo fijan (catalogo-seguridad-invariantes).
--
-- 2) push_cola: RLS sin políticas a propósito (deny-all para clientes). Solo la escriben el
--    trigger encolar_push_mensaje (DEFINER) y la leen reclamar_push_pendientes/purgar_push_cola
--    desde la Edge Function enviar-push y pg_cron con service_role. Ningún cliente la lee.
--
-- 3) pg_net en public: NO se mueve. pg_net no es relocatable (extrelocatable = false), moverla es
--    DROP EXTENSION + CREATE, que borra net.http_request_queue/net._http_response y corta el
--    procesador de push (invocar_enviar_push) mientras tanto. Sus funciones viven en el esquema
--    `net`, que PostgREST no expone. Decisión documentada en GOZS-1369.
--
-- 4) Lint 0006 (multiple_permissive_policies): las políticas FOR ALL de escritura también
--    aplicaban a SELECT y duplicaban la de lectura. Se separan en INSERT/UPDATE/DELETE.
--
-- Idempotente: el movimiento a `private` solo ocurre si la función de public sigue siendo DEFINER.

-- ---------------------------------------------------------------------------
-- (c) Helpers de RLS → esquema private + envoltorio INVOKER en public
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

DO $$
DECLARE
  v_firma text;
  v_privada text;
BEGIN
  FOREACH v_firma IN ARRAY ARRAY[
    'public.es_admin()',
    'public.es_entrenador_o_admin()',
    'public.es_entrenador_de(uuid)',
    'public.es_entrenador_financiero_de(uuid)',
    'public.es_profesor_de_clase(uuid)',
    'public.plan_compartido_conmigo(uuid)'
  ] LOOP
    v_privada := replace(v_firma, 'public.', 'private.');
    IF to_regprocedure(v_privada) IS NULL
       AND EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure(v_firma) AND prosecdef) THEN
      EXECUTE format('ALTER FUNCTION %s SET SCHEMA private', v_firma);
    END IF;
    IF to_regprocedure(v_privada) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_privada);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_privada);
    END IF;
  END LOOP;
END
$$;

CREATE OR REPLACE FUNCTION public.es_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_admin() $$;

CREATE OR REPLACE FUNCTION public.es_entrenador_o_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_entrenador_o_admin() $$;

CREATE OR REPLACE FUNCTION public.es_entrenador_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_entrenador_de(p_alumno_id) $$;

CREATE OR REPLACE FUNCTION public.es_entrenador_financiero_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_entrenador_financiero_de(p_alumno_id) $$;

CREATE OR REPLACE FUNCTION public.es_profesor_de_clase(p_clase_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.es_profesor_de_clase(p_clase_id) $$;

CREATE OR REPLACE FUNCTION public.plan_compartido_conmigo(p_plan_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.plan_compartido_conmigo(p_plan_id) $$;

DO $$
DECLARE
  v_firma text;
BEGIN
  FOREACH v_firma IN ARRAY ARRAY[
    'public.es_admin()',
    'public.es_entrenador_o_admin()',
    'public.es_entrenador_de(uuid)',
    'public.es_entrenador_financiero_de(uuid)',
    'public.es_profesor_de_clase(uuid)',
    'public.plan_compartido_conmigo(uuid)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', v_firma);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', v_firma);
    EXECUTE format(
      'COMMENT ON FUNCTION %s IS %L',
      v_firma,
      'GOZS-1369: envoltorio SECURITY INVOKER; la versión DEFINER que usan las políticas RLS vive en private.'
    );
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- (b) SECURITY INVOKER: RLS alcanza
-- ---------------------------------------------------------------------------
ALTER FUNCTION public.calcular_volumen_semanal(uuid, timestamptz) SECURITY INVOKER;
ALTER FUNCTION public.detectar_sobrecarga_progresiva(uuid, uuid) SECURITY INVOKER;
ALTER FUNCTION public.obtener_records_historicos(uuid, uuid) SECURITY INVOKER;
ALTER FUNCTION public.cancelar_clase(uuid, text) SECURITY INVOKER;

-- ---------------------------------------------------------------------------
-- (c) REVOKE EXECUTE: solo servidor
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.puede_gestionar_clases_fijas(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.puede_gestionar_clases_fijas(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.evaluar_vencimientos_contrataciones() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluar_vencimientos_contrataciones() TO service_role;

DO $$
BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- push_cola: solo servidor (sin políticas a propósito)
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE public.push_cola FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.push_cola IS
  'Cola de push. Solo servidor: la escribe el trigger encolar_push_mensaje (DEFINER) y la consumen '
  'reclamar_push_pendientes/purgar_push_cola con service_role (Edge Function enviar-push, pg_cron). '
  'RLS activo sin políticas a propósito: ningún cliente la lee ni la escribe (GOZS-1369).';

-- ---------------------------------------------------------------------------
-- Lint 0006: separar las políticas FOR ALL de escritura
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_t record;
BEGIN
  FOR v_t IN
    SELECT * FROM (VALUES
      ('clases', 'clases_write_entrenador_o_admin', 'entrenador_o_admin', '(SELECT private.es_entrenador_o_admin())'),
      ('clases_horario', 'clases_horario_write_entrenador_o_admin', 'entrenador_o_admin', '(SELECT private.es_entrenador_o_admin())'),
      ('feriados', 'feriados_write_entrenador_o_admin', 'entrenador_o_admin', '(SELECT private.es_entrenador_o_admin())'),
      ('planes_membresia', 'planes_membresia_write_entrenador_o_admin', 'entrenador_o_admin', '(SELECT private.es_entrenador_o_admin())'),
      ('clases_profesores', 'clases_profesores_write_admin', 'admin', '(SELECT private.es_admin())')
    ) AS t(tabla, vieja, sufijo, expr)
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_t.vieja, v_t.tabla);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_t.tabla || '_insert_' || v_t.sufijo, v_t.tabla);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_t.tabla || '_update_' || v_t.sufijo, v_t.tabla);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', v_t.tabla || '_delete_' || v_t.sufijo, v_t.tabla);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (%s)',
      v_t.tabla || '_insert_' || v_t.sufijo, v_t.tabla, v_t.expr);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',
      v_t.tabla || '_update_' || v_t.sufijo, v_t.tabla, v_t.expr, v_t.expr);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (%s)',
      v_t.tabla || '_delete_' || v_t.sufijo, v_t.tabla, v_t.expr);
  END LOOP;
END
$$;
