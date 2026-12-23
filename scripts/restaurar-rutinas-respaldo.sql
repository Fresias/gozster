-- ============================================================================
-- GOZS-1482 · Restaurar rutinas de un respaldo en una base con otros id de usuario
--
-- Lo arma y lo corre scripts/restaurar-rutinas-respaldo.mjs dentro de UNA transacción:
--   BEGIN; <carga: rr_src, rr_historial, rr_sesiones_alumno, rr_entrenadores> <este archivo> COMMIT|ROLLBACK;
-- El dry-run es la misma corrida terminada en ROLLBACK: el reporte cuenta lo que insertaría.
--
-- - Personas: se mapean por email (perfiles.email, o auth.users.email si falta). Un email que no
--   existe, o que aparece en más de un perfil, no se mapea. Entrenador sin cuenta: la rutina se
--   omite y se reporta; nunca se reasigna a otro entrenador (escenario trampa). Alumno sin cuenta:
--   la rutina se restaura como plantilla del entrenador (tipo PLANTILLA, alumno_id NULL, BORRADOR).
-- - IDs nuevos deterministas: md5('gozs-1482:<tabla>:<id viejo>')::uuid. Correr dos veces inserta 0
--   filas (ON CONFLICT (id) DO NOTHING) y no choca con las 3 plantillas base de id fijo.
-- - Ejercicios: por id, después por código y después por nombre, solo contra el catálogo
--   (creado_por NULL) o ejercicios del mismo entrenador; con varios candidatos gana el catálogo.
--   Lo que no existe se recrea como ejercicio del entrenador (creado_por) y se reporta.
-- - updated_at = now() en lo insertado: Athlete sincroniza por delta de updated_at y una fila con
--   la fecha vieja quedaría detrás del último sync del alumno.
-- - Historial (registro_sesiones/series) y Storage: fuera de alcance; solo se reporta el volumen.
-- ============================================================================

-- `clave` ordena dentro de una sección (el detalle por rutina sale por día y por ejercicio).
CREATE TEMP TABLE rr_reporte (orden int NOT NULL, seccion text NOT NULL, detalle text NOT NULL, clave text NOT NULL DEFAULT '') ON COMMIT DROP;

-- Huella de las 3 plantillas base y del catálogo, antes de tocar nada.
CREATE TEMP TABLE rr_huella ON COMMIT DROP AS
SELECT
  'antes'::text AS momento,
  (SELECT count(*) FROM public.planes_entrenamiento WHERE profesor_id IS NULL AND tipo = 'PLANTILLA') AS plantillas_base,
  (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) FROM (
     SELECT p.id, p.nombre, p.estado, d.id AS dia, d.nombre AS dia_nombre, e.id AS eer, e.series, e.repeticiones, e.ejercicio_id
     FROM public.planes_entrenamiento p
     LEFT JOIN public.dias_rutina d ON d.plan_id = p.id
     LEFT JOIN public.ejercicios_en_rutina e ON e.dia_id = d.id
     WHERE p.profesor_id IS NULL AND p.tipo = 'PLANTILLA') t) AS plantillas_md5,
  (SELECT count(*) FROM public.ejercicios WHERE creado_por IS NULL) AS catalogo,
  (SELECT md5(coalesce(string_agg(id::text || nombre, '|' ORDER BY id), '')) FROM public.ejercicios WHERE creado_por IS NULL) AS catalogo_md5;

-- ---------------------------------------------------------------------------
-- 1) Personas: email del respaldo -> perfil del destino
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE rr_dst ON COMMIT DROP AS
SELECT lower(btrim(coalesce(p.email, u.email))) AS email,
       count(*) AS coincidencias,
       (array_agg(p.id))[1] AS id,
       (array_agg(p.rol::text))[1] AS rol,
       (array_agg(p.profesor_asignado_id))[1] AS profesor_asignado_id
