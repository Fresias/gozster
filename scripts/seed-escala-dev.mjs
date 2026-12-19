#!/usr/bin/env node
// ============================================================================
// GOZS · Datos de prueba de escala en gozster-dev, reversibles (GOZS-1679)
//
//   node scripts/seed-escala-dev.mjs [--execute] [--alumnos 200] [--sesiones 12]
//   node scripts/seed-escala-dev.mjs --reset [--execute]
//   (ambos aceptan --project-ref <ref>; por defecto SUPABASE_PROJECT_REF)
//
// Variables: SUPABASE_PROJECT_REF y SUPABASE_ACCESS_TOKEN (Management API, SQL).
//
// - NO es una migración: no viaja a producción. Solo corre contra gozster-dev;
//   cualquier otro ref aborta antes de construir una URL o una consulta.
// - Sin --execute es dry-run: informa el plan (siembra) o las filas a borrar
//   (reset) sin escribir nada.
// - Marca: todo usuario sembrado tiene email `seed-escala-*@seed-escala.invalid`
//   (un coach y N alumnos) y los ejercicios, planes y pagos llevan el prefijo
//   `seed-escala-`. El resto de las filas cuelga por FK de esos usuarios.
// - Los usuarios se crean y se borran por SQL en auth.users (sin contraseña: no
//   pueden iniciar sesión). El trigger handle_new_user crea su perfil.
// - Siembra: si ya hay usuarios seed-escala-*, aborta (correr --reset antes).
// - Reset: borra solo lo marcado y su cierre por FK CASCADE/RESTRICT/NO ACTION
//   (leído de pg_constraint en cada corrida), en orden topológico. Aborta sin
//   borrar si el plan alcanza una tabla protegida, cuelga de datos ajenos o
//   dejaría en NULL una referencia de una fila no marcada.
// - Para medir: el resumen de la siembra trae el id del coach y de un alumno.
//   Todo resultado tomado sobre estos datos se anota `medido-dev-sembrado`.
// ============================================================================

import { pathToFileURL } from "node:url";
import { PROYECTO_DEV, PROYECTO_PRODUCCION, TABLAS_PROTEGIDAS } from "./reset-dogfood-dev.mjs";

export { PROYECTO_DEV, PROYECTO_PRODUCCION };

export const MARCA = "seed-escala-";
export const ETIQUETA_MEDICION = "medido-dev-sembrado";
export const LIMITES = { alumnos: [1, 2000], sesiones: [0, 100] };

export function validarProyecto(ref) {
  if (ref === PROYECTO_PRODUCCION) {
    throw new Error(`seed-escala: ${ref} es PRODUCCIÓN; este script solo corre contra ${PROYECTO_DEV}.`);
  }
  if (ref !== PROYECTO_DEV) {
    throw new Error(`seed-escala: proyecto no permitido (${JSON.stringify(ref ?? null)}); solo ${PROYECTO_DEV}.`);
  }
  return ref;
}

/** Entero dentro de LIMITES[nombre]; un valor vacío o no numérico no es 0. */
export function validarEntero(nombre, valor) {
  const [min, max] = LIMITES[nombre];
  const texto = String(valor ?? "").trim();
  if (!/^\d+$/.test(texto) || Number(texto) < min || Number(texto) > max) {
    throw new Error(`seed-escala: --${nombre} debe ser un entero entre ${min} y ${max} (recibido ${JSON.stringify(valor ?? null)}).`);
  }
  return Number(texto);
}

const literal = (texto) => `'${String(texto).replaceAll("'", "''")}'`;

