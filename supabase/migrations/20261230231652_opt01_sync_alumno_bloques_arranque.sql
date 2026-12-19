-- OPT-01 (GOZS-1652, épica GOZS-1566): arranque de la Athlete App en 1 pedido.
--
-- Suma a `sync_alumno` tres bloques opcionales que reemplazan las lecturas sueltas del arranque:
--   consentimiento  ← slice-perfil.ts (consentimientos_datos)
--   dolor           ← slice-molestias-video.ts (alumno_historial_dolor de la sesión actual)
--   chat            ← use-chat-store.ts (conversación con su página de mensajes y los no leídos)
--
-- Cada bloque se calcula y se devuelve SOLO si su clave viene en `p_versiones`: un cliente viejo
-- ({plan, sesiones, clases, racha, rango?}) recibe exactamente la misma respuesta que antes.
-- `consentimiento` necesita además `consentimientoTexto` y `dolor` un `dolorSesionId` uuid válido;
-- sin ellos el bloque no se devuelve. Ningún bloque nuevo lanza excepciones por datos faltantes.
--
-- Chat (decisión de Gabriel, 2026-12-19): el alumno lee al menos los últimos 5 mensajes sin señal.
-- El bloque trae los 5 más recientes más los no leídos de otro remitente (tope 50, como la lectura de
-- hoy, que además alimenta el aviso de `requiere_lectura_inicio` del inicio). La versión es md5 del
-- bloque entero: cambia al llegar un mensaje y al marcar como leído (que no sube updated_at).
--
-- Copia literal de 20261230110000_opt09_sync_alumno_huella_plan.sql con los tres bloques agregados
-- antes del RETURN. Sin cambios de firma, GRANT, volatilidad ni SECURITY INVOKER (aplica la RLS del
-- alumno; además cada lectura filtra por auth.uid()).
--
-- Idempotente: CREATE OR REPLACE. Reversible con otra migración que vuelva a la definición de OPT-09.

BEGIN;