FROM public.perfiles p
LEFT JOIN auth.users u ON u.id = p.id
WHERE nullif(btrim(coalesce(p.email, u.email)), '') IS NOT NULL
GROUP BY 1;

CREATE TEMP TABLE rr_persona ON COMMIT DROP AS
SELECT (s.fila->>'id')::uuid AS old_id,
       lower(btrim(s.fila->>'email')) AS email,
       CASE WHEN d.coincidencias = 1 THEN d.id END AS new_id,
       d.rol AS rol_dst,
       d.profesor_asignado_id,
       CASE
         WHEN nullif(btrim(s.fila->>'email'), '') IS NULL THEN '(sin email, ' || left(s.fila->>'id', 8) || ')'
         ELSE left(split_part(lower(btrim(s.fila->>'email')), '@', 1), 2) || '***@' || split_part(lower(btrim(s.fila->>'email')), '@', 2)
       END AS email_mask
FROM rr_src s
LEFT JOIN rr_dst d ON d.email = lower(btrim(s.fila->>'email'))
WHERE s.tabla = 'perfiles';

-- ---------------------------------------------------------------------------
-- 2) Rutinas: decisión por plan
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE rr_plan ON COMMIT DROP AS
SELECT (s.fila->>'id')::uuid AS old_id,
       md5('gozs-1482:planes_entrenamiento:' || (s.fila->>'id'))::uuid AS new_id,
       s.fila,
       (s.fila->>'profesor_id')::uuid AS profesor_old,
       (s.fila->>'alumno_id')::uuid AS alumno_old,
       (s.fila->>'plan_origen_id')::uuid AS plan_origen_old,
       pc.email AS profesor_email,
       coalesce(pc.email_mask, '(entrenador ' || left(s.fila->>'profesor_id', 8) || ' sin perfil)') AS profesor_mask,
       pc.new_id AS profesor_new,
       pc.rol_dst AS profesor_rol,
       coalesce(pa.email_mask, '(alumno ' || left(s.fila->>'alumno_id', 8) || ' sin perfil)') AS alumno_mask,
       pa.new_id AS alumno_new,
       pa.profesor_asignado_id AS alumno_profesor_dst,
       NULL::text AS decision,
       NULL::text AS estado_dst,
       NULL::uuid AS plan_origen_new
FROM rr_src s
LEFT JOIN rr_persona pc ON pc.old_id = (s.fila->>'profesor_id')::uuid
LEFT JOIN rr_persona pa ON pa.old_id = (s.fila->>'alumno_id')::uuid
WHERE s.tabla = 'planes_entrenamiento';

UPDATE rr_plan SET decision = CASE
  WHEN profesor_old IS NULL THEN 'sin_entrenador'
  WHEN EXISTS (SELECT 1 FROM rr_entrenadores)
       AND coalesce(profesor_email, '') NOT IN (SELECT lower(btrim(email)) FROM rr_entrenadores) THEN 'fuera_de_alcance'
  WHEN profesor_new IS NULL OR profesor_rol NOT IN ('ENTRENADOR', 'ADMIN') THEN 'entrenador_sin_cuenta'
  WHEN alumno_old IS NOT NULL AND alumno_new IS NULL THEN 'plantilla_alumno_sin_cuenta'
  ELSE 'restaurar'
END;

-- Alumno sin cuenta en el destino: la rutina no se pierde, entra como plantilla del entrenador.
-- BORRADOR (no ACTIVO): la biblioteca de Studio la muestra en «Mis plantillas»; INACTIVO la mandaría
-- a Archivadas.
UPDATE rr_plan SET fila = fila || jsonb_build_object('tipo', 'PLANTILLA', 'estado', 'BORRADOR'),
                   alumno_new = NULL,
                   decision = 'restaurar'
WHERE decision = 'plantilla_alumno_sin_cuenta';
ALTER TABLE rr_plan ADD COLUMN como_plantilla boolean NOT NULL DEFAULT false;
UPDATE rr_plan SET como_plantilla = true WHERE decision = 'restaurar' AND alumno_old IS NOT NULL AND alumno_new IS NULL;