// Forma fija por alumno: 3 días × 4 ejercicios, 3 series por ejercicio, 6 meses de cobros.
const FUNCION_SIEMBRA = String.raw`
CREATE OR REPLACE FUNCTION pg_temp.seed_escala_dev(p_alumnos int, p_sesiones int, p_ejecutar boolean)
RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE
  v_existentes int;
  v_coach uuid := gen_random_uuid();
  v_mes date := date_trunc('month', current_date)::date;
  v_col text;
  v_plan jsonb;
  v_muestra uuid;
BEGIN
  SELECT count(*) INTO v_existentes FROM auth.users WHERE lower(email) LIKE 'seed-escala-%';
  v_plan := jsonb_build_object(
    'auth.users', p_alumnos + 1,
    'public.perfiles', p_alumnos + 1,
    'public.ejercicios', 12,
    'public.alumno_actividades', p_alumnos,
    'public.contrataciones', p_alumnos,
    'public.cobros', p_alumnos * 6,
    'public.pagos', p_alumnos * 5 - p_alumnos / 5,
    'public.planes_entrenamiento', p_alumnos,
    'public.dias_rutina', p_alumnos * 3,
    'public.ejercicios_en_rutina', p_alumnos * 12,
    'public.registro_sesiones', p_alumnos * p_sesiones,
    'public.registro_series', p_alumnos * p_sesiones * 12);
  IF NOT p_ejecutar THEN
    RETURN jsonb_build_object('modo', 'siembra', 'ejecutado', false, 'ya_sembrados', v_existentes, 'plan', v_plan);
  END IF;
  IF v_existentes > 0 THEN
    RAISE EXCEPTION 'seed-escala: ya hay % usuario(s) seed-escala-*; corré --reset --execute antes de volver a sembrar', v_existentes;
  END IF;

  DROP TABLE IF EXISTS pg_temp._se_alumnos, pg_temp._se_ej, pg_temp._se_contr, pg_temp._se_cobros,
    pg_temp._se_planes, pg_temp._se_dias, pg_temp._se_eer, pg_temp._se_ses;
  CREATE TEMP TABLE _se_alumnos AS
    SELECT gen_random_uuid() AS id, i, 'seed-escala-alumno-' || lpad(i::text, 4, '0') AS nombre
      FROM generate_series(1, p_alumnos) i;

  -- Usuarios (coach + alumnos). Sin contraseña: no pueden iniciar sesión.
  INSERT INTO auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000'::uuid, 'authenticated', 'authenticated',
         u.nombre || '@seed-escala.invalid', '', now(),
         jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'), 'rol', u.rol),
         jsonb_build_object('nombre_completo', u.nombre), now(), now()
    FROM (SELECT v_coach AS id, 'seed-escala-coach' AS nombre, 'ENTRENADOR' AS rol
          UNION ALL SELECT id, nombre, 'ALUMNO' FROM _se_alumnos) u;
  -- GoTrue no tolera NULL en estas columnas de texto (si existen en esta versión de Auth).
  FOR v_col IN SELECT column_name FROM information_schema.columns
                WHERE table_schema = 'auth' AND table_name = 'users'
                  AND data_type IN ('text', 'character varying')
                  AND column_name IN ('confirmation_token', 'recovery_token', 'email_change_token_new',
                                      'email_change_token_current', 'email_change', 'phone_change',
                                      'phone_change_token', 'reauthentication_token') LOOP
    EXECUTE format('UPDATE auth.users SET %I = '''' WHERE lower(email) LIKE ''seed-escala-%%'' AND %I IS NULL', v_col, v_col);
  END LOOP;

  -- Perfiles: los crea handle_new_user; el upsert cubre un entorno sin ese trigger.
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id)
  SELECT v_coach, 'seed-escala-coach@seed-escala.invalid', 'seed-escala-coach', 'ENTRENADOR'::public.rol_usuario, 'ACTIVA'::public.estado_membresia, NULL::uuid
  UNION ALL
  SELECT id, nombre || '@seed-escala.invalid', nombre, 'ALUMNO'::public.rol_usuario, 'ACTIVA'::public.estado_membresia, v_coach FROM _se_alumnos
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  CREATE TEMP TABLE _se_ej AS
    SELECT gen_random_uuid() AS id, k FROM generate_series(1, 12) k;
  INSERT INTO public.ejercicios (id, nombre, creado_por)
  SELECT id, 'seed-escala-ej-' || lpad(k::text, 2, '0'), v_coach FROM _se_ej;

  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana)
  SELECT id, 'RUTINAS', 3 FROM _se_alumnos;

  -- Finanzas: contratación vigente, 6 cobros mensuales; el del mes está pendiente
  -- y uno de cada cinco alumnos tiene vencido el anterior. Pagos de los cobrados.
  CREATE TEMP TABLE _se_contr AS SELECT gen_random_uuid() AS id, a.id AS alumno_id, a.i FROM _se_alumnos a;
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin,
                                     actividad, precio_pactado)
  SELECT id, alumno_id, 'PRESENCIAL', 'VIGENTE', 10, (v_mes - interval '5 months')::date,
         (v_mes + interval '2 months' - interval '1 day')::date, 'RUTINAS', 30000
    FROM _se_contr;
  CREATE TEMP TABLE _se_cobros AS
    SELECT gen_random_uuid() AS id, c.id AS contratacion_id, c.alumno_id, c.i, m,
           (v_mes - make_interval(months => m))::date AS periodo,
           CASE WHEN m = 0 THEN 'PENDIENTE' WHEN m = 1 AND c.i % 5 = 0 THEN 'VENCIDO' ELSE 'PAGADO' END AS estado
      FROM _se_contr c CROSS JOIN generate_series(0, 5) m;
  INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
  SELECT id, contratacion_id, alumno_id, periodo, 30000, periodo + 9, estado FROM _se_cobros;
  INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key,
                            confirmado_por, confirmado_at)
  SELECT contratacion_id, alumno_id, id, 30000, CASE WHEN i % 2 = 0 THEN 'TRANSFERENCIA' ELSE 'EFECTIVO' END,
         'CONFIRMADO', 'seed-escala-pago-' || id, v_coach, periodo + 5 + make_interval(mins => i)
    FROM _se_cobros WHERE estado = 'PAGADO';

  -- Entrenamiento: un plan por alumno con 3 días de 4 ejercicios cada uno.
  CREATE TEMP TABLE _se_planes AS SELECT gen_random_uuid() AS id, a.id AS alumno_id, a.i, a.nombre FROM _se_alumnos a;
  INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id, tipo, fecha_inicio)
  SELECT id, 'seed-escala-plan-' || lpad(i::text, 4, '0'), alumno_id, v_coach, 'DE_ALUMNO', now() - interval '6 months'
    FROM _se_planes;
  CREATE TEMP TABLE _se_dias AS
    SELECT gen_random_uuid() AS id, p.id AS plan_id, p.alumno_id, p.i, d FROM _se_planes p CROSS JOIN generate_series(1, 3) d;
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden)
  SELECT id, plan_id, 'Día ' || chr(64 + d), d FROM _se_dias;
  CREATE TEMP TABLE _se_eer AS
    SELECT d.id AS dia_id, e.id AS ejercicio_id, g.k AS orden
      FROM _se_dias d CROSS JOIN generate_series(1, 4) AS g(k) JOIN _se_ej e ON e.k = (d.d - 1) * 4 + g.k;
  INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones)
  SELECT dia_id, ejercicio_id, orden, 3, '10' FROM _se_eer;

  -- Historial: p_sesiones completadas por alumno (una cada 2 días), 3 series por ejercicio.
  CREATE TEMP TABLE _se_ses AS
    SELECT gen_random_uuid() AS id, d.alumno_id, d.id AS dia_id, d.i, s,
           now() - make_interval(days => 2 * s, mins => d.i) AS fecha
      FROM _se_dias d CROSS JOIN generate_series(1, p_sesiones) s
     WHERE d.d = (s - 1) % 3 + 1;
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha, duracion_minutos, estado, finalizada_at)
  SELECT id, alumno_id, dia_id, fecha, 60, 'COMPLETADA', fecha + interval '60 minutes' FROM _se_ses;
  INSERT INTO public.registro_series (sesion_id, alumno_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada)
  SELECT s.id, s.alumno_id, e.ejercicio_id, n, 20 + (s.i % 10) * 5 + (p_sesiones - s.s) * 0.5, 10, 8, true
    FROM _se_ses s JOIN _se_eer e ON e.dia_id = s.dia_id CROSS JOIN generate_series(1, 3) n;

  SELECT id INTO v_muestra FROM _se_alumnos WHERE i = 1;
  RETURN jsonb_build_object('modo', 'siembra', 'ejecutado', true, 'ya_sembrados', 0, 'plan', v_plan,
                            'coach_id', v_coach, 'alumno_muestra_id', v_muestra);
END
$fn$;
`;

