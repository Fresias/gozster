-- ============================================================================
-- GOZS-1783 · Multi-org: solo el head coach reasigna alumnos (ADR-008 §2.5, fila 11).
-- Hallazgo #4 de la auditoría GOZS-1787. Idempotente (CREATE OR REPLACE).
--
-- transferir_conversacion_gozs (SECURITY DEFINER, dueño org_definer) era el único camino que le
-- quedaba a un COACH para cambiar perfiles.profesor_asignado_id: al transferir el chat a otro
-- entrenador lo dejaba como titular del alumno (y con eso le pasaba sus finanzas, GOZS-1768).
-- Las escrituras directas del coach ya las corta trg_perfiles_zz_coach_solo_entrenamiento (GOZS-1766).
--
-- 1) Quién transfiere: service_role, el HEAD_COACH (o el superadmin, que mi_rol_org() trata como
--    head coach de su org activa) o el COACH titular del alumno (es_coach_de y profesor_asignado_id).
--    El apoyo ya no podía transferir antes (el guard de perfiles cortaba la reasignación); sigue en 42501.
-- 2) COACH: solo cambia conversaciones.responsable_id. No toca profesor_asignado_id ni
--    profesor_apoyo_id: el alumno conserva su profesor asignado.
-- 3) HEAD_COACH / superadmin / service_role: como hoy, si el destino es COACH queda además como
--    profesor asignado del alumno.
-- 4) Destino: miembro ACTIVO (organizacion_miembros) con rol HEAD_COACH o COACH de la org de la
--    conversación, en una org no borrada. Antes se miraba perfiles.rol, global: un entrenador de otra
--    org o dado de baja pasaba. Ahora se rechaza con 22023.
-- 5) search_path = '' (antes public): todo calificado.
-- El dueño sigue siendo org_definer (sin BYPASSRLS): la RESTRICTIVE por org de conversaciones sigue
-- valiendo adentro, así que una conversación de otra org da P0002.
-- Rollback: recrear el cuerpo de 20261123120000_unificar_vinculo_coach_alumno.sql §5.
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.transferir_conversacion_gozs(
  p_conversacion_id UUID,
  p_nuevo_responsable_id UUID,
  p_motivo TEXT DEFAULT NULL
)
RETURNS public.conversaciones
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_conversacion public.conversaciones%ROWTYPE;
  v_org UUID;
  v_rol_destino public.rol_organizacion;
  v_reasigna BOOLEAN;
  v_anterior_responsable_id UUID;
BEGIN
  SELECT * INTO v_conversacion
  FROM public.conversaciones
  WHERE id = p_conversacion_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversación no encontrada con ID: %', p_conversacion_id
      USING ERRCODE = 'P0002';
  END IF;

  -- Solo el head coach (o quien actúa como tal) reasigna al alumno; el coach solo pasa el chat.
  v_reasigna := COALESCE(auth.role(), '') = 'service_role'
    OR private.es_head_coach()
    OR private.es_superadmin();

  -- El COACH tiene que ser el titular (el apoyo no transfería ni antes: el guard de perfiles lo cortaba).
  IF NOT (
    v_reasigna
    OR (
      private.es_coach_de(v_conversacion.alumno_id)
      AND EXISTS (
        SELECT 1 FROM public.perfiles a
        WHERE a.id = v_conversacion.alumno_id AND a.profesor_asignado_id = auth.uid()
      )
    )
  ) THEN
    RAISE EXCEPTION 'No autorizado para transferir la conversación de este alumno'
      USING ERRCODE = '42501';
  END IF;

  IF p_nuevo_responsable_id IS NULL OR p_nuevo_responsable_id = v_conversacion.alumno_id THEN
    RAISE EXCEPTION 'El nuevo responsable no puede ser el alumno de la conversación'
      USING ERRCODE = '22023';
  END IF;

  v_org := COALESCE(v_conversacion.organizacion_id, private.org_de_perfil(v_conversacion.alumno_id));

  SELECT m.rol INTO v_rol_destino
  FROM public.organizacion_miembros m
  JOIN public.organizaciones o ON o.id = m.organizacion_id AND o.deleted_at IS NULL
  WHERE m.perfil_id = p_nuevo_responsable_id
    AND m.organizacion_id = v_org
    AND m.estado = 'ACTIVO';

  IF v_rol_destino IS NULL OR v_rol_destino NOT IN ('HEAD_COACH', 'COACH') THEN
    RAISE EXCEPTION 'El nuevo responsable debe ser un coach activo de la organización del alumno'
      USING ERRCODE = '22023';
  END IF;

  v_anterior_responsable_id := v_conversacion.responsable_id;

  UPDATE public.conversaciones
  SET responsable_id = p_nuevo_responsable_id,
      updated_at = now()
  WHERE id = p_conversacion_id
  RETURNING * INTO v_conversacion;

  IF v_reasigna AND v_rol_destino = 'COACH' THEN
    UPDATE public.perfiles
    SET profesor_asignado_id = p_nuevo_responsable_id
    WHERE id = v_conversacion.alumno_id
      AND profesor_asignado_id IS DISTINCT FROM p_nuevo_responsable_id;
  END IF;

  INSERT INTO public.auditoria_cambios (
    entidad,
    entidad_id,
    accion,
    motivo,
    autorizado_por,
    usuario_id,
    valores_anteriores,
    valores_nuevos,
    created_at
  ) VALUES (
    'conversaciones',
    p_conversacion_id,
    'TRANSFERENCIA_RESPONSABLE',
    NULLIF(btrim(p_motivo), ''),
    auth.uid(),
    auth.uid(),
    jsonb_build_object('responsable_id', v_anterior_responsable_id),
    jsonb_build_object('responsable_id', p_nuevo_responsable_id),
    now()
  );

  RETURN v_conversacion;
END;
$$;

-- Dueño y permisos como los dejó GOZS-1765 (por si la función se recreó con otro dueño).
GRANT CREATE ON SCHEMA public TO org_definer;
ALTER FUNCTION public.transferir_conversacion_gozs(UUID, UUID, TEXT) OWNER TO org_definer;
REVOKE CREATE ON SCHEMA public FROM org_definer;
REVOKE ALL ON FUNCTION public.transferir_conversacion_gozs(UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transferir_conversacion_gozs(UUID, UUID, TEXT) TO authenticated, service_role;

COMMIT;
