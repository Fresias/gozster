#!/usr/bin/env node
// ============================================================================
// GOZS · Reset seguro e idempotente de datos dogfood-* en gozster-dev (GOZS-1085, Refs #815)
//
//   node scripts/reset-dogfood-dev.mjs [--execute] [--project-ref <ref>] [--coach-email <email>]
//
// Variables: SUPABASE_PROJECT_REF, SUPABASE_ACCESS_TOKEN (Management API, SQL),
//            DOGFOOD_COACH_EMAIL y, solo con --execute, SUPABASE_SERVICE_ROLE_KEY
//            (Admin API de Auth).
//
// - Solo corre contra el proyecto dev; producción y cualquier otro ref abortan
//   antes de construir una sola URL o consulta.
// - Sin --execute es dry-run: calcula el plan exacto (filas por tabla y alumnos
//   de Auth) sin mutar nada.
// - Alcance por propiedad: alumnos de auth.users con email dogfood-% (excepto el
//   coach), filas que referencian al coach por FK y clases cuyos profesores son
//   todos el coach y sin reservas de alumnos reales; luego el cierre transitivo de
//   todas las FK CASCADE/RESTRICT/NO ACTION, leídas de pg_constraint en cada
//   corrida (una FK nueva queda cubierta sin tocar este script).
// - Aborta sin borrar si el plan alcanza al coach, una tabla protegida o datos
//   ajenos (una fila que cuelga por CASCADE de una fila que sobrevive, o de un
//   alumno real por alumno_id).
// - Con --execute borra en orden topológico (hijos antes que padres) y elimina a
//   los alumnos en auth.users vía Admin API. Re-ejecutarlo termina en 0 filas.
// - No toca el perfil del coach: su `perfiles.acceso_financiero` queda como esté
//   (en gozster-dev, false). El coach dogfood cubre el alta sin cobro inicial; el
//   alta con cobro se prueba con el ADMIN de dev (GOZS-1575).
// ============================================================================

import { pathToFileURL } from "node:url";

export const PROYECTO_DEV = "twxlqjjyyuftcpmipitp";
export const PROYECTO_PRODUCCION = "ccchaswmjffcrgorqlpv";

/** Tablas con trigger inmutable: nunca se siembran ni se borran. */
export const TABLAS_PROTEGIDAS = ["public.planes_membresia_precios"];

export function validarProyecto(ref) {
  if (ref === PROYECTO_PRODUCCION) {
    throw new Error(`reset-dogfood: ${ref} es PRODUCCIÓN; este script solo corre contra ${PROYECTO_DEV}.`);
  }
  if (ref !== PROYECTO_DEV) {
    throw new Error(`reset-dogfood: proyecto no permitido (${JSON.stringify(ref ?? null)}); solo ${PROYECTO_DEV}.`);
  }
  return ref;
}

export function validarEmailCoach(email) {
  if (typeof email !== "string" || !/^[^\s@'"\\]+@[^\s@'"\\]+$/.test(email)) {
    throw new Error("reset-dogfood: falta un email de coach válido (--coach-email o DOGFOOD_COACH_EMAIL).");
  }
  return email.toLowerCase();
}

/** Si la service key es un JWT legacy con claim `ref`, debe apuntar al mismo proyecto. */
export function validarServiceKey(clave, ref) {
  if (!clave) throw new Error("reset-dogfood: --execute requiere SUPABASE_SERVICE_ROLE_KEY.");
  const partes = clave.split(".");
  if (partes.length !== 3) return;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(partes[1], "base64url").toString("utf8"));
  } catch {
    return;
  }
  if (payload?.ref && payload.ref !== ref) {
    throw new Error(`reset-dogfood: la service key pertenece a ${payload.ref}, no a ${ref}.`);
  }
}