const FUNCION_RESET = String.raw`
CREATE OR REPLACE FUNCTION pg_temp.seed_escala_reset(p_ejecutar boolean, p_protegidas text[])
RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE
  v_protegidas regclass[] := p_protegidas::regclass[];
  v_perfiles regclass := 'public.perfiles'::regclass;
  v_auth regclass := 'auth.users'::regclass;
  v_fk record;
  v_n bigint;
  v_cambios boolean;
  v_tabla regclass;
  v_tablas jsonb;
  v_restantes int;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE contype = 'f' AND connamespace = 'public'::regnamespace AND cardinality(conkey) <> 1) THEN
    RAISE EXCEPTION 'seed-escala: hay FK multicolumna en public; el script no las contempla';
  END IF;

  DROP TABLE IF EXISTS pg_temp._se_fks, pg_temp._se_set, pg_temp._se_hechas;
  CREATE TEMP TABLE _se_fks AS
    SELECT c.conrelid::regclass AS hijo, a.attname::text AS col,
           c.confrelid::regclass AS padre, pa.attname::text AS pcol, c.confdeltype AS accion
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace;
  CREATE TEMP TABLE _se_set (tabla regclass, id text, PRIMARY KEY (tabla, id));
  CREATE TEMP TABLE _se_hechas (tabla regclass PRIMARY KEY);

  -- Semillas: usuarios y ejercicios marcados.
  INSERT INTO _se_set SELECT v_auth, id::text FROM auth.users WHERE lower(email) LIKE 'seed-escala-%';
  INSERT INTO _se_set SELECT 'public.ejercicios'::regclass, id::text FROM public.ejercicios WHERE nombre LIKE 'seed-escala-%';

  -- Cierre transitivo por FK que borran o bloquean.
  LOOP
    v_cambios := false;
    FOR v_fk IN SELECT * FROM _se_fks
                 WHERE accion IN ('c', 'r', 'a') AND padre IN (SELECT DISTINCT tabla FROM _se_set) LOOP
      EXECUTE format(
        'INSERT INTO _se_set SELECT %L::regclass, h.id::text FROM %s h
          WHERE h.%I IN (SELECT p.%I FROM %s p JOIN _se_set s ON s.tabla = %L::regclass AND s.id = p.id::text)
         ON CONFLICT DO NOTHING',
        v_fk.hijo, v_fk.hijo, v_fk.col, v_fk.pcol, v_fk.padre, v_fk.padre);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_cambios := v_cambios OR v_n > 0;
    END LOOP;
    EXIT WHEN NOT v_cambios;
  END LOOP;

  -- Guardas.
  SELECT tabla INTO v_tabla FROM _se_set WHERE tabla = ANY (v_protegidas) LIMIT 1;
  IF v_tabla IS NOT NULL THEN
    RAISE EXCEPTION 'seed-escala: el plan alcanza la tabla protegida %; abortado', v_tabla;
  END IF;
  IF EXISTS (SELECT 1 FROM _se_set s JOIN public.perfiles p ON s.tabla = v_perfiles AND s.id = p.id::text
              WHERE lower(coalesce(p.email, '')) NOT LIKE 'seed-escala-%') THEN
    RAISE EXCEPTION 'seed-escala: el plan alcanza perfiles no marcados; abortado';
  END IF;
  -- Datos ajenos: fila del plan que cuelga por CASCADE de una fila que sobrevive.
  FOR v_fk IN SELECT * FROM _se_fks
               WHERE accion = 'c' AND hijo IN (SELECT DISTINCT tabla FROM _se_set)
                 AND (padre NOT IN (v_perfiles, v_auth) OR col = 'alumno_id') LOOP
    EXECUTE format(
      'SELECT count(*) FROM %s h JOIN _se_set s ON s.tabla = %L::regclass AND s.id = h.id::text
        WHERE h.%I IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM %s p JOIN _se_set sp ON sp.tabla = %L::regclass AND sp.id = p.id::text
                           WHERE p.%I = h.%I)',
      v_fk.hijo, v_fk.hijo, v_fk.col, v_fk.padre, v_fk.padre, v_fk.pcol, v_fk.col)
      INTO v_n;
    IF v_n > 0 THEN
      RAISE EXCEPTION 'seed-escala: % fila(s) de % cuelgan de datos no marcados vía %.%; abortado',
        v_n, v_fk.hijo, v_fk.hijo, v_fk.col;
    END IF;
  END LOOP;
  -- Una fila no marcada que apunta a una marcada por FK SET NULL/DEFAULT cambiaría: aborta.
  FOR v_fk IN SELECT * FROM _se_fks
               WHERE accion IN ('n', 'd') AND padre IN (SELECT DISTINCT tabla FROM _se_set) LOOP
    EXECUTE format(
      'SELECT count(*) FROM %s h
        WHERE h.%I IN (SELECT p.%I FROM %s p JOIN _se_set s ON s.tabla = %L::regclass AND s.id = p.id::text)
          AND NOT EXISTS (SELECT 1 FROM _se_set sh WHERE sh.tabla = %L::regclass AND sh.id = h.id::text)',
      v_fk.hijo, v_fk.col, v_fk.pcol, v_fk.padre, v_fk.padre, v_fk.hijo)
      INTO v_n;
    IF v_n > 0 THEN
      RAISE EXCEPTION 'seed-escala: % fila(s) no marcadas de % referencian datos sembrados vía %.%; abortado',
        v_n, v_fk.hijo, v_fk.hijo, v_fk.col;
    END IF;
  END LOOP;

  -- Auditoría de rutinas: el trigger fn_auditar_cambio_rutina escribe una fila por
  -- alta/baja de plan, día y ejercicio en rutina, sin FK. Se borra por entidad_id.
  SELECT count(*) INTO v_n FROM public.auditoria_cambios a
    JOIN _se_set s ON s.id = a.entidad_id::text AND s.tabla = ('public.' || a.entidad)::regclass
   WHERE a.entidad IN ('planes_entrenamiento', 'dias_rutina', 'ejercicios_en_rutina');

  SELECT coalesce(jsonb_object_agg(ns.nspname || '.' || c.relname, t.n), '{}') INTO v_tablas
    FROM (SELECT tabla, count(*) AS n FROM _se_set GROUP BY tabla) t
    JOIN pg_class c ON c.oid = t.tabla JOIN pg_namespace ns ON ns.oid = c.relnamespace;
  IF v_n > 0 THEN
    v_tablas := v_tablas || jsonb_build_object('public.auditoria_cambios (rutinas sembradas)', v_n);
  END IF;

  IF p_ejecutar THEN
    -- Orden topológico: borra una tabla cuando ninguna otra pendiente la referencia.
    LOOP
      SELECT s.tabla INTO v_tabla FROM (SELECT DISTINCT tabla FROM _se_set) s
       WHERE s.tabla NOT IN (SELECT tabla FROM _se_hechas)
         AND NOT EXISTS (SELECT 1 FROM _se_fks f
                          WHERE f.padre = s.tabla AND f.hijo <> s.tabla
                            AND f.hijo IN (SELECT DISTINCT tabla FROM _se_set)
                            AND f.hijo NOT IN (SELECT tabla FROM _se_hechas))
       ORDER BY (s.tabla = v_auth), s.tabla::text LIMIT 1;
      IF v_tabla IS NULL THEN
        EXIT WHEN NOT EXISTS (SELECT 1 FROM _se_set WHERE tabla NOT IN (SELECT tabla FROM _se_hechas));
        RAISE EXCEPTION 'seed-escala: ciclo de FK entre tablas pendientes; abortado';
      END IF;
      EXECUTE format('DELETE FROM %s WHERE id::text IN (SELECT id FROM _se_set WHERE tabla = %L::regclass)',
                     v_tabla, v_tabla);
      INSERT INTO _se_hechas VALUES (v_tabla);
    END LOOP;
    -- Incluye las filas DELETE que el mismo trigger acaba de escribir.
    DELETE FROM public.auditoria_cambios a USING _se_set s
     WHERE a.entidad IN ('planes_entrenamiento', 'dias_rutina', 'ejercicios_en_rutina')
       AND s.id = a.entidad_id::text AND s.tabla = ('public.' || a.entidad)::regclass;
  END IF;

  SELECT count(*) INTO v_restantes FROM auth.users WHERE lower(email) LIKE 'seed-escala-%';
  RETURN jsonb_build_object('modo', 'reset', 'ejecutado', p_ejecutar, 'tablas', v_tablas,
                            'usuarios_marcados_restantes', v_restantes);
END
$fn$;
`;

