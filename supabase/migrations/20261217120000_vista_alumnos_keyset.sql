-- T-21a (roadmap de rendimiento, ADR-006, D-08): vista de Alumnos paginada con keyset (GOZS-1445).
--
-- `obtener_dataset_studio` devuelve todos los alumnos del entrenador en cada carga y crece en
-- línea recta con N (E-07). `vista_alumnos` devuelve una página: filas, cursor siguiente y nada de
-- `count(*)`. El orden es el del directorio (nombre y, para desempatar homónimos, id); el cursor
-- lleva los dos para que una fila en el borde de la página no se repita ni se pierda.
--
-- SECURITY INVOKER: RLS de perfiles sigue decidiendo qué filas vuelven. El alcance por rol es el
-- mismo que el del dataset y cada rama baja por su propio índice (asignado, apoyo o nombre), así
-- que la primera página no depende del total de la tabla.
--
-- El dataset no cambia acá: se le quitan los alumnos en una migración posterior, cuando ninguna
-- vista los necesite (alcance 4 de T-21).

BEGIN;

-- Reemplaza a idx_perfiles_profesor_asignado (mismo prefijo y mismo predicado): con los dos, el
-- planificador elegía el viejo y ordenaba a todos los alumnos del entrenador antes de cortar la página.
CREATE INDEX IF NOT EXISTS idx_perfiles_asignado_nombre_id
  ON public.perfiles (profesor_asignado_id, nombre_completo, id)
  WHERE profesor_asignado_id IS NOT NULL;

DROP INDEX IF EXISTS public.idx_perfiles_profesor_asignado;

CREATE INDEX IF NOT EXISTS idx_perfiles_apoyo_nombre_id
  ON public.perfiles (profesor_apoyo_id, nombre_completo, id)
  WHERE profesor_apoyo_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_perfiles_nombre_id
  ON public.perfiles (nombre_completo, id);