-- uq_planes_un_activo_por_alumno: si el alumno ya tiene otra rutina ACTIVA en el destino, la
-- restaurada entra INACTIVA (el entrenador la activa desde Studio) y se reporta.
UPDATE rr_plan r SET estado_dst = CASE
  WHEN r.fila->>'estado' = 'ACTIVO' AND r.alumno_new IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.planes_entrenamiento p
    WHERE p.alumno_id = r.alumno_new AND p.estado = 'ACTIVO' AND p.id <> r.new_id) THEN 'INACTIVO'
  ELSE r.fila->>'estado'
END
WHERE r.decision = 'restaurar';

UPDATE rr_plan r SET plan_origen_new = coalesce(
  (SELECT o.new_id FROM rr_plan o WHERE o.old_id = r.plan_origen_old AND o.decision = 'restaurar'),
  (SELECT p.id FROM public.planes_entrenamiento p WHERE p.id = r.plan_origen_old))
WHERE r.decision = 'restaurar' AND r.plan_origen_old IS NOT NULL;

CREATE TEMP TABLE rr_dia ON COMMIT DROP AS
SELECT (s.fila->>'id')::uuid AS old_id,
       md5('gozs-1482:dias_rutina:' || (s.fila->>'id'))::uuid AS new_id,
       s.fila,
       p.new_id AS plan_new,
       p.profesor_new
FROM rr_src s
JOIN rr_plan p ON p.old_id = (s.fila->>'plan_id')::uuid AND p.decision = 'restaurar'
WHERE s.tabla = 'dias_rutina';

CREATE TEMP TABLE rr_eer ON COMMIT DROP AS
SELECT (s.fila->>'id')::uuid AS old_id,
       md5('gozs-1482:ejercicios_en_rutina:' || (s.fila->>'id'))::uuid AS new_id,
       s.fila,
       d.new_id AS dia_new,
       d.profesor_new,
       (s.fila->>'ejercicio_id')::uuid AS ejercicio_old
FROM rr_src s
JOIN rr_dia d ON d.old_id = (s.fila->>'dia_id')::uuid
WHERE s.tabla = 'ejercicios_en_rutina';

-- ---------------------------------------------------------------------------
-- 3) Ejercicios usados por las rutinas a restaurar
-- ---------------------------------------------------------------------------
CREATE TEMP TABLE rr_ej ON COMMIT DROP AS
SELECT DISTINCT ON (e.ejercicio_old)
       e.ejercicio_old AS old_id,
       s.fila,
       (SELECT pc.new_id FROM rr_persona pc
         WHERE pc.old_id = (s.fila->>'creado_por')::uuid AND pc.rol_dst IN ('ENTRENADOR', 'ADMIN')) AS creador_new,
       e.profesor_new AS primer_profesor,
       NULL::uuid AS new_id,
       NULL::text AS via
FROM rr_eer e
LEFT JOIN rr_src s ON s.tabla = 'ejercicios' AND (s.fila->>'id')::uuid = e.ejercicio_old
ORDER BY e.ejercicio_old, e.old_id;

UPDATE rr_ej r SET new_id = d.id, via = 'id'
FROM public.ejercicios d WHERE d.id = r.old_id;

-- Por código y por nombre solo valen el catálogo o los ejercicios del mismo entrenador: uno propio
-- de otro entrenador no lo vería el alumno por RLS. Con varios candidatos, catálogo primero y
-- después el menor id (determinista).
UPDATE rr_ej r SET new_id = (
    SELECT d.id FROM public.ejercicios d
    WHERE d.codigo = r.fila->>'codigo' AND (d.creado_por IS NULL OR d.creado_por = r.primer_profesor)
    ORDER BY (d.creado_por IS NULL) DESC, d.id LIMIT 1),
  via = 'codigo'