/** SQL completo (una sola llamada) de la siembra. */
export function construirSqlSiembra({ alumnos, sesiones, ejecutar }) {
  const n = validarEntero("alumnos", alumnos);
  const s = validarEntero("sesiones", sesiones);
  return `${FUNCION_SIEMBRA}\nSELECT pg_temp.seed_escala_dev(${n}, ${s}, ${ejecutar ? "true" : "false"}) AS resultado;\n`;
}

/** SQL completo (una sola llamada) del reset. */
export function construirSqlReset({ ejecutar }) {
  const protegidas = `ARRAY[${TABLAS_PROTEGIDAS.map(literal).join(", ")}]::text[]`;
  return `${FUNCION_RESET}\nSELECT pg_temp.seed_escala_reset(${ejecutar ? "true" : "false"}, ${protegidas}) AS resultado;\n`;
}

/** Orquesta siembra o reset. `consultarSql(sql)` devuelve el jsonb `resultado`. */
export async function ejecutar({ projectRef, reset = false, ejecutar: escribir = false, alumnos = 200, sesiones = 12, consultarSql }) {
  validarProyecto(projectRef);
  const sql = reset
    ? construirSqlReset({ ejecutar: escribir })
    : construirSqlSiembra({ alumnos, sesiones, ejecutar: escribir });
  return consultarSql(sql);
}