const FUNCION_SQL = String.raw`
CREATE OR REPLACE FUNCTION pg_temp.reset_dogfood_dev(p_coach_email text, p_ejecutar boolean, p_protegidas text[])
RETURNS jsonb LANGUAGE plpgsql AS $fn$
DECLARE
  v_coach uuid;
  v_alumnos uuid[];
  v_protegidas regclass[] := p_protegidas::regclass[];
  v_perfiles regclass := 'public.perfiles'::regclass;
  v_auth regclass := 'auth.users'::regclass;
  v_fk record;
  v_n bigint;
  v_cambios boolean;
  v_tabla regclass;
  v_tablas jsonb;
BEGIN
  SELECT id INTO v_coach FROM auth.users WHERE lower(email) = p_coach_email;
  IF v_coach IS NULL THEN
    RAISE EXCEPTION 'reset-dogfood: no existe la cuenta coach %', p_coach_email;
  END IF;
  SELECT coalesce(array_agg(id ORDER BY id), '{}') INTO v_alumnos
    FROM auth.users WHERE lower(email) LIKE 'dogfood-%' AND id <> v_coach;

  IF EXISTS (SELECT 1 FROM pg_constraint
             WHERE contype = 'f' AND connamespace = 'public'::regnamespace AND cardinality(conkey) <> 1) THEN
    RAISE EXCEPTION 'reset-dogfood: hay FK multicolumna en public; el script no las contempla';
  END IF;

  DROP TABLE IF EXISTS pg_temp._dogfood_fks, pg_temp._dogfood_set, pg_temp._dogfood_hechas;
  CREATE TEMP TABLE _dogfood_fks AS
    SELECT c.conrelid::regclass AS hijo, a.attname::text AS col,
           c.confrelid::regclass AS padre, pa.attname::text AS pcol, c.confdeltype AS accion
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
     WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace;
  CREATE TEMP TABLE _dogfood_set (tabla regclass, id text, PRIMARY KEY (tabla, id));
  CREATE TEMP TABLE _dogfood_hechas (tabla regclass PRIMARY KEY);

  -- Semillas: alumnos dogfood en Auth y filas que referencian al coach.
  INSERT INTO _dogfood_set SELECT v_auth, unnest(v_alumnos)::text;
  FOR v_fk IN SELECT * FROM _dogfood_fks
               WHERE padre IN (v_perfiles, v_auth) AND pcol = 'id'
                 AND hijo <> v_perfiles AND hijo <> ALL (v_protegidas) LOOP
    EXECUTE format('INSERT INTO _dogfood_set SELECT %L::regclass, id::text FROM %s WHERE %I = $1 ON CONFLICT DO NOTHING',
                   v_fk.hijo, v_fk.hijo, v_fk.col) USING v_coach;
  END LOOP;
  -- public.clases no tiene dueño: entra la clase cuyos profesores son todos el coach
  -- y cuyas reservas son todas de alumnos dogfood. Una clase compartida con otro
  -- profesor o con una reserva real queda fuera (y la guarda de datos ajenos aborta).
  INSERT INTO _dogfood_set
    SELECT 'public.clases'::regclass, c.id::text FROM public.clases c
     WHERE EXISTS (SELECT 1 FROM public.clases_profesores cp WHERE cp.clase_id = c.id AND cp.profesor_id = v_coach)
       AND NOT EXISTS (SELECT 1 FROM public.clases_profesores cp WHERE cp.clase_id = c.id AND cp.profesor_id <> v_coach)
       AND NOT EXISTS (SELECT 1 FROM public.reservas r WHERE r.clase_id = c.id AND r.alumno_id <> ALL (v_alumnos))
  ON CONFLICT DO NOTHING;

  -- Cierre transitivo por FK que borran o bloquean (SET NULL/DEFAULT sobreviven).
  LOOP
    v_cambios := false;
    FOR v_fk IN SELECT * FROM _dogfood_fks
                 WHERE accion IN ('c', 'r', 'a') AND padre IN (SELECT DISTINCT tabla FROM _dogfood_set) LOOP
      EXECUTE format(
        'INSERT INTO _dogfood_set SELECT %L::regclass, h.id::text FROM %s h
          WHERE h.%I IN (SELECT p.%I FROM %s p JOIN _dogfood_set s ON s.tabla = %L::regclass AND s.id = p.id::text)
         ON CONFLICT DO NOTHING',
        v_fk.hijo, v_fk.hijo, v_fk.col, v_fk.pcol, v_fk.padre, v_fk.padre);
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_cambios := v_cambios OR v_n > 0;
    END LOOP;
    EXIT WHEN NOT v_cambios;
  END LOOP;

  -- Guardas: nunca el coach, nunca tablas protegidas, nunca perfiles ajenos.
  IF EXISTS (SELECT 1 FROM _dogfood_set WHERE tabla IN (v_perfiles, v_auth) AND id = v_coach::text) THEN
    RAISE EXCEPTION 'reset-dogfood: el plan alcanza a la cuenta coach; abortado';
  END IF;
  SELECT tabla INTO v_tabla FROM _dogfood_set WHERE tabla = ANY (v_protegidas) LIMIT 1;
  IF v_tabla IS NOT NULL THEN
    RAISE EXCEPTION 'reset-dogfood: el plan alcanza la tabla protegida %; abortado', v_tabla;
  END IF;
  IF EXISTS (SELECT 1 FROM _dogfood_set WHERE tabla = v_perfiles AND id::uuid <> ALL (v_alumnos)) THEN
    RAISE EXCEPTION 'reset-dogfood: el plan alcanza perfiles que no son dogfood; abortado';
  END IF;
  -- Datos ajenos: fila del plan que cuelga por CASCADE de una fila que sobrevive
  -- (otra entidad, o un alumno real vía alumno_id).
  FOR v_fk IN SELECT * FROM _dogfood_fks
               WHERE accion = 'c' AND hijo IN (SELECT DISTINCT tabla FROM _dogfood_set)
                 AND (padre NOT IN (v_perfiles, v_auth) OR col = 'alumno_id') LOOP
    EXECUTE format(
      'SELECT count(*) FROM %s h JOIN _dogfood_set s ON s.tabla = %L::regclass AND s.id = h.id::text
        WHERE h.%I IS NOT NULL AND h.%I::text <> $1::text
          AND NOT EXISTS (SELECT 1 FROM %s p JOIN _dogfood_set sp ON sp.tabla = %L::regclass AND sp.id = p.id::text
                           WHERE p.%I = h.%I)',
      v_fk.hijo, v_fk.hijo, v_fk.col, v_fk.col, v_fk.padre, v_fk.padre, v_fk.pcol, v_fk.col)
      INTO v_n USING v_coach;
    IF v_n > 0 THEN
      RAISE EXCEPTION 'reset-dogfood: % fila(s) de % cuelgan de datos ajenos vía %.%; abortado',
        v_n, v_fk.hijo, v_fk.hijo, v_fk.col;
    END IF;
  END LOOP;

  SELECT coalesce(jsonb_object_agg(tabla::text, n), '{}') INTO v_tablas
    FROM (SELECT tabla, count(*) AS n FROM _dogfood_set WHERE tabla <> v_auth GROUP BY tabla) t;

  IF p_ejecutar THEN
    -- Orden topológico dinámico: borra una tabla cuando ninguna otra pendiente la referencia.
    INSERT INTO _dogfood_hechas VALUES (v_auth);
    LOOP
      SELECT s.tabla INTO v_tabla FROM (SELECT DISTINCT tabla FROM _dogfood_set) s
       WHERE s.tabla NOT IN (SELECT tabla FROM _dogfood_hechas)
         AND NOT EXISTS (SELECT 1 FROM _dogfood_fks f
                          WHERE f.padre = s.tabla AND f.hijo <> s.tabla
                            AND f.hijo IN (SELECT DISTINCT tabla FROM _dogfood_set)
                            AND f.hijo NOT IN (SELECT tabla FROM _dogfood_hechas))
       ORDER BY s.tabla::text LIMIT 1;
      IF v_tabla IS NULL THEN
        EXIT WHEN NOT EXISTS (SELECT 1 FROM _dogfood_set WHERE tabla NOT IN (SELECT tabla FROM _dogfood_hechas));
        RAISE EXCEPTION 'reset-dogfood: ciclo de FK entre tablas pendientes; abortado';
      END IF;
      EXECUTE format('DELETE FROM %s WHERE id::text IN (SELECT id FROM _dogfood_set WHERE tabla = %L::regclass)',
                     v_tabla, v_tabla);
      INSERT INTO _dogfood_hechas VALUES (v_tabla);
    END LOOP;
  END IF;

  RETURN jsonb_build_object('coach_id', v_coach, 'alumnos', to_jsonb(v_alumnos),
                            'tablas', v_tablas, 'ejecutado', p_ejecutar);
END
$fn$;
`;