WHERE r.new_id IS NULL AND nullif(btrim(r.fila->>'codigo'), '') IS NOT NULL;
UPDATE rr_ej SET via = NULL WHERE new_id IS NULL;

UPDATE rr_ej r SET new_id = (
    SELECT d.id FROM public.ejercicios d
    WHERE lower(btrim(d.nombre)) = lower(btrim(r.fila->>'nombre')) AND (d.creado_por IS NULL OR d.creado_por = r.primer_profesor)
    ORDER BY (d.creado_por IS NULL) DESC, d.id LIMIT 1),
  via = 'nombre'
WHERE r.new_id IS NULL AND r.fila IS NOT NULL;
UPDATE rr_ej SET via = NULL WHERE new_id IS NULL;

UPDATE rr_ej SET new_id = md5('gozs-1482:ejercicios:' || old_id::text)::uuid, via = 'recreado'
WHERE new_id IS NULL AND fila IS NOT NULL;

-- nombre y codigo son UNIQUE en todo el catálogo: si los usa un ejercicio de otro entrenador, el
-- recreado lleva « (restaurado)» y queda sin código. Se excluye el propio id (segunda corrida).
UPDATE rr_ej r SET fila = r.fila || jsonb_build_object('nombre', (r.fila->>'nombre') || ' (restaurado)')
WHERE r.via = 'recreado' AND EXISTS (
  SELECT 1 FROM public.ejercicios d WHERE d.nombre = r.fila->>'nombre' AND d.id <> r.new_id);
UPDATE rr_ej r SET fila = r.fila || jsonb_build_object('codigo', NULL)
WHERE r.via = 'recreado' AND EXISTS (
  SELECT 1 FROM public.ejercicios d WHERE d.codigo = r.fila->>'codigo' AND d.id <> r.new_id);

-- Un ejercicio que no está ni en el respaldo ni en el destino deja sus filas sin restaurar.
UPDATE rr_ej SET via = 'faltante' WHERE new_id IS NULL;

-- ---------------------------------------------------------------------------
-- 4) Reporte previo (lo que se insertaría)
-- ---------------------------------------------------------------------------
INSERT INTO rr_reporte
SELECT 10, 'destino', format('plantillas base: %s · catálogo (creado_por NULL): %s', plantillas_base, catalogo)
FROM rr_huella;

INSERT INTO rr_reporte
SELECT 20, 'rutinas por entrenador',
       format('%s: %s a restaurar (%s plantillas, %s de alumno, %s como plantilla por alumno sin cuenta)', profesor_mask, count(*),
              count(*) FILTER (WHERE alumno_old IS NULL), count(*) FILTER (WHERE alumno_new IS NOT NULL), count(*) FILTER (WHERE como_plantilla))
FROM rr_plan WHERE decision = 'restaurar' GROUP BY profesor_mask;

INSERT INTO rr_reporte
SELECT 21, 'rutinas omitidas', format('%s: %s rutinas · %s', profesor_mask, count(*), decision)
FROM rr_plan WHERE decision NOT IN ('restaurar', 'sin_entrenador')
GROUP BY profesor_mask, decision;

INSERT INTO rr_reporte
SELECT 22, 'rutinas omitidas', format('sin entrenador (plantillas base u huérfanas): %s', count(*))
FROM rr_plan WHERE decision = 'sin_entrenador' HAVING count(*) > 0;

INSERT INTO rr_reporte
SELECT 30, 'alumnos encontrados', format('%s: %s rutinas', alumno_mask, count(*))
FROM rr_plan WHERE decision = 'restaurar' AND alumno_old IS NOT NULL GROUP BY alumno_mask;

INSERT INTO rr_reporte
SELECT 31, 'alumnos sin cuenta con ese email', format('%s: %s rutinas restauradas como plantilla (alumno %s sin cuenta)', alumno_mask, count(*), alumno_mask)
FROM rr_plan WHERE como_plantilla GROUP BY alumno_mask;