export function parsearArgs(argv, env = {}) {
  const opciones = { reset: false, ejecutar: false, projectRef: env.SUPABASE_PROJECT_REF, alumnos: 200, sesiones: 12 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--execute") opciones.ejecutar = true;
    else if (arg === "--reset") opciones.reset = true;
    else if (arg === "--project-ref") opciones.projectRef = argv[++i];
    else if (arg === "--alumnos") opciones.alumnos = validarEntero("alumnos", argv[++i]);
    else if (arg === "--sesiones") opciones.sesiones = validarEntero("sesiones", argv[++i]);
    else throw new Error(`seed-escala: argumento desconocido ${arg}`);
  }
  return opciones;
}

export function crearClienteSql({ projectRef, accessToken, fetchImpl = fetch }) {
  validarProyecto(projectRef);
  return async function consultarSql(sql) {
    if (!accessToken) throw new Error("seed-escala: falta SUPABASE_ACCESS_TOKEN.");
    const res = await fetchImpl(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: sql }),
    });
    const cuerpo = await res.text();
    if (!res.ok) throw new Error(`seed-escala: Management API ${res.status}: ${cuerpo.slice(0, 500)}`);
    const resultado = JSON.parse(cuerpo)?.[0]?.resultado;
    if (!resultado) throw new Error("seed-escala: respuesta SQL sin resultado.");
    return typeof resultado === "string" ? JSON.parse(resultado) : resultado;
  };
}

