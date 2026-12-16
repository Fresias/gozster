-- GOZS-1412 (ronda 1 de QA, decisiones de Gabriel del 2026-12-12):
--   1. Con permiso financiero, el auxiliar ve las filas de cobros, pagos, contrataciones y
--      v_estado_alumno de sus alumnos y de TODOS los alumnos del ADMIN que lo creó (el ADMIN
--      de perfiles.profesor_asignado_id del auxiliar). No ve los de otros ADMIN ni abre
--      `perfiles` ni datos de salud.
--   2. El permiso controla visibilidad, no operación: sin permiso, el entrenador sigue pudiendo
--      dar de baja y cambiar membresía, cuenta o vencimiento de sus alumnos (se revierte la
--      dependencia financiera que GOZS-758 puso en fn_proteger_campos_perfil).
-- Append-only e idempotente: CREATE OR REPLACE y reescritura con guardas.

-- 1. Regla financiera: ADMIN, o entrenador con permiso sobre sus alumnos y los del ADMIN que lo creó.
--    Mismo OID que la de 20261213120000: políticas y vistas toman el cuerpo nuevo.
CREATE OR REPLACE FUNCTION private.es_entrenador_financiero_de(p_alumno_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT private.tiene_acceso_financiero()
    AND (
      private.es_admin()
      OR private.es_entrenador_de(p_alumno_id)
      OR EXISTS (
        SELECT 1
        FROM public.perfiles yo
        JOIN public.perfiles adm
          ON adm.id = yo.profesor_asignado_id
         AND adm.rol = 'ADMIN'::public.rol_usuario
        JOIN public.perfiles al
          ON al.id = p_alumno_id
         AND al.profesor_asignado_id = adm.id
        WHERE yo.id = (SELECT auth.uid())
      )
    );
$$;

-- 2. Alumnos cuyo estado de cuota puede ver quien llama. Devuelve solo id, rol y titular (ningún dato
--    de salud): v_estado_alumno deja de depender de la RLS de `perfiles`, que no abre los alumnos
--    del ADMIN al auxiliar. Sin sesión (service_role/jobs) devuelve todos, como antes.
CREATE OR REPLACE FUNCTION private.alumnos_estado_cuota_visibles()
RETURNS TABLE (id UUID, rol public.rol_usuario, profesor_asignado_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.id, p.rol, p.profesor_asignado_id
  FROM public.perfiles p
  WHERE (SELECT auth.uid()) IS NULL
     OR p.id = (SELECT auth.uid())
     OR private.es_entrenador_financiero_de(p.id);
$$;

REVOKE ALL ON FUNCTION private.alumnos_estado_cuota_visibles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.alumnos_estado_cuota_visibles() TO authenticated, service_role;

CREATE OR REPLACE VIEW public.v_estado_alumno
WITH (security_invoker = true)
AS
WITH hoy AS (
  SELECT ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires'::text))::date AS d
), referencia AS (
  SELECT DISTINCT ON (c.alumno_id) c.alumno_id,
    c.id,
    c.estado,
    c.fecha_fin,
    c.dias_aviso_previo
  FROM public.contrataciones c
  ORDER BY c.alumno_id, c.fecha_fin DESC, c.created_at DESC
), deuda AS (
  SELECT cb.alumno_id,
    (count(*) FILTER (
      WHERE (cb.estado <> 'PAGADO'::text) AND (cb.fecha_vencimiento < hoy.d)
    ))::integer AS cobros_vencidos,
    (count(*) FILTER (
      WHERE (cb.estado = 'PENDIENTE'::text) AND (cb.fecha_vencimiento >= hoy.d)
    ))::integer AS cobros_pendientes,
    min(cb.fecha_vencimiento) FILTER (
      WHERE (cb.estado <> 'PAGADO'::text) AND (cb.fecha_vencimiento < hoy.d)
    ) AS primer_vencimiento_impago
  FROM public.cobros cb
  CROSS JOIN hoy
  WHERE (cb.estado <> 'PAGADO'::text)
  GROUP BY cb.alumno_id
), estado AS (
  SELECT p.id AS alumno_id,
    p.profesor_asignado_id,
    r.id AS contratacion_id,
    r.estado AS estado_contratacion,
    r.fecha_fin AS fecha_vencimiento,
    COALESCE(d.cobros_vencidos, 0) AS cobros_vencidos,
    d.primer_vencimiento_impago,
    CASE
      WHEN (r.id IS NULL) THEN 'SIN_CONTRATACION'::text
      WHEN (r.estado = 'EN_PAUSA'::text) THEN 'EN_PAUSA'::text
      WHEN ((COALESCE(d.cobros_vencidos, 0) > 0) OR (r.estado = 'VENCIDA'::text) OR (r.fecha_fin < hoy.d)) THEN 'VENCIDA'::text
      WHEN ((r.estado = 'PENDIENTE_RENOVACION'::text) OR (COALESCE(d.cobros_pendientes, 0) > 0)) THEN 'PENDIENTE'::text
      WHEN ((r.fecha_fin - hoy.d) <= r.dias_aviso_previo) THEN 'POR_VENCER'::text
      ELSE 'AL_DIA'::text
    END AS estado
  FROM (((private.alumnos_estado_cuota_visibles() p
    CROSS JOIN hoy)
    LEFT JOIN referencia r ON ((r.alumno_id = p.id)))
    LEFT JOIN deuda d ON ((d.alumno_id = p.id)))
  WHERE ((p.rol = 'ALUMNO'::rol_usuario) OR (r.id IS NOT NULL))
)
SELECT alumno_id,
  profesor_asignado_id,
  contratacion_id,
  estado_contratacion,
  fecha_vencimiento,
  cobros_vencidos,
  primer_vencimiento_impago,
  estado,
  (estado = ANY (ARRAY['AL_DIA'::text, 'POR_VENCER'::text])) AS al_dia
FROM estado;

-- 3. Membresía, cuenta, baja y vencimiento de cuota: los opera cualquier entrenador del alumno
--    (titular o apoyo), con o sin permiso financiero. Se reescribe solo esa condición del cuerpo
--    vigente (GOZS-758); falla si ya no la encuentra.
DO $$
DECLARE
  v_def TEXT := pg_get_functiondef('public.fn_proteger_campos_perfil()'::regprocedure);
  v_viejo CONSTANT TEXT := 'AND public.es_entrenador_financiero_de(OLD.id)';
BEGIN
  IF position(v_viejo IN v_def) = 0 THEN
    IF position('cuenta, membresía o baja del alumno (o el de apoyo)' IN v_def) > 0 THEN
      RETURN; -- ya aplicada
    END IF;
    RAISE EXCEPTION 'GOZS-1412: fn_proteger_campos_perfil no contiene la condición financiera esperada';
  END IF;
  v_def := replace(v_def, v_viejo, 'AND public.es_entrenador_de(OLD.id)');
  v_def := replace(
    v_def,
    'cuenta, membresía o baja del alumno (o el de apoyo con acceso financiero)',
    'cuenta, membresía o baja del alumno (o el de apoyo)'
  );
  EXECUTE v_def;
END;
$$;