CREATE OR REPLACE FUNCTION public.vista_alumnos(
  p_cursor jsonb DEFAULT NULL,
  p_limite integer DEFAULT NULL,
  p_filtro jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text;
  v_limite integer := LEAST(GREATEST(COALESCE(p_limite, 50), 1), 100);
  v_c_nombre text := p_cursor ->> 'nombre';
  v_c_id uuid;
  v_q text := NULLIF(btrim(p_filtro ->> 'q'), '');
  v_patron text;
  v_filas jsonb;
  v_n integer;
  v_ultima jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  BEGIN
    v_c_id := NULLIF(p_cursor ->> 'id', '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RAISE EXCEPTION 'vista_alumnos: cursor inválido' USING ERRCODE = '22023';
  END;
  IF (v_c_nombre IS NULL) <> (v_c_id IS NULL) THEN
    RAISE EXCEPTION 'vista_alumnos: cursor inválido (lleva nombre e id)' USING ERRCODE = '22023';
  END IF;

  -- Búsqueda literal: los comodines de LIKE que escriba el usuario se buscan como texto.
  IF v_q IS NOT NULL THEN
    v_patron := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  SELECT p.rol::text INTO v_rol FROM public.perfiles p WHERE p.id = v_uid;

  WITH candidatos AS (
    -- Entrenador: sus asignados y sus apoyados, cada rama por su índice y cortada en límite + 1.
    (SELECT p.* FROM public.perfiles p
      WHERE v_rol = 'ENTRENADOR' AND p.profesor_asignado_id = v_uid
        AND (v_c_id IS NULL OR (p.nombre_completo, p.id) > (v_c_nombre, v_c_id))
        AND (v_patron IS NULL OR p.nombre_completo ILIKE v_patron OR p.email ILIKE v_patron
             OR EXISTS (SELECT 1 FROM public.planes_entrenamiento pl
                        WHERE pl.alumno_id = p.id AND pl.estado = 'ACTIVO' AND pl.nombre ILIKE v_patron))
      ORDER BY p.nombre_completo, p.id
      LIMIT v_limite + 1)
    UNION ALL
    (SELECT p.* FROM public.perfiles p
      WHERE v_rol = 'ENTRENADOR' AND p.profesor_apoyo_id = v_uid
        AND (v_c_id IS NULL OR (p.nombre_completo, p.id) > (v_c_nombre, v_c_id))
        AND (v_patron IS NULL OR p.nombre_completo ILIKE v_patron OR p.email ILIKE v_patron
             OR EXISTS (SELECT 1 FROM public.planes_entrenamiento pl
                        WHERE pl.alumno_id = p.id AND pl.estado = 'ACTIVO' AND pl.nombre ILIKE v_patron))
      ORDER BY p.nombre_completo, p.id
      LIMIT v_limite + 1)
    UNION ALL
    -- Alumno: solo su perfil.
    (SELECT p.* FROM public.perfiles p
      WHERE v_rol = 'ALUMNO' AND p.id = v_uid
        AND (v_c_id IS NULL OR (p.nombre_completo, p.id) > (v_c_nombre, v_c_id))
        AND (v_patron IS NULL OR p.nombre_completo ILIKE v_patron OR p.email ILIKE v_patron))
    UNION ALL
    -- Admin (o perfil sin rol): mismo alcance que el dataset; RLS recorta al que no es admin.
    (SELECT p.* FROM public.perfiles p
      WHERE v_rol IS DISTINCT FROM 'ENTRENADOR' AND v_rol IS DISTINCT FROM 'ALUMNO'
        AND (p.rol = 'ALUMNO' OR p.profesor_asignado_id IS NOT NULL)
        AND (v_c_id IS NULL OR (p.nombre_completo, p.id) > (v_c_nombre, v_c_id))
        AND (v_patron IS NULL OR p.nombre_completo ILIKE v_patron OR p.email ILIKE v_patron
             OR EXISTS (SELECT 1 FROM public.planes_entrenamiento pl
                        WHERE pl.alumno_id = p.id AND pl.estado = 'ACTIVO' AND pl.nombre ILIKE v_patron))
      ORDER BY p.nombre_completo, p.id
      LIMIT v_limite + 1)
  ),
  pagina AS (
    -- Mismas columnas que los alumnos de `obtener_dataset_studio`, más el plan activo.
    SELECT p.id, p.email, p.nombre_completo, p.rol, p.estado_membresia, p.profesor_asignado_id,
           p.profesor_apoyo_id, p.apoyo_acceso_financiero, p.acceso_financiero, p.fecha_baja,
           p.created_at, p.updated_at, p.telefono, p.fecha_vencimiento_cuota, p.ultimo_entreno_at,
           p.estado_cuenta, p.nivel_vista_alumno, p.peso_corporal_kg, p.sexo, p.nombre_preferido,
           row_number() OVER (ORDER BY p.nombre_completo, p.id) AS orden
    FROM (
      -- Un alumno puede estar asignado y apoyado por el mismo entrenador: va una vez.
      SELECT DISTINCT ON (c.nombre_completo, c.id) c.*
      FROM candidatos c
      ORDER BY c.nombre_completo, c.id
      LIMIT v_limite + 1
    ) p
  )
  SELECT
    COALESCE(
      jsonb_agg(
        (to_jsonb(pg) - 'orden') || jsonb_build_object('plan_activo', (
          SELECT jsonb_build_object('id', pl.id, 'nombre', pl.nombre)
          FROM public.planes_entrenamiento pl
          WHERE pl.alumno_id = pg.id AND pl.estado = 'ACTIVO'
          ORDER BY pl.created_at DESC, pl.id DESC
          LIMIT 1))
        ORDER BY pg.orden
      ) FILTER (WHERE pg.orden <= v_limite),
      '[]'::jsonb),
    count(*)::integer
  INTO v_filas, v_n
  FROM pagina pg;

  IF v_n > v_limite THEN
    v_ultima := v_filas -> (v_limite - 1);
    RETURN jsonb_build_object(
      'filas', v_filas,
      'siguiente', jsonb_build_object('nombre', v_ultima ->> 'nombre_completo', 'id', v_ultima ->> 'id')
    );
  END IF;
  RETURN jsonb_build_object('filas', v_filas, 'siguiente', NULL);
END;
$$;

REVOKE ALL ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) TO authenticated, service_role;

COMMENT ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) IS
  'GOZS-1445 (T-21a): página del directorio de Alumnos con keyset (nombre_completo, id), búsqueda en servidor y RLS del que llama.';

COMMIT;