function imprimir(r) {
  const modo = r.ejecutado ? "EJECUTADO" : "DRY-RUN (sin cambios; usar --execute para escribir)";
  console.log(`seed-escala ${PROYECTO_DEV} · ${r.modo}: ${modo}`);
  const filas = Object.entries(r.modo === "reset" ? r.tablas : r.plan).sort(([a], [b]) => a.localeCompare(b));
  if (filas.length === 0) console.log("  (sin filas seed-escala-*)");
  for (const [tabla, n] of filas) console.log(`  ${tabla}: ${n}`);
  if (r.modo === "reset") console.log(`  usuarios seed-escala-* restantes: ${r.usuarios_marcados_restantes}`);
  else if (!r.ejecutado) console.log(`  usuarios seed-escala-* ya presentes: ${r.ya_sembrados}`);
  else {
    console.log(`  coach: ${r.coach_id} · alumno de muestra: ${r.alumno_muestra_id}`);
    console.log(`  Anotá toda medición sobre estos datos como \`${ETIQUETA_MEDICION}\`, nunca como \`medido-produccion\`.`);
  }
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opciones = parsearArgs(argv, env);
  validarProyecto(opciones.projectRef);
  const consultarSql = crearClienteSql({ projectRef: opciones.projectRef, accessToken: env.SUPABASE_ACCESS_TOKEN });
  const resultado = await ejecutar({ ...opciones, consultarSql });
  imprimir(resultado);
  return resultado;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