-- Nombres reales tal como figuran en el respaldo (para cotejar con la lista de Gonzalo).
INSERT INTO rr_reporte
SELECT 25, 'rutinas a restaurar', format('«%s» · %s', fila->>'nombre',
       CASE WHEN como_plantilla THEN 'restaurada como plantilla (alumno ' || alumno_mask || ' sin cuenta)'
            WHEN alumno_old IS NULL THEN 'plantilla'
            ELSE 'asignada a ' || alumno_mask END)
FROM rr_plan WHERE decision = 'restaurar';

INSERT INTO rr_reporte
SELECT 32, 'aviso', format('%s: su entrenador asignado en el destino no es el autor de la rutina', alumno_mask)
FROM rr_plan
WHERE decision = 'restaurar' AND alumno_new IS NOT NULL AND alumno_profesor_dst IS DISTINCT FROM profesor_new
GROUP BY alumno_mask;

INSERT INTO rr_reporte
SELECT 33, 'aviso', format('%s: ya tiene una rutina ACTIVA en el destino; la restaurada entra INACTIVA', alumno_mask)
FROM rr_plan WHERE decision = 'restaurar' AND fila->>'estado' = 'ACTIVO' AND estado_dst = 'INACTIVO';

-- Detalle por rutina, tal como está en el respaldo, para que el entrenador confirme antes del OK.
-- En ejercicios_en_rutina no hay columna de carga en kg: la intensidad se prescribe con
-- rpe_objetivo (RPE / %1RM en texto) y tempo; el peso real vive en el historial de series.
INSERT INTO rr_reporte (orden, seccion, detalle, clave)
SELECT 26, 'detalle de rutina',
       format('«%s» → %s', p.fila->>'nombre',
              CASE WHEN p.como_plantilla THEN 'plantilla de ' || p.profesor_mask || ' (alumno ' || p.alumno_mask || ' sin cuenta)'
                   WHEN p.alumno_old IS NULL THEN 'plantilla de ' || p.profesor_mask
                   ELSE 'asignada a ' || p.alumno_mask || ' por ' || p.profesor_mask END),
       lower(p.fila->>'nombre') || '|' || p.new_id::text
FROM rr_plan p WHERE p.decision = 'restaurar';

INSERT INTO rr_reporte (orden, seccion, detalle, clave)
SELECT 26, 'detalle de rutina',
       format('  Día %s · %s', d.fila->>'orden', d.fila->>'nombre'),
       lower(p.fila->>'nombre') || '|' || p.new_id::text || '|' || lpad(d.fila->>'orden', 6, '0') || '|' || d.new_id::text
FROM rr_dia d JOIN rr_plan p ON p.new_id = d.plan_new;

INSERT INTO rr_reporte (orden, seccion, detalle, clave)
SELECT 26, 'detalle de rutina',
       concat_ws(' · ',
         format('    %s. %s', e.fila->>'orden', coalesce(j.fila->>'nombre', '(ejercicio ' || e.ejercicio_old::text || ')')),
         CASE WHEN (e.fila->>'es_superserie')::boolean THEN 'superserie ' || coalesce(e.fila->>'grupo_superserie', '?') END,
         'series ' || (e.fila->>'series'),
         CASE WHEN e.fila->>'tipo_medicion' = 'TIEMPO' AND e.fila->>'tiempo_objetivo_segundos' IS NOT NULL
              THEN 'tiempo ' || (e.fila->>'tiempo_objetivo_segundos') || ' s'
              ELSE 'repeticiones ' || (e.fila->>'repeticiones') END,
         'rpe_objetivo ' || nullif(e.fila->>'rpe_objetivo', ''),
         -- tempo tiene valor por defecto: solo cuenta si tempo_activo.
         CASE WHEN (e.fila->>'tempo_activo')::boolean THEN 'tempo ' || nullif(e.fila->>'tempo', '') END,
         CASE WHEN coalesce(e.fila->>'tipo_serie', 'NORMAL') <> 'NORMAL' THEN 'tipo_serie ' || (e.fila->>'tipo_serie') END,
         CASE WHEN (e.fila->>'es_unilateral')::boolean THEN 'unilateral' END,
         'descanso ' || (e.fila->>'descanso_segundos') || ' s',
         'notas: ' || nullif(e.fila->>'notas', '')),
       lower(p.fila->>'nombre') || '|' || p.new_id::text || '|' || lpad(d.fila->>'orden', 6, '0') || '|' || d.new_id::text
         || '|' || lpad(e.fila->>'orden', 6, '0') || '|' || e.new_id::text
