-- GOZS-1713: hardening de RLS (perfiles, métricas de retención y catálogo del estudio).
-- Registra en el repo el estado ya aplicado en dev y prod. Idempotente (CREATE OR REPLACE /
-- DROP IF EXISTS): reaplicarla sobre una base ya parcheada no cambia nada.

BEGIN;

-- ============ SEC-01: perfiles.email (estado_membresia/fecha_baja ya estaban protegidos) ============
-- Se agrega un bloque a fn_proteger_campos_perfil: solo service_role/admin (early return arriba)
-- o el entrenador titular/apoyo del alumno (no el propio usuario) pueden cambiar el email.
CREATE OR REPLACE FUNCTION public.fn_proteger_campos_perfil()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.role() IS NULL OR auth.role() = 'service_role' OR public.es_admin() THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.rol <> 'ALUMNO' THEN
      RAISE EXCEPTION 'Solo un administrador puede crear perfiles con rol %', NEW.rol
        USING ERRCODE = '42501';
    END IF;
    IF NEW.profesor_apoyo_id IS NOT NULL OR NEW.apoyo_acceso_financiero THEN
      RAISE EXCEPTION 'Solo el entrenador titular o un administrador puede asignar un entrenador de apoyo'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.rol IS DISTINCT FROM OLD.rol THEN
    RAISE EXCEPTION 'Solo un administrador puede cambiar el rol de un perfil'
      USING ERRCODE = '42501';
  END IF;

  -- Permitir si viene del trigger de cambio de contraseña en auth.users
  IF current_setting('gozster.limpiando_password', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF (
    NEW.profesor_asignado_id IS DISTINCT FROM OLD.profesor_asignado_id
    OR NEW.profesor_apoyo_id IS DISTINCT FROM OLD.profesor_apoyo_id
    OR NEW.apoyo_acceso_financiero IS DISTINCT FROM OLD.apoyo_acceso_financiero
  ) AND NOT (
    OLD.id <> auth.uid()
    AND public.es_entrenador_o_admin()
    AND OLD.profesor_asignado_id = auth.uid()
  ) AND NOT (
    -- GOZS-1530: el propio staff que también entrena elige su titular
    OLD.id = auth.uid()
    AND OLD.rol IN ('ENTRENADOR', 'ADMIN')
    AND NEW.tambien_entrena
    AND NEW.profesor_apoyo_id IS NOT DISTINCT FROM OLD.profesor_apoyo_id
    AND NEW.apoyo_acceso_financiero IS NOT DISTINCT FROM OLD.apoyo_acceso_financiero
  ) THEN
    RAISE EXCEPTION 'Solo el entrenador asignado puede modificar la asignación o el entrenador de apoyo del alumno'
      USING ERRCODE = '42501';
  END IF;

  IF (
    NEW.estado_membresia IS DISTINCT FROM OLD.estado_membresia
    OR NEW.estado_cuenta IS DISTINCT FROM OLD.estado_cuenta
    OR NEW.fecha_baja IS DISTINCT FROM OLD.fecha_baja
    OR NEW.fecha_vencimiento_cuota IS DISTINCT FROM OLD.fecha_vencimiento_cuota
  ) AND NOT (
    OLD.id <> auth.uid()
    AND public.es_entrenador_o_admin()
    AND public.es_entrenador_de(OLD.id)
  ) THEN
    RAISE EXCEPTION 'Solo el entrenador asignado puede modificar cuenta, membresía o baja del alumno (o el de apoyo)'
      USING ERRCODE = '42501';
  END IF;

  -- SEC-01: el email del perfil solo lo cambia el entrenador del alumno (admin/service ya salieron arriba).
  IF NEW.email IS DISTINCT FROM OLD.email AND NOT (
    OLD.id <> auth.uid()
    AND public.es_entrenador_o_admin()
    AND public.es_entrenador_de(OLD.id)
  ) THEN
    RAISE EXCEPTION 'Solo un administrador o el entrenador asignado puede modificar el email del perfil'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.nivel_vista_alumno IS DISTINCT FROM OLD.nivel_vista_alumno
     AND NOT (
       OLD.id <> auth.uid()
       AND public.es_entrenador_o_admin()
       AND public.es_entrenador_de(OLD.id)
     ) THEN
    RAISE EXCEPTION 'Solo el entrenador asignado puede modificar el nivel de vista del alumno (o el de apoyo)'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.debe_cambiar_password IS DISTINCT FROM OLD.debe_cambiar_password THEN
    -- El propio usuario apagando la bandera en su perfil tras cambiar clave
    IF OLD.id = auth.uid() AND OLD.debe_cambiar_password = true AND NEW.debe_cambiar_password = false THEN
      RETURN NEW;
    END IF;

    -- Entrenador o admin gestionando al alumno
    IF OLD.id <> auth.uid()
       AND public.es_entrenador_o_admin()
       AND public.es_entrenador_de(OLD.id) THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'No tenés permisos para modificar el estado de cambio de contraseña'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

-- ============ SEC-02: obtener_metricas_retencion acotada a la cartera ============
-- No-admin: SIEMPRE su propia cartera (se ignora p_profesor_id ajeno). Admin: todo o filtrado.
-- ACL ya era correcta en vivo (authenticated + service_role); se reafirma.
CREATE OR REPLACE FUNCTION public.obtener_metricas_retencion(p_profesor_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE("cantActivas" bigint, "cantSinPlanEntrenamiento" bigint, "cantClientesPerdidosMes" bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    COUNT(*) FILTER (
      WHERE public.es_alumno(p.rol, p.tambien_entrena)
        AND p.estado_membresia = 'ACTIVA'
    ) AS "cantActivas",
    COUNT(*) FILTER (
      WHERE public.es_alumno(p.rol, p.tambien_entrena)
        AND p.estado_membresia = 'ACTIVA'
        AND NOT EXISTS (
          SELECT 1
          FROM public.planes_entrenamiento pe
          WHERE pe.alumno_id = p.id
            AND pe.estado = 'ACTIVO'
        )
    ) AS "cantSinPlanEntrenamiento",
    COUNT(*) FILTER (
      WHERE public.es_alumno(p.rol, p.tambien_entrena)
        AND p.estado_membresia IN ('INACTIVA', 'BAJA')
        AND p.fecha_baja >= date_trunc('month', now())
    ) AS "cantClientesPerdidosMes"
  FROM public.perfiles p
  WHERE CASE
          WHEN public.es_admin()
            THEN (p_profesor_id IS NULL OR p.profesor_asignado_id = p_profesor_id)
          ELSE p.profesor_asignado_id = auth.uid()
        END;
$function$;

REVOKE ALL ON FUNCTION public.obtener_metricas_retencion(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_metricas_retencion(uuid) TO authenticated, service_role;

-- ============ SEC-03: DELETE de catálogo del estudio solo admin / acceso financiero ============
DROP POLICY IF EXISTS clases_delete_entrenador_o_admin ON public.clases;
DROP POLICY IF EXISTS clases_delete_admin_financiero ON public.clases;
CREATE POLICY clases_delete_admin_financiero ON public.clases
  FOR DELETE TO authenticated USING ((SELECT private.tiene_acceso_financiero()));

DROP POLICY IF EXISTS clases_horario_delete_entrenador_o_admin ON public.clases_horario;
DROP POLICY IF EXISTS clases_horario_delete_admin_financiero ON public.clases_horario;
CREATE POLICY clases_horario_delete_admin_financiero ON public.clases_horario
  FOR DELETE TO authenticated USING ((SELECT private.tiene_acceso_financiero()));

DROP POLICY IF EXISTS feriados_delete_entrenador_o_admin ON public.feriados;
DROP POLICY IF EXISTS feriados_delete_admin_financiero ON public.feriados;
CREATE POLICY feriados_delete_admin_financiero ON public.feriados
  FOR DELETE TO authenticated USING ((SELECT private.tiene_acceso_financiero()));

COMMIT;