const literal = (texto) => `'${String(texto).replaceAll("'", "''")}'`;

/** SQL completo (una sola llamada): define la función temporal y la invoca. */
export function construirSql({ coachEmail, ejecutar }) {
  const email = validarEmailCoach(coachEmail);
  const protegidas = `ARRAY[${TABLAS_PROTEGIDAS.map(literal).join(", ")}]::text[]`;
  return `${FUNCION_SQL}\nSELECT pg_temp.reset_dogfood_dev(${literal(email)}, ${ejecutar ? "true" : "false"}, ${protegidas}) AS resultado;\n`;
}

/**
 * Orquesta el reset. `consultarSql(sql)` devuelve el jsonb `resultado`;
 * `borrarUsuarioAuth(id)` elimina un usuario de Auth (idempotente ante 404).
 */
export async function ejecutarReset({ projectRef, coachEmail, ejecutar = false, consultarSql, borrarUsuarioAuth }) {
  validarProyecto(projectRef);
  const sql = construirSql({ coachEmail, ejecutar });
  const resultado = await consultarSql(sql);
  const usuariosAuthBorrados = [];
  if (ejecutar) {
    for (const id of resultado.alumnos) {
      await borrarUsuarioAuth(id);
      usuariosAuthBorrados.push(id);
    }
  }
  return { ...resultado, usuariosAuthBorrados };
}

