-- ============================================================================
-- GOZS-1905 · Superadmin: invitar al primer head coach de una org nueva y ver su equipo sin 403.
--
-- Hallazgo en dev: un superadmin sin membresía crea una org y al invitar a su primer head coach
-- invitar_miembro_org responde 42501, porque toma la org y el rol de quien llama
-- (mi_organizacion()/mi_rol_org() dan NULL) e ignora p_organizacion_id.
--
-- 1) invitar_miembro_org: si quien llama es superadmin y pasa p_organizacion_id, invita a esa org
--    (existente, sin borrar) sin exigir membresía. Los demás roles siguen como antes: solo su org
--    (42501 para otra). Solo el superadmin invita un HEAD_COACH a una org sin head coach activo.
-- 2) invitaciones: la RESTRICTIVE por org (y su clon de org_definer) deja además las invitaciones que
--    mandó el propio superadmin, así la puede crear en una org que no es la activa y verla pendiente
--    en el panel. A otros roles no les cambia nada.
-- 3) listar_equipo_org: el superadmin con p_organizacion_id de una org que no es la activa ya no
--    recibe 42501. Sigue INVOKER: la RLS de perfiles le oculta nombre y mail fuera de la org activa
--    (ADR-008, enmienda GOZS-1779: una org por vez), así que esas columnas y los conteos de alumnos
--    salen NULL en vez de inventar ceros.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) invitar_miembro_org (DEFINER, dueño org_definer)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.invitar_miembro_org(
  p_email text,
  p_rol public.rol_organizacion,
  p_tambien_entrena boolean DEFAULT false,
  p_organizacion_id uuid DEFAULT NULL
)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_yo uuid := private.uid_actual();
  v_super boolean := private.es_superadmin();
  v_org uuid;
  v_rol_yo public.rol_organizacion;
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_estado text;
  v_profesor uuid;
  v_id uuid;
