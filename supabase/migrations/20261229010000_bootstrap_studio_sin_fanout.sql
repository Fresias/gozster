-- ============================================================================
-- ADR-007 T01 (GOZS-1538): Eliminar fan-out de arranque en /studio (4 viajes → 1)
--
-- Consolida en 1 sola RPC SECURITY INVOKER las 4 llamadas HTTPS paralelas del
-- arranque de Studio (`rest:perfiles`, `rpc:obtener_dataset_studio`,
-- `rpc:vista_alumnos`, `rpc:contar_alumnos`).
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.bootstrap_studio(
  p_limite integer DEFAULT 50,
  p_filtro jsonb DEFAULT '{"pestana":"activos"}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text;
  v_nombre text;
  v_rol_efectivo text;
  v_dataset jsonb;
  v_directorio_p1 jsonb := NULL;
  v_contadores jsonb := NULL;
  v_filtro jsonb := COALESCE(p_filtro, '{"pestana":"activos"}'::jsonb);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  -- Lookup único del perfil propio (elimina rest:perfiles paralelo).
  SELECT p.rol::text, COALESCE(p.nombre_completo, '')
    INTO v_rol, v_nombre
  FROM public.perfiles p
  WHERE p.id = v_uid;

  -- Consolida dentro de 1 sola conexión HTTPS/Supavisor y 1 validación JWT
  -- las llamadas que antes salían en 4 conexiones paralelas saturando Nano.
  v_dataset := public.obtener_dataset_studio();
  v_rol_efectivo := COALESCE(v_rol, v_dataset ->> 'rol', 'ENTRENADOR');

  -- Paridad con studio-datos-servidor.tsx: cuando el rol efectivo es ALUMNO
  -- se omiten vista_alumnos y contar_alumnos (devuelve NULL sin cómputo extra).
  IF v_rol_efectivo <> 'ALUMNO' THEN
    -- `vista_alumnos` retorna jsonb `{ filas: [...], siguiente: null | {...} }`.
    v_directorio_p1 := COALESCE(
      public.vista_alumnos(
        NULL::jsonb,
        GREATEST(1, LEAST(COALESCE(p_limite, 50), 100)),
        v_filtro
      ),
      '{"filas":[],"siguiente":null}'::jsonb
    );

    -- `contar_alumnos` retorna jsonb con 8 claves:
    -- `{ todos, activos, nuevos, al_dia, pendiente, debe, inactivos, baja }`.
    v_contadores := COALESCE(
      public.contar_alumnos(v_filtro),
      '{}'::jsonb
    );
  END IF;

  RETURN jsonb_build_object(
    'user_id', v_uid,
    'rol', v_rol_efectivo,
    'nombre_completo', COALESCE(v_nombre, ''),
    'acceso_financiero', COALESCE((v_dataset ->> 'acceso_financiero')::boolean, false),
    'dataset', v_dataset,
    'directorio_p1', v_directorio_p1,
    'contadores', v_contadores
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.bootstrap_studio(integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bootstrap_studio(integer, jsonb) TO authenticated, service_role;

COMMIT;
