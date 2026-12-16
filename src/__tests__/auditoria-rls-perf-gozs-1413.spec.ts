import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1413: «Historial de cambios» (/studio/auditoria) lento por la RLS de auditoria_cambios.
// La política evaluaba es_admin() y es_entrenador_o_admin() (SECURITY DEFINER) en cada fila.
// Trampa: una RLS «más barata» no puede cambiar quién ve qué registro.

const ADMIN = "00000000-0000-0000-0000-00000001413a";
const COACH_A = "00000000-0000-0000-0000-0000000141a1";
const COACH_B = "00000000-0000-0000-0000-0000000141b1";
const APOYO_A = "00000000-0000-0000-0000-0000000141a2";
const ALUMNO_A = "00000000-0000-0000-0000-0000000141a9";
const ALUMNO_B = "00000000-0000-0000-0000-0000000141b9";

const EJERCICIO = "14130000-0000-4000-8000-000000000001";
const MEMBRESIA = "14130000-0000-4000-8000-000000000002";
const PLANTILLA = "14130000-0000-4000-8000-000000000003";

// Por coach: plan, día, ejercicio en rutina, conversación y contratación de su alumno.
const ids = (n: string) => ({
  plan: `14130000-0000-4000-8${n}00-000000000010`,
  dia: `14130000-0000-4000-8${n}00-000000000020`,
  er: `14130000-0000-4000-8${n}00-000000000030`,
  conv: `14130000-0000-4000-8${n}00-000000000040`,
  contr: `14130000-0000-4000-8${n}00-000000000050`,
});
const A = ids("a");
const B = ids("b");

function seedCoach(alumno: string, coach: string, x: ReturnType<typeof ids>, tag: string) {
  return `
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre) VALUES ('${x.plan}', '${coach}', '${alumno}', 'Plan ${tag}');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${x.dia}', '${x.plan}', 'Día ${tag}', 1);
    INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones)
      VALUES ('${x.er}', '${x.dia}', '${EJERCICIO}', 1, 3, '10');
    INSERT INTO public.conversaciones (id, alumno_id) VALUES ('${x.conv}', '${alumno}');
    INSERT INTO public.contrataciones
      (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
      VALUES ('${x.contr}', '${alumno}', 'PRESENCIAL', 5, CURRENT_DATE - 10, CURRENT_DATE + 20, 'VIGENTE', '${MEMBRESIA}', 35000);
    INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo) VALUES
      ('planes_entrenamiento', '${x.plan}', 'UPDATE', 'aud-${tag}'),
      ('dias_rutina', '${x.dia}', 'UPDATE', 'aud-${tag}'),
      ('ejercicios_en_rutina', '${x.er}', 'UPDATE', 'aud-${tag}'),
      ('conversaciones', '${x.conv}', 'TRANSFERENCIA_RESPONSABLE', 'aud-${tag}'),
      ('contrataciones', '${x.contr}', 'EXTENSION_EXCEPCIONAL', 'aud-${tag}');
    INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo, autorizado_por) VALUES
      ('otra_entidad', gen_random_uuid(), 'UPDATE', 'aud-${tag}-autor', '${coach}');
    INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo, usuario_id) VALUES
      ('otra_entidad', gen_random_uuid(), 'UPDATE', 'aud-${tag}-usuario', '${coach}');
  `;
}

const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${ADMIN}', 'admin@t1413', '{"rol":"ADMIN"}'),
    ('${COACH_A}', 'a@t1413', '{"rol":"ENTRENADOR"}'),
    ('${COACH_B}', 'b@t1413', '{"rol":"ENTRENADOR"}'),
    ('${APOYO_A}', 'apoyo@t1413', '{"rol":"ENTRENADOR"}'),
    ('${ALUMNO_A}', 'alumno-a@t1413', '{"rol":"ALUMNO"}'),
    ('${ALUMNO_B}', 'alumno-b@t1413', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${ADMIN}', 'admin@t1413', 'Admin', 'ADMIN', 'ACTIVA', NULL),
    ('${COACH_A}', 'a@t1413', 'Coach A', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${COACH_B}', 'b@t1413', 'Coach B', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${APOYO_A}', 'apoyo@t1413', 'Apoyo A', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${ALUMNO_A}', 'alumno-a@t1413', 'Alumno A', 'ALUMNO', 'ACTIVA', '${COACH_A}'),
    ('${ALUMNO_B}', 'alumno-b@t1413', 'Alumno B', 'ALUMNO', 'ACTIVA', '${COACH_B}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  -- Apoyo sin acceso financiero: ve la rutina y el chat del alumno A, no sus contrataciones.
  UPDATE public.perfiles SET profesor_apoyo_id = '${APOYO_A}', apoyo_acceso_financiero = false WHERE id = '${ALUMNO_A}';

  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJERCICIO}', 'Sentadilla 1413');
  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio)
    VALUES ('${MEMBRESIA}', 'Plan 1413', NULL, 2, 1, 35000);

  ${seedCoach(ALUMNO_A, COACH_A, A, "A")}
  ${seedCoach(ALUMNO_B, COACH_B, B, "B")}

  -- Plantilla (alumno_id NULL): la ve cualquier coach.
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre) VALUES ('${PLANTILLA}', '${COACH_A}', NULL, 'Plantilla 1413');
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, motivo) VALUES
    ('planes_entrenamiento', '${PLANTILLA}', 'UPDATE', 'aud-plantilla');