CREATE OR REPLACE FUNCTION public.sync_alumno(p_versiones jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_plan_id uuid;
  v_ver text;
  v_desde timestamptz;
  v_hasta timestamptz;
  v_resumen jsonb;
  v_salida jsonb := '{}'::jsonb;
  -- OPT-01 (GOZS-1652): variables de los bloques consentimiento, dolor y chat.
  v_texto text;
  v_dolor_sesion uuid;
  v_conv public.conversaciones%ROWTYPE;
  v_bloque jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  -- ── plan ────────────────────────────────────────────────────────────────────────────────────
  -- Plan vigente: el ACTIVO más reciente o, si no hay, el más reciente (regla de fetchPlanAlumno).
  SELECT p.id INTO v_plan_id
  FROM public.planes_entrenamiento p
  WHERE p.alumno_id = v_uid
  ORDER BY (p.estado = 'ACTIVO') DESC, p.created_at DESC
  LIMIT 1;

  SELECT md5(concat_ws('|',
    -- OPT-09 (GOZS-1642): el perfil entra por su contenido, sin `updated_at` ni `ultimo_entreno_at`,
    -- que suben con cada entrenamiento completado (fn_actualizar_ultimo_entreno y trg_perfiles_updated_at).
    -- Por exclusión y no por lista: una columna nueva del perfil invalida el plan hasta que alguien decida excluirla.
    coalesce((SELECT md5((to_jsonb(pf) - 'updated_at' - 'ultimo_entreno_at')::text)
                FROM public.perfiles pf WHERE pf.id = v_uid), '-'),
    coalesce(v_plan_id::text, '-'),
    coalesce((SELECT p.updated_at::text FROM public.planes_entrenamiento p WHERE p.id = v_plan_id), '-'),
    (SELECT concat(count(*), ':', max(d.updated_at)) FROM public.dias_rutina d WHERE d.plan_id = v_plan_id),
    (SELECT concat(count(*), ':', max(er.updated_at), ':', max(e.updated_at))
       FROM public.ejercicios_en_rutina er
       JOIN public.dias_rutina d ON d.id = er.dia_id
       LEFT JOIN public.ejercicios e ON e.id = er.ejercicio_id
      WHERE d.plan_id = v_plan_id)
  )) INTO v_ver;

  IF p_versiones ->> 'plan' IS NOT DISTINCT FROM v_ver THEN
    v_salida := v_salida || jsonb_build_object('plan', jsonb_build_object('version', v_ver, 'sinCambios', true));
  ELSE
    v_salida := v_salida || jsonb_build_object('plan', jsonb_build_object(
      'version', v_ver,
      'alumnos', coalesce((SELECT jsonb_agg(to_jsonb(pf)) FROM public.perfiles pf WHERE pf.id = v_uid), '[]'::jsonb),
      'planes', coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM public.planes_entrenamiento p WHERE p.id = v_plan_id), '[]'::jsonb),
      'dias', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.orden) FROM public.dias_rutina d WHERE d.plan_id = v_plan_id), '[]'::jsonb),
      'ejerciciosEnRutina', coalesce((
        SELECT jsonb_agg(to_jsonb(er) ORDER BY er.orden)
        FROM public.ejercicios_en_rutina er
        JOIN public.dias_rutina d ON d.id = er.dia_id
        WHERE d.plan_id = v_plan_id), '[]'::jsonb),
      'ejercicios', coalesce((
        SELECT jsonb_agg(to_jsonb(e))
        FROM public.ejercicios e
        WHERE e.id IN (
          SELECT er.ejercicio_id
          FROM public.ejercicios_en_rutina er
          JOIN public.dias_rutina d ON d.id = er.dia_id
          WHERE d.plan_id = v_plan_id)), '[]'::jsonb)
    ));
  END IF;

  -- ── sesiones ────────────────────────────────────────────────────────────────────────────────
  -- Las series de una sesión EN_CURSO entran en la versión: una serie subida desde la cola la cambia.
  SELECT concat_ws('|',
    (SELECT concat(count(*), ':', max(s.updated_at)) FROM public.registro_sesiones s WHERE s.alumno_id = v_uid),
    (SELECT concat(count(*), ':', max(rs.updated_at))
       FROM public.registro_series rs
       JOIN public.registro_sesiones s ON s.id = rs.sesion_id
      WHERE s.alumno_id = v_uid AND s.estado = 'EN_CURSO')
  ) INTO v_ver;

  IF p_versiones ->> 'sesiones' IS NOT DISTINCT FROM v_ver THEN
    v_salida := v_salida || jsonb_build_object('sesiones', jsonb_build_object('version', v_ver, 'sinCambios', true));
  ELSE
    v_salida := v_salida || jsonb_build_object('sesiones', jsonb_build_object(
      'version', v_ver,
      'recientes', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', t.id, 'dia_id', t.dia_id, 'fecha', t.fecha) ORDER BY t.fecha DESC)
        FROM (
          SELECT s.id, s.dia_id, s.fecha
          FROM public.registro_sesiones s
          WHERE s.alumno_id = v_uid AND s.estado = 'COMPLETADA'
          ORDER BY s.fecha DESC
          LIMIT 100) t), '[]'::jsonb),
      'enCurso', coalesce((
        SELECT jsonb_agg(to_jsonb(t) || jsonb_build_object('registro_series', coalesce((
          SELECT jsonb_agg(to_jsonb(rs) ORDER BY rs.numero_serie)
          FROM public.registro_series rs WHERE rs.sesion_id = t.id), '[]'::jsonb)) ORDER BY t.fecha DESC)
        FROM (
          SELECT s.id, s.dia_id, s.dia_sugerido_id, s.motivo_cambio_dia, s.fecha, s.estado, s.updated_at
          FROM public.registro_sesiones s
          WHERE s.alumno_id = v_uid AND s.estado = 'EN_CURSO'
          ORDER BY s.fecha DESC
          LIMIT 5) t), '[]'::jsonb)
    ));
  END IF;

  -- ── clases ──────────────────────────────────────────────────────────────────────────────────
  BEGIN
    v_desde := (p_versiones #>> '{rango,desde}')::timestamptz;
    v_hasta := (p_versiones #>> '{rango,hasta}')::timestamptz;
  EXCEPTION WHEN others THEN
    v_desde := NULL;
    v_hasta := NULL;
  END;

  IF v_desde IS NOT NULL AND v_hasta IS NOT NULL AND v_hasta > v_desde AND v_hasta - v_desde <= interval '100 days' THEN
    SELECT to_jsonb(r) INTO v_resumen FROM public.resumen_clases_alumno(NULL::date) r LIMIT 1;

    SELECT md5(concat_ws('|',
      v_desde::text,
      v_hasta::text,
      (SELECT concat(count(*), ':', max(c.updated_at)) FROM public.clases c WHERE c.inicio >= v_desde AND c.inicio < v_hasta),
      (SELECT concat(count(*), ':', max(r.updated_at)) FROM public.reservas r WHERE r.alumno_id = v_uid),
      (SELECT concat(count(*), ':', max(ct.updated_at)) FROM public.contrataciones ct WHERE ct.alumno_id = v_uid),
      (SELECT concat(count(*), ':', max(aa.updated_at)) FROM public.alumno_actividades aa WHERE aa.alumno_id = v_uid),
      (SELECT concat(count(*), ':', max(pm.updated_at)) FROM public.planes_membresia pm
        WHERE pm.id IN (SELECT ct.plan_membresia_id FROM public.contrataciones ct WHERE ct.alumno_id = v_uid)),
      md5(coalesce(v_resumen::text, '-'))
    )) INTO v_ver;

    IF p_versiones ->> 'clases' IS NOT DISTINCT FROM v_ver THEN
      v_salida := v_salida || jsonb_build_object('clases', jsonb_build_object('version', v_ver, 'sinCambios', true));
    ELSE
      v_salida := v_salida || jsonb_build_object('clases', jsonb_build_object(
        'version', v_ver,
        'resumen', v_resumen,
        'clases', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id', c.id, 'actividad', c.actividad, 'inicio', c.inicio, 'duracion_minutos', c.duracion_minutos,
            'capacidad', c.capacidad, 'estado', c.estado, 'motivo_cancelacion', c.motivo_cancelacion,
            'nota', c.nota, 'horario_id', c.horario_id) ORDER BY c.inicio)
          FROM public.clases c WHERE c.inicio >= v_desde AND c.inicio < v_hasta), '[]'::jsonb),
        'reservas', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM public.reservas r WHERE r.alumno_id = v_uid), '[]'::jsonb),
        'contrataciones', coalesce((
          SELECT jsonb_agg(to_jsonb(ct) ORDER BY ct.created_at DESC)
          FROM public.contrataciones ct WHERE ct.alumno_id = v_uid), '[]'::jsonb),
        'actividades', coalesce((SELECT jsonb_agg(to_jsonb(aa)) FROM public.alumno_actividades aa WHERE aa.alumno_id = v_uid), '[]'::jsonb),
        'planesMembresia', coalesce((
          SELECT jsonb_agg(to_jsonb(pm))
          FROM public.planes_membresia pm
          WHERE pm.id IN (SELECT ct.plan_membresia_id FROM public.contrataciones ct WHERE ct.alumno_id = v_uid)), '[]'::jsonb)
      ));
    END IF;
  END IF;

  -- ── racha ───────────────────────────────────────────────────────────────────────────────────
  SELECT concat(count(*), ':', max(l.updated_at)) INTO v_ver
  FROM public.logros_racha l
  WHERE l.alumno_id = v_uid AND l.tipo = 'diamante';

  IF p_versiones ->> 'racha' IS NOT DISTINCT FROM v_ver THEN
    v_salida := v_salida || jsonb_build_object('racha', jsonb_build_object('version', v_ver, 'sinCambios', true));
  ELSE
    v_salida := v_salida || jsonb_build_object('racha', jsonb_build_object(
      'version', v_ver,
      'diamantes', (SELECT count(*) FROM public.logros_racha l WHERE l.alumno_id = v_uid AND l.tipo = 'diamante')
    ));
  END IF;


  -- ── consentimiento (OPT-01) ─────────────────────────────────────────────────────────────────
  -- Fila vigente (no revocada, la más reciente) del texto legal que manda el cliente.
  IF p_versiones ? 'consentimiento' THEN
    v_texto := left(NULLIF(p_versiones ->> 'consentimientoTexto', ''), 40);
    IF v_texto IS NOT NULL THEN
      SELECT jsonb_build_object(
               'version', md5(concat_ws('|', v_texto, coalesce(k.aceptado_at::text, '-'),
                                        coalesce(k.acepta_tratamiento::text, '-'),
                                        coalesce(k.acepta_datos_salud::text, '-'))),
               'vigente', CASE WHEN k.version IS NULL THEN NULL ELSE to_jsonb(k) END)
        INTO v_bloque
        FROM (SELECT 1) AS uno
        LEFT JOIN LATERAL (
          SELECT cd.version, cd.acepta_tratamiento, cd.acepta_datos_salud, cd.aceptado_at, cd.revocado_at
            FROM public.consentimientos_datos cd
           WHERE cd.user_id = v_uid
             AND cd.version = v_texto
             AND cd.revocado_at IS NULL
           ORDER BY cd.aceptado_at DESC
           LIMIT 1
        ) AS k ON true;
      IF p_versiones ->> 'consentimiento' IS NOT DISTINCT FROM v_bloque ->> 'version' THEN
        v_bloque := jsonb_build_object('version', v_bloque ->> 'version', 'sinCambios', true);
      END IF;
      v_salida := v_salida || jsonb_build_object('consentimiento', v_bloque);
    END IF;
  END IF;

  -- ── dolor de la sesión actual (OPT-01) ──────────────────────────────────────────────────────
  -- Mismas 11 columnas que la lectura de cargarMolestiasDeSesion. Un id inválido se ignora.
  IF p_versiones ? 'dolor' THEN
    BEGIN
      v_dolor_sesion := NULLIF(p_versiones ->> 'dolorSesionId', '')::uuid;
    EXCEPTION WHEN others THEN
      v_dolor_sesion := NULL;
    END;
    IF v_dolor_sesion IS NOT NULL THEN
      SELECT concat(v_dolor_sesion, ':', count(*), ':', coalesce(max(d.updated_at)::text, '-'))
        INTO v_ver
        FROM public.alumno_historial_dolor d
       WHERE d.alumno_id = v_uid AND d.sesion_id = v_dolor_sesion;
      IF p_versiones ->> 'dolor' IS NOT DISTINCT FROM v_ver THEN
        v_salida := v_salida || jsonb_build_object('dolor', jsonb_build_object('version', v_ver, 'sinCambios', true));
      ELSE
        v_salida := v_salida || jsonb_build_object('dolor', jsonb_build_object(
          'version', v_ver,
          'sesionId', v_dolor_sesion,
          'filas', (SELECT coalesce(jsonb_agg(jsonb_build_object(
                             'id', d.id, 'sesion_id', d.sesion_id,
                             'ejercicio_en_rutina_id', d.ejercicio_en_rutina_id, 'ejercicio_id', d.ejercicio_id,
                             'numero_serie', d.numero_serie, 'zona_articular', d.zona_articular, 'eva', d.eva,
                             'sintomas_alarma', d.sintomas_alarma, 'momento_aparicion', d.momento_aparicion,
                             'notas_alumno', d.notas_alumno, 'created_at', d.created_at)
                             ORDER BY d.created_at), '[]'::jsonb)
                      FROM public.alumno_historial_dolor d
                     WHERE d.alumno_id = v_uid AND d.sesion_id = v_dolor_sesion)));
      END IF;
    END IF;
  END IF;

  -- ── chat (OPT-01) ───────────────────────────────────────────────────────────────────────────
  -- La conversación del alumno (única por uq_conversaciones_alumno), sus 5 mensajes más recientes y
  -- los no leídos de otro remitente (tope 50). El resto de la página se baja al abrir el chat.
  IF p_versiones ? 'chat' THEN
    SELECT c.* INTO v_conv FROM public.conversaciones c WHERE c.alumno_id = v_uid LIMIT 1;
    IF v_conv.id IS NULL THEN
      v_bloque := jsonb_build_object('conversacion', NULL, 'mensajes', '[]'::jsonb, 'noLeidos', 0);
    ELSE
      v_bloque := jsonb_build_object(
        'conversacion', jsonb_build_object(
          'id', v_conv.id, 'alumno_id', v_conv.alumno_id, 'responsable_id', v_conv.responsable_id,
          'estado', v_conv.estado, 'created_at', v_conv.created_at, 'updated_at', v_conv.updated_at),
        'mensajes', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
                   'id', t.id, 'conversacion_id', t.conversacion_id, 'remitente_id', t.remitente_id,
                   'contenido', t.contenido, 'leido', t.leido,
                   'requiere_lectura_inicio', t.requiere_lectura_inicio, 'created_at', t.created_at)
                 ORDER BY t.created_at, t.id)
            FROM (
              (SELECT m.id, m.conversacion_id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
                 FROM public.mensajes m
                WHERE m.conversacion_id = v_conv.id
                ORDER BY m.created_at DESC, m.id DESC
                LIMIT 5)
              UNION
              (SELECT m.id, m.conversacion_id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
                 FROM public.mensajes m
                WHERE m.conversacion_id = v_conv.id AND m.leido = false AND m.remitente_id <> v_uid
                ORDER BY m.created_at DESC, m.id DESC
                LIMIT 50)
            ) t), '[]'::jsonb),
        'noLeidos', (SELECT count(*) FROM public.mensajes m
                      WHERE m.conversacion_id = v_conv.id AND m.leido = false AND m.remitente_id <> v_uid));
    END IF;
    v_ver := md5(v_bloque::text);
    IF p_versiones ->> 'chat' IS NOT DISTINCT FROM v_ver THEN
      v_salida := v_salida || jsonb_build_object('chat', jsonb_build_object('version', v_ver, 'sinCambios', true));
    ELSE
      v_salida := v_salida || jsonb_build_object('chat', jsonb_build_object('version', v_ver) || v_bloque);
    END IF;
  END IF;

  RETURN v_salida;
END;
$$;

COMMENT ON FUNCTION public.sync_alumno(jsonb) IS
  'GOZS-1442 (T-12): apertura de la Athlete App en 1 viaje; devuelve cada bloque (plan, sesiones, clases, racha) solo si cambió su versión. SECURITY INVOKER: aplica la RLS del alumno. GOZS-1642 (OPT-09): la huella del plan ignora perfiles.updated_at y ultimo_entreno_at. GOZS-1652 (OPT-01): bloques opcionales consentimiento, dolor y chat, solo si el cliente pide su clave.';

REVOKE ALL ON FUNCTION public.sync_alumno(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_alumno(jsonb) TO authenticated;

COMMIT;
