-- ============================================================================
-- GOZS-1822 (auditoría GOZS-1819, H2; ADR-008 §7.2.3): la baja de un head coach se rechaza solo
-- cuando la mayoría ya es imposible.
--
-- En 251000 un solo "no" cerraba el pedido (RECHAZADA). Con n = 2 y n = 3 head coach eso coincide
-- con la regla de mayoría; con n >= 4 no: con 5, B pide, C aprueba y D rechaza cerraba el pedido
-- aunque E todavía podía llevarlo a 3 "sí". Decisión de Gabriel (GOZS-1813 P6): mayoría en ambos
-- sentidos, sin veto individual. Un "no" cierra el pedido solo si votantes vigentes - "no" < umbral.
--
-- Umbral, votantes, aprobación (resolver_baja_head_coach), aviso al solicitante y vencimiento no
-- cambian. Solo se reescribe votar_baja_head_coach; dueño y permisos quedan como en 251000, y la
-- identidad sale de private.uid_actual() como la dejó 258000 (org_definer no tiene USAGE en auth).
-- Rollback: recrear el cuerpo de 20261231251000_multi_org_baja_head_coach.sql §3.
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.votar_baja_head_coach(p_pedido_id uuid, p_aprueba boolean)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_yo uuid := private.uid_actual();
  v_org uuid := private.mi_organizacion();
  v_p public.bajas_head_coach%ROWTYPE;
  v_n integer;
  v_umbral integer;
  v_votantes integer;
  v_rechazos integer;
BEGIN
  IF v_yo IS NULL OR v_org IS NULL OR private.mi_rol_org() IS DISTINCT FROM 'HEAD_COACH'::public.rol_organizacion THEN
    RAISE EXCEPTION 'Solo un head coach vota una baja' USING ERRCODE = '42501';
  END IF;
  IF p_aprueba IS NULL THEN
    RAISE EXCEPTION 'Elegí aprobar o rechazar' USING ERRCODE = '22023';
  END IF;
  -- La RESTRICTIVE por org (clon de org_definer) oculta los pedidos de otra org: "no existe".
  SELECT * INTO v_p FROM public.bajas_head_coach WHERE id = p_pedido_id AND organizacion_id = v_org FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido de baja inexistente' USING ERRCODE = '22023';
  END IF;
  IF v_p.estado <> 'PENDIENTE' THEN
    RAISE EXCEPTION 'El pedido de baja ya está cerrado' USING ERRCODE = '22023';
  END IF;
  IF v_p.expira_at <= now() THEN
    RAISE EXCEPTION 'El pedido venció sin mayoría' USING ERRCODE = '22023';
  END IF;
  IF v_yo NOT IN (SELECT private.votantes_baja_head_coach(v_org, v_p.afectado_id)) THEN
    RAISE EXCEPTION 'No votás en este pedido de baja' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bajas_head_coach_votos WHERE baja_id = p_pedido_id AND votante_id = v_yo) THEN
    RAISE EXCEPTION 'Ya votaste este pedido' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.bajas_head_coach_votos (baja_id, organizacion_id, votante_id, aprueba)
  VALUES (p_pedido_id, v_org, v_yo, p_aprueba);

  IF NOT p_aprueba THEN
    -- Se rechaza solo si los "no" hacen imposible el umbral: votantes vigentes - "no" < umbral
    -- (equivale a "sí" + votantes que faltan < umbral). Si no, sigue pendiente.
    v_n := (SELECT count(*) FROM public.organizacion_miembros m
             WHERE m.organizacion_id = v_org AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO');
    v_votantes := (SELECT count(*) FROM private.votantes_baja_head_coach(v_org, v_p.afectado_id));
    v_rechazos := (SELECT count(*) FROM public.bajas_head_coach_votos v
                    WHERE v.baja_id = p_pedido_id AND NOT v.aprueba
                      AND v.votante_id IN (SELECT private.votantes_baja_head_coach(v_org, v_p.afectado_id)));
    v_umbral := private.umbral_baja_head_coach(v_n);
    IF v_umbral IS NOT NULL AND v_votantes - v_rechazos >= v_umbral THEN
      RETURN 'PENDIENTE';
    END IF;
    -- La mayoría ya es imposible: se cierra y se avisa a quien lo pidió (spec §3).
    UPDATE public.bajas_head_coach SET estado = 'RECHAZADA', resuelta_at = now() WHERE id = p_pedido_id;
    IF v_p.solicitante_id <> v_yo THEN
      INSERT INTO public.push_cola (destinatario_id, tipo) VALUES (v_p.solicitante_id, 'BAJA_HEAD_COACH');
    END IF;
    RETURN 'RECHAZADA';
  END IF;
  IF private.resolver_baja_head_coach(p_pedido_id) THEN
    RETURN 'APROBADA';
  END IF;
  RETURN 'PENDIENTE';
END;
$$;

-- Dueño y permisos como en 251000 (por si la función se recreó con otro dueño).
GRANT CREATE ON SCHEMA public TO org_definer;
ALTER FUNCTION public.votar_baja_head_coach(uuid, boolean) OWNER TO org_definer;
REVOKE CREATE ON SCHEMA public FROM org_definer;
REVOKE ALL ON FUNCTION public.votar_baja_head_coach(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.votar_baja_head_coach(uuid, boolean) TO authenticated, service_role;

COMMIT;