`;

// La consulta de `listarAuditoriaCambios`: orden por created_at desc, con o sin filtros.
const CONSULTA_SERVICIO = `
  SELECT a.id, a.entidad, a.accion FROM public.auditoria_cambios a
  WHERE ($1::text IS NULL OR a.entidad = $1) AND ($2::text IS NULL OR a.accion = $2)
  ORDER BY a.created_at DESC LIMIT 100`;

let db: PGlite;

function conClaims<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function visiblesConRls(sub: string, entidad: string | null = null, accion: string | null = null) {
  const r = await conClaims<{ id: string; entidad: string; accion: string }>(sub, CONSULTA_SERVICIO, [entidad, accion]);
  return r.rows;
}

async function motivosVisibles(sub: string) {
  const r = await conClaims<{ motivo: string | null }>(
    sub,
    `SELECT motivo FROM public.auditoria_cambios WHERE motivo LIKE 'aud-%' ORDER BY motivo`,
  );
  return r.rows.map((f) => f.motivo);
}

describe("GOZS-1413: RLS de auditoria_cambios más barata sin cambiar quién ve qué", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero al titular (el apoyo queda sin permiso).
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE id IN ('${COACH_A}', '${COACH_B}')`);
  });

  const USUARIOS: Array<[string, string]> = [
    ["admin", ADMIN],
    ["coach A", COACH_A],
    ["coach B", COACH_B],
    ["apoyo de A sin acceso financiero", APOYO_A],
    ["alumno A", ALUMNO_A],
  ];

  // Lo que ve cada uno en develop (verificado sobre el commit `test:`, antes de la migración).
  const ESPERADO: Array<[string, string, string[]]> = [
    [
      "admin (todo)",
      ADMIN,
      [
        ...Array(5).fill("aud-A"),
        "aud-A-autor",
        "aud-A-usuario",
        ...Array(5).fill("aud-B"),
        "aud-B-autor",
        "aud-B-usuario",
        "aud-plantilla",
      ],
    ],
    ["coach A (lo suyo y su plantilla)", COACH_A, [...Array(5).fill("aud-A"), "aud-A-autor", "aud-A-usuario", "aud-plantilla"]],
    ["coach B (lo suyo; nada de A)", COACH_B, [...Array(5).fill("aud-B"), "aud-B-autor", "aud-B-usuario"]],
    ["apoyo de A sin acceso financiero (sin la contratación)", APOYO_A, Array(4).fill("aud-A")],
    ["alumno A (nada)", ALUMNO_A, []],
  ];

  it.each(ESPERADO)("%s: ve exactamente el mismo conjunto que en develop", async (_n, sub, motivos) => {
    expect(await motivosVisibles(sub)).toEqual(motivos);
  });

  it("coach B no ve ningún registro de A, ni A ninguno de B", async () => {
    expect((await motivosVisibles(COACH_B)).filter((m) => m?.startsWith("aud-A"))).toEqual([]);
    expect((await motivosVisibles(COACH_A)).filter((m) => m?.startsWith("aud-B"))).toEqual([]);
  });

  it.each([
    ["coach A", COACH_A],
    ["coach B", COACH_B],
    ["admin", ADMIN],
  ])("%s: los filtros por entidad y acción devuelven el subconjunto correcto", async (_n, sub) => {
    const todos = await visiblesConRls(sub);
    for (const [entidad, accion] of [
      ["planes_entrenamiento", null],
      ["contrataciones", null],
      [null, "UPDATE"],
      [null, "TRANSFERENCIA_RESPONSABLE"],
      ["ejercicios_en_rutina", "UPDATE"],
    ] as const) {
      const esperado = todos.filter((f) => (!entidad || f.entidad === entidad) && (!accion || f.accion === accion));
      expect(esperado.length).toBeGreaterThan(0);
      // created_at empata dentro de una transacción: se compara el conjunto, no el orden.
      const filtrado = await visiblesConRls(sub, entidad, accion);
      expect(filtrado.map((f) => f.id).sort()).toEqual(esperado.map((f) => f.id).sort());
    }
  });

  it("es_admin() y es_entrenador_o_admin() se evalúan una vez por consulta, no por fila", async () => {
    const r = await conClaims<{ "QUERY PLAN": string }>(
      COACH_A,
      `EXPLAIN (VERBOSE, COSTS OFF) ${CONSULTA_SERVICIO.replaceAll("$1", "NULL").replaceAll("$2", "NULL")}`,
    );
    const lineas = r.rows.map((f) => f["QUERY PLAN"]);
    const scan = lineas.findIndex((l) => /Scan .*on public\.auditoria_cambios a\b/.test(l));
    expect(scan).toBeGreaterThanOrEqual(0);
    // El primer Filter después del scan es el predicado de la RLS que se evalúa en cada fila.
    const filtroDeFila = lineas.slice(scan + 1).find((l) => /^\s*Filter:/.test(l)) ?? "";
    expect(filtroDeFila).toMatch(/entidad/);
    expect(filtroDeFila).not.toMatch(/es_admin\(\)/);
    expect(filtroDeFila).not.toMatch(/es_entrenador_o_admin\(\)/);
  });
});