BEGIN
  IF v_yo IS NULL THEN
    RAISE EXCEPTION 'No tenés permiso para invitar' USING ERRCODE = '42501';
  END IF;

  IF v_super AND p_organizacion_id IS NOT NULL THEN
    -- GOZS-1905: el superadmin invita a la org que eligió, sea o no la activa y tenga o no membresía.
    IF NOT EXISTS (SELECT 1 FROM public.organizaciones o WHERE o.id = p_organizacion_id AND o.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Organización inexistente' USING ERRCODE = '22023';
    END IF;
    v_org := p_organizacion_id;
    v_rol_yo := 'HEAD_COACH';
  ELSE
    v_org := private.mi_organizacion();
    v_rol_yo := private.mi_rol_org();
    IF v_org IS NULL OR v_rol_yo IS NULL OR v_rol_yo = 'ALUMNO' THEN
      RAISE EXCEPTION 'No tenés permiso para invitar' USING ERRCODE = '42501';
    END IF;
    IF p_organizacion_id IS NOT NULL AND p_organizacion_id <> v_org THEN
      RAISE EXCEPTION 'Solo podés invitar a tu organización' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_rol IS NULL THEN
    RAISE EXCEPTION 'Elegí el rol' USING ERRCODE = '22023';
  END IF;
  -- ADR-008 §2.5 fila 10: el coach solo invita alumnos.
  IF v_rol_yo = 'COACH' AND p_rol <> 'ALUMNO' THEN
    RAISE EXCEPTION 'Un coach solo puede invitar alumnos' USING ERRCODE = '42501';
  END IF;
  -- GOZS-1905: el primer head coach de una org lo invita solo el superadmin.
  IF p_rol = 'HEAD_COACH' AND NOT v_super AND NOT EXISTS (
    SELECT 1 FROM public.organizacion_miembros m
    WHERE m.organizacion_id = v_org AND m.rol = 'HEAD_COACH' AND m.estado = 'ACTIVO'
  ) THEN
    RAISE EXCEPTION 'Solo el superadmin invita al primer head coach' USING ERRCODE = '42501';
  END IF;
  IF v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' THEN
    RAISE EXCEPTION 'Ingresá un mail válido.' USING ERRCODE = '22023';
  END IF;

  v_estado := private.preparar_email_invitacion(v_email, v_org);
  IF v_estado = 'OTRA_ORG' THEN
    -- Genérico: no dice cuál.
    RAISE EXCEPTION 'Esa persona ya pertenece a otra organización.' USING ERRCODE = '23505';
  ELSIF v_estado = 'DUPLICADO' THEN
    RAISE EXCEPTION 'Ya hay una invitación o una persona con ese mail.' USING ERRCODE = '23505';
  END IF;

  -- El alumno queda asignado a quien invita, si es de la org (el superadmin puede no serlo).
  IF p_rol = 'ALUMNO' AND private.org_de_perfil(v_yo) = v_org THEN
    v_profesor := v_yo;
  END IF;

  INSERT INTO public.invitaciones (organizacion_id, email, rol, tambien_entrena, profesor_asignado_id, invitado_por)
  VALUES (v_org, v_email, p_rol, p_rol <> 'ALUMNO' AND coalesce(p_tambien_entrena, false), v_profesor, v_yo)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;
-- Dueño org_definer (GOZS-1765 lote 2): CREATE en el schema solo mientras dura el cambio.
GRANT CREATE ON SCHEMA public TO org_definer;
ALTER FUNCTION public.invitar_miembro_org(text, public.rol_organizacion, boolean, uuid) OWNER TO org_definer;
REVOKE CREATE ON SCHEMA public FROM org_definer;
REVOKE ALL ON FUNCTION public.invitar_miembro_org(text, public.rol_organizacion, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.invitar_miembro_org(text, public.rol_organizacion, boolean, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) invitaciones: las que mandó el superadmin, en cualquier org
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS invitaciones_aislamiento_org ON public.invitaciones;
CREATE POLICY invitaciones_aislamiento_org ON public.invitaciones AS RESTRICTIVE FOR ALL TO authenticated
  USING (organizacion_id = (SELECT private.mi_organizacion())
         OR (invitado_por = (SELECT private.uid_actual()) AND (SELECT private.es_superadmin())))
  WITH CHECK (organizacion_id = (SELECT private.mi_organizacion())
              OR (invitado_por = (SELECT private.uid_actual()) AND (SELECT private.es_superadmin())));

DROP POLICY IF EXISTS invitaciones_aislamiento_org_def ON public.invitaciones;
CREATE POLICY invitaciones_aislamiento_org_def ON public.invitaciones AS RESTRICTIVE FOR ALL TO org_definer
  USING ((SELECT private.sin_usuario())
         OR organizacion_id = (SELECT private.mi_organizacion())
         OR (invitado_por = (SELECT private.uid_actual()) AND (SELECT private.es_superadmin())))
  WITH CHECK ((SELECT private.sin_usuario())
              OR organizacion_id = (SELECT private.mi_organizacion())
              OR (invitado_por = (SELECT private.uid_actual()) AND (SELECT private.es_superadmin())));

-- ---------------------------------------------------------------------------
-- 3) listar_equipo_org: el superadmin sobre una org que no es la activa
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.listar_equipo_org(p_organizacion_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_org uuid := private.mi_organizacion();
  v_ajena boolean := false;
  v_resultado jsonb;
BEGIN
  IF private.uid_actual() IS NOT NULL AND private.es_superadmin()
     AND p_organizacion_id IS NOT NULL AND p_organizacion_id IS DISTINCT FROM v_org THEN
    -- GOZS-1905: org que no es la activa. La RLS le muestra las membresías, no los perfiles.
    IF NOT EXISTS (SELECT 1 FROM public.organizaciones o WHERE o.id = p_organizacion_id AND o.deleted_at IS NULL) THEN
      RAISE EXCEPTION 'Organización inexistente' USING ERRCODE = '22023';
    END IF;
    v_org := p_organizacion_id;
    v_ajena := true;
  ELSIF private.uid_actual() IS NULL OR v_org IS NULL OR NOT private.es_head_coach()
     OR (p_organizacion_id IS NOT NULL AND p_organizacion_id IS DISTINCT FROM v_org) THEN
    RAISE EXCEPTION 'Solo un head coach ve el equipo de su organización' USING ERRCODE = '42501';
  END IF;

  -- Una sola pasada por la gente de la org (perfil sin baja); los conteos por persona salen de ahí.
  WITH gente AS MATERIALIZED (
    SELECT a.profesor_asignado_id AS titular, a.profesor_apoyo_id AS apoyo,
           (public.es_alumno(a.rol, a.tambien_entrena) AND ma.estado = 'ACTIVO') AS es_alumno
    FROM public.organizacion_miembros ma
    JOIN public.perfiles a ON a.id = ma.perfil_id
    WHERE ma.organizacion_id = v_org AND a.fecha_baja IS NULL
  ),
  total AS (
    SELECT CASE WHEN v_ajena THEN NULL ELSE count(*)::integer END AS n FROM gente g WHERE g.es_alumno
  )
  SELECT jsonb_build_object(
    'total_alumnos', (SELECT t.n FROM total t),
    'miembros', COALESCE((
      SELECT jsonb_agg(
               jsonb_build_object(
                 'perfil_id', m.perfil_id,
                 'nombre_completo', p.nombre_completo,
                 'email', p.email,
                 'rol', m.rol,
                 'tambien_entrena', COALESCE(p.tambien_entrena, false),
                 've_finanzas', v.vigente,
                 've_finanzas_hasta', CASE WHEN v.vigente AND m.ve_finanzas_hasta IS NOT NULL
                   THEN to_char(private.ultimo_dia_ve_finanzas(m.ve_finanzas_hasta), 'YYYY-MM-DD') END,
                 'alumnos', CASE WHEN v_ajena THEN NULL
                   ELSE (SELECT count(*)::integer FROM gente g WHERE g.titular = m.perfil_id) END,
                 'alumnos_asignados', CASE WHEN v_ajena THEN NULL ELSE c.asignados END,
                 'alumnos_visibles', CASE WHEN v_ajena THEN NULL
                   WHEN m.rol = 'HEAD_COACH' THEN (SELECT t.n FROM total t) ELSE c.asignados END
               )
               ORDER BY m.rol, p.nombre_completo, m.perfil_id
             )
      FROM public.organizacion_miembros m
      -- LEFT: fuera de la org activa el superadmin ve la membresía pero no el perfil.
      LEFT JOIN public.perfiles p ON p.id = m.perfil_id
      CROSS JOIN LATERAL (
        SELECT (m.rol = 'COACH' AND m.ve_finanzas
                AND (m.ve_finanzas_hasta IS NULL OR m.ve_finanzas_hasta > now())) AS vigente
      ) v
      CROSS JOIN LATERAL (
        SELECT count(*)::integer AS asignados FROM gente g
        WHERE g.es_alumno AND (g.titular = m.perfil_id OR g.apoyo = m.perfil_id)
      ) c
      WHERE m.organizacion_id = v_org AND m.estado = 'ACTIVO' AND m.rol IN ('HEAD_COACH', 'COACH')
    ), '[]'::jsonb)
  )
  INTO v_resultado;

  RETURN v_resultado;
END;
$$;
REVOKE ALL ON FUNCTION public.listar_equipo_org(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_equipo_org(uuid) TO authenticated, service_role;
COMMENT ON FUNCTION public.listar_equipo_org(uuid) IS
  'Equipo de una organización en una lectura: head coaches y coaches con su acceso a finanzas (vigente y hasta cuándo), el total de alumnos y cuántos ve cada persona. Head coach de la org activa, o superadmin con cualquier org (fuera de la activa, sin perfiles ni conteos: la RLS no se los muestra).';

COMMIT;