FROM rr_eer e
JOIN rr_dia d ON d.new_id = e.dia_new
JOIN rr_plan p ON p.new_id = d.plan_new
LEFT JOIN rr_src j ON j.tabla = 'ejercicios' AND (j.fila->>'id')::uuid = e.ejercicio_old;

INSERT INTO rr_reporte
SELECT 40, 'ejercicios', format('mapeados por %s: %s', via, count(*))
FROM rr_ej WHERE via IN ('id', 'codigo', 'nombre') GROUP BY via;

INSERT INTO rr_reporte
SELECT 41, 'ejercicios no mapeados (se recrean como ejercicio del entrenador)', coalesce(fila->>'nombre', old_id::text)
FROM rr_ej WHERE via = 'recreado';

INSERT INTO rr_reporte
SELECT 42, 'ejercicios faltantes (sus filas no se restauran)', format('%s (%s filas)', r.old_id, count(*))
FROM rr_ej r JOIN rr_eer e ON e.ejercicio_old = r.old_id
WHERE r.via = 'faltante' GROUP BY r.old_id;

INSERT INTO rr_reporte
SELECT 50, 'historial en el respaldo (fuera de alcance)', format('%s: %s filas', tabla, n)
FROM rr_historial;

INSERT INTO rr_reporte
SELECT 51, 'historial en el respaldo (fuera de alcance)',
       format('registro_sesiones de alumnos encontrados: %s', coalesce(sum(h.n), 0))
FROM rr_sesiones_alumno h
WHERE h.alumno_id IN (SELECT alumno_old FROM rr_plan WHERE decision = 'restaurar' AND alumno_old IS NOT NULL);

-- ---------------------------------------------------------------------------
-- 5) Inserción (idempotente)
-- ---------------------------------------------------------------------------
WITH ins AS (
  INSERT INTO public.ejercicios
  SELECT (jsonb_populate_record(NULL::public.ejercicios, r.fila || jsonb_build_object(
            'id', r.new_id,
            'creado_por', coalesce(r.creador_new, r.primer_profesor),
            'updated_at', now()))).*
  FROM rr_ej r
  WHERE r.via = 'recreado'
  ON CONFLICT (id) DO NOTHING
  RETURNING 1)
INSERT INTO rr_reporte SELECT 60, 'filas insertadas', format('ejercicios: %s', count(*)) FROM ins;

WITH ins AS (
  INSERT INTO public.planes_entrenamiento
  SELECT (jsonb_populate_record(NULL::public.planes_entrenamiento, r.fila || jsonb_build_object(
            'id', r.new_id,
            'profesor_id', r.profesor_new,
            'alumno_id', r.alumno_new,
            'estado', r.estado_dst,
            'plan_origen_id', r.plan_origen_new,
            'updated_at', now()))).*
  FROM rr_plan r
  WHERE r.decision = 'restaurar'
  ON CONFLICT (id) DO NOTHING
  RETURNING 1)
INSERT INTO rr_reporte SELECT 61, 'filas insertadas', format('planes_entrenamiento: %s', count(*)) FROM ins;

WITH ins AS (
  INSERT INTO public.dias_rutina
  -- GOZS-1711: un respaldo anterior a la columna no trae `repetible` (NOT NULL).
  SELECT (jsonb_populate_record(NULL::public.dias_rutina, '{"repetible": false}'::jsonb || d.fila || jsonb_build_object(
            'id', d.new_id,
            'plan_id', d.plan_new,
            'updated_at', now()))).*
  FROM rr_dia d
  ON CONFLICT (id) DO NOTHING
  RETURNING 1)