export function parsearArgs(argv, env = {}) {
  const opciones = {
    ejecutar: false,
    projectRef: env.SUPABASE_PROJECT_REF,
    coachEmail: env.DOGFOOD_COACH_EMAIL,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--execute") opciones.ejecutar = true;
    else if (arg === "--project-ref") opciones.projectRef = argv[++i];
    else if (arg === "--coach-email") opciones.coachEmail = argv[++i];
    else throw new Error(`reset-dogfood: argumento desconocido ${arg}`);
  }
  return opciones;
}

export function crearClientesSupabase({ projectRef, accessToken, serviceRoleKey, fetchImpl = fetch }) {
  validarProyecto(projectRef);
  return {
    async consultarSql(sql) {
      if (!accessToken) throw new Error("reset-dogfood: falta SUPABASE_ACCESS_TOKEN.");
      const res = await fetchImpl(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ query: sql }),
      });
      const cuerpo = await res.text();
      if (!res.ok) throw new Error(`reset-dogfood: Management API ${res.status}: ${cuerpo.slice(0, 500)}`);
      const filas = JSON.parse(cuerpo);
      const resultado = filas?.[0]?.resultado;
      if (!resultado) throw new Error("reset-dogfood: respuesta SQL sin resultado.");
      return typeof resultado === "string" ? JSON.parse(resultado) : resultado;
    },
    async borrarUsuarioAuth(id) {
      validarServiceKey(serviceRoleKey, projectRef);
      const res = await fetchImpl(`https://${projectRef}.supabase.co/auth/v1/admin/users/${id}`, {
        method: "DELETE",
        // `sb_secret_...` no es JWT: el gateway rechaza `Authorization: Bearer` con ella.
        headers: serviceRoleKey.startsWith("sb_secret_")
          ? { apikey: serviceRoleKey }
          : { Authorization: `Bearer ${serviceRoleKey}`, apikey: serviceRoleKey },
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(`reset-dogfood: Admin API ${res.status} al borrar ${id}: ${(await res.text()).slice(0, 300)}`);
      }
    },
  };
}

function imprimir(resumen) {
  const modo = resumen.ejecutado ? "EJECUTADO" : "DRY-RUN (sin cambios; usar --execute para borrar)";
  console.log(`reset-dogfood ${PROYECTO_DEV}: ${modo}`);
  const tablas = Object.entries(resumen.tablas).sort(([a], [b]) => a.localeCompare(b));
  if (tablas.length === 0) console.log("  (sin filas dogfood en public)");
  for (const [tabla, n] of tablas) console.log(`  ${tabla}: ${n}`);
  console.log(`  auth.users (alumnos dogfood-*): ${resumen.alumnos.length}`);
  if (resumen.ejecutado) console.log(`  auth.users borrados vía Admin API: ${resumen.usuariosAuthBorrados.length}`);
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const opciones = parsearArgs(argv, env);
  validarProyecto(opciones.projectRef);
  validarEmailCoach(opciones.coachEmail);
  if (opciones.ejecutar) validarServiceKey(env.SUPABASE_SERVICE_ROLE_KEY, opciones.projectRef);
  const clientes = crearClientesSupabase({
    projectRef: opciones.projectRef,
    accessToken: env.SUPABASE_ACCESS_TOKEN,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
  });
  const resumen = await ejecutarReset({ ...opciones, ...clientes });
  imprimir(resumen);
  return resumen;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