INSERT INTO rr_reporte SELECT 62, 'filas insertadas', format('dias_rutina: %s', count(*)) FROM ins;

WITH ins AS (
  INSERT INTO public.ejercicios_en_rutina
  SELECT (jsonb_populate_record(NULL::public.ejercicios_en_rutina, e.fila || jsonb_build_object(
            'id', e.new_id,
            'dia_id', e.dia_new,
            'ejercicio_id', j.new_id,
            'updated_at', now()))).*
  FROM rr_eer e
  JOIN rr_ej j ON j.old_id = e.ejercicio_old AND j.new_id IS NOT NULL
  ON CONFLICT (id) DO NOTHING
  RETURNING 1)
INSERT INTO rr_reporte SELECT 63, 'filas insertadas', format('ejercicios_en_rutina: %s', count(*)) FROM ins;

WITH ins AS (
  INSERT INTO public.planes_compartidos
  SELECT (jsonb_populate_record(NULL::public.planes_compartidos, s.fila || jsonb_build_object(
            'id', md5('gozs-1482:planes_compartidos:' || (s.fila->>'id'))::uuid,
            'plan_id', p.new_id,
            'profesor_id', pr.new_id,
            'compartido_por', cp.new_id))).*
  FROM rr_src s
  JOIN rr_plan p ON p.old_id = (s.fila->>'plan_id')::uuid AND p.decision = 'restaurar'
  JOIN rr_persona pr ON pr.old_id = (s.fila->>'profesor_id')::uuid AND pr.new_id IS NOT NULL AND pr.rol_dst IN ('ENTRENADOR', 'ADMIN')
  JOIN rr_persona cp ON cp.old_id = (s.fila->>'compartido_por')::uuid AND cp.new_id IS NOT NULL
  WHERE s.tabla = 'planes_compartidos'
  ON CONFLICT DO NOTHING
  RETURNING 1)
INSERT INTO rr_reporte SELECT 64, 'filas insertadas', format('planes_compartidos: %s', count(*)) FROM ins;

-- ---------------------------------------------------------------------------
-- 6) Plantillas base y catálogo intactos
-- ---------------------------------------------------------------------------
INSERT INTO rr_reporte
SELECT 70, 'control',
       format('plantillas base intactas: %s · catálogo intacto: %s',
              CASE WHEN a.plantillas_base = d.plantillas_base AND a.plantillas_md5 = d.plantillas_md5 THEN 'sí' ELSE 'NO' END,
              CASE WHEN a.catalogo = d.catalogo AND a.catalogo_md5 = d.catalogo_md5 THEN 'sí' ELSE 'NO' END)
FROM rr_huella a,
LATERAL (
  SELECT
    (SELECT count(*) FROM public.planes_entrenamiento WHERE profesor_id IS NULL AND tipo = 'PLANTILLA') AS plantillas_base,
    (SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) FROM (
       SELECT p.id, p.nombre, p.estado, dd.id AS dia, dd.nombre AS dia_nombre, e.id AS eer, e.series, e.repeticiones, e.ejercicio_id
       FROM public.planes_entrenamiento p
       LEFT JOIN public.dias_rutina dd ON dd.plan_id = p.id
       LEFT JOIN public.ejercicios_en_rutina e ON e.dia_id = dd.id
       WHERE p.profesor_id IS NULL AND p.tipo = 'PLANTILLA') t) AS plantillas_md5,
    (SELECT count(*) FROM public.ejercicios WHERE creado_por IS NULL) AS catalogo,
    (SELECT md5(coalesce(string_agg(id::text || nombre, '|' ORDER BY id), '')) FROM public.ejercicios WHERE creado_por IS NULL) AS catalogo_md5
) d;
