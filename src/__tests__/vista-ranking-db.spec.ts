import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1448 (T-21d, ADR-006): Ranking por `vista_ranking(p_ejercicio_id, p_clase_id, p_cursor, p_limite)`.
// Una sola lectura por clase o ejercicio elegido, sobre el resumen de marcas de T-31
// (`private.marcas_alumno_ejercicio`), con keyset (peso_kg, alumno_id) DESC y la RLS del resumen.
// Antes: todas las reservas de cinco semanas de clases en el servidor y `v_prs` de todos los alumnos
// en todos los ejercicios en el navegador (clases × alumnos y alumnos × ejercicios).

// La segunda reemplaza la función para que solo cuente alumnos (QA ronda 1); se reaplican en orden.
const MIGRACIONES = ["20261218120000_vista_ranking.sql", "20261218130000_vista_ranking_solo_alumnos.sql"];
const FUNCION = "public.vista_ranking(uuid, uuid, jsonb, integer)";

const ENT = "00000000-0000-0000-0000-0000001448e1";
const OTRO = "00000000-0000-0000-0000-0000001448e2";
const AJENO = "00000000-0000-0000-0000-0000001448f1"; // alumno de OTRO
const E1 = "14480000-0000-4000-8000-0000000000e1";
const E2 = "14480000-0000-4000-8000-0000000000e2";
const CLASE = "14480000-0000-4000-8000-0000000000c1";
const CLASE_VACIA = "14480000-0000-4000-8000-0000000000c2";

const N = 120;
const alumno = (n: number) => `00000000-0000-4000-8000-${(0x1448000000 + n).toString(16).padStart(12, "0")}`;
const serie = (n: number, e: number) => `14480000-0000-4000-9000-${(e * 1000 + n).toString(16).padStart(12, "0")}`;

// E1: alumnos 10..119, peso 20 + n % 15 (muchos empates). E2: alumnos 0..9.
// La clase tiene a 0..3 (ANOTADO/AUSENTE) y a 4 con la reserva cancelada; 0 y 1 también tienen E1.
const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${ENT}', 'ent@t1448', '{"rol":"ENTRENADOR"}'),
    ('${OTRO}', 'otro@t1448', '{"rol":"ENTRENADOR"}'),
    ('${AJENO}', 'ajeno@t1448', '{"rol":"ALUMNO"}');
  INSERT INTO auth.users (id, email, raw_app_meta_data)
  SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(x'1448000000'::bigint + g), 12, '0'))::uuid, 'a' || g || '@t1448', '{"rol":"ALUMNO"}'
  FROM generate_series(0, ${N - 1}) g;

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${ENT}', 'ent@t1448', 'Entrenador', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${OTRO}', 'otro@t1448', 'Otro', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${AJENO}', 'ajeno@t1448', 'Ajeno', 'ALUMNO', 'ACTIVA', '${OTRO}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id)
  SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(x'1448000000'::bigint + g), 12, '0'))::uuid, 'a' || g || '@t1448', 'Alumno ' || g, 'ALUMNO', 'ACTIVA', '${ENT}'
  FROM generate_series(0, ${N - 1}) g
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.ejercicios (id, nombre) VALUES ('${E1}', 'Sentadilla t1448'), ('${E2}', 'Dominadas t1448');

  INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id)
  SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(x'1448000000'::bigint + g), 12, '0'))::uuid, '${E1}', 20 + g % 15, 1 + g % 5,
         '2026-11-01T12:00:00Z'::timestamptz + (g || ' hours')::interval, gen_random_uuid()
  FROM generate_series(10, ${N - 1}) g;
  INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id)
  SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(x'1448000000'::bigint + g), 12, '0'))::uuid, '${E2}', 10 + g, 3,
         '2026-11-02T12:00:00Z', gen_random_uuid()
  FROM generate_series(0, 9) g;
  INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id) VALUES
    ('${alumno(0)}', '${E1}', 90, 1, '2026-11-03T12:00:00Z', '${serie(0, 1)}'),
    ('${alumno(1)}', '${E1}', 80, 1, '2026-11-03T12:00:00Z', '${serie(1, 1)}'),
    -- Un par del resumen sin mejor serie (solo frontera de estancados): no es marca de v_prs.
    ('${alumno(2)}', '${E1}', NULL, NULL, NULL, NULL),
    -- El propio entrenador entrena (la RLS le deja ver lo suyo) y un alumno de otro entrenador.
    ('${ENT}', '${E1}', 500, 1, '2026-11-03T12:00:00Z', gen_random_uuid()),
    ('${AJENO}', '${E1}', 400, 1, '2026-11-03T12:00:00Z', gen_random_uuid());

  INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad) VALUES
    ('${CLASE}', 'FUNCIONAL', '2026-12-10T19:00:00Z', 60, 20),
    ('${CLASE_VACIA}', 'FUNCIONAL', '2026-12-11T19:00:00Z', 60, 20);
  INSERT INTO public.reservas (clase_id, alumno_id, estado) VALUES
    ('${CLASE}', '${alumno(0)}', 'ANOTADO'),
    ('${CLASE}', '${alumno(1)}', 'ANOTADO'),
    ('${CLASE}', '${alumno(2)}', 'AUSENTE'),
    ('${CLASE}', '${alumno(3)}', 'ANOTADO'),
    ('${CLASE}', '${alumno(4)}', 'CANCELADO'),
    ('${CLASE_VACIA}', '${alumno(5)}', 'CANCELADO');
`;

interface Cursor {
  peso_kg: number;
  alumno_id: string;
}
interface Fila {
  alumno_id: string;
  ejercicio_id: string;
  peso_kg: number;
  reps: number;
  fecha: string;
  serie_id: string;
}
interface Vista {
  modo: "clase" | "general";
  ejercicio_id: string | null;
  reservas: { id: string; clase_id: string; alumno_id: string; estado: string }[];
  filas: Fila[];
  cursor: Cursor | null;
}

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function vista(
  sub: string,
  ejercicio: string | null,
  clase: string | null,
  cursor: Cursor | null = null,
  limite = 50,
): Promise<Vista> {
  const r = await como<{ v: Vista }>(sub, `SELECT public.vista_ranking($1::uuid, $2::uuid, $3::jsonb, $4::int) AS v`, [
    ejercicio,
    clase,
    cursor ? JSON.stringify(cursor) : null,
    limite,
  ]);
  return r.rows[0]!.v;
}

async function recorrer(sub: string, ejercicio: string, clase: string | null, limite: number) {
  const paginas: Vista[] = [];
  let cursor: Cursor | null = null;
  do {
    const p = await vista(sub, ejercicio, clase, cursor, limite);
    paginas.push(p);
    cursor = p.cursor;
  } while (cursor && paginas.length < 1000);
  return { ids: paginas.flatMap((p) => p.filas.map((f) => f.alumno_id)), paginas };
}

// Lo esperado, calculado como superusuario sobre el resumen: marcas de alumnos de ENT, en orden.
async function esperadas(ejercicio: string, alumnos?: string[]): Promise<string[]> {
  const r = await db.query<{ alumno_id: string }>(
    `SELECT m.alumno_id FROM private.marcas_alumno_ejercicio m
     JOIN public.perfiles p ON p.id = m.alumno_id
     WHERE m.ejercicio_id = $1 AND m.mejor_serie_id IS NOT NULL
       AND p.profesor_asignado_id = '${ENT}' AND p.rol = 'ALUMNO'
       ${alumnos ? `AND m.alumno_id = ANY($2::uuid[])` : ""}
     ORDER BY m.mejor_peso DESC, m.alumno_id DESC`,
    alumnos ? [ejercicio, alumnos] : [ejercicio],
  );
  return r.rows.map((x) => x.alumno_id);
}

describe("GOZS-1448 · vista_ranking (una lectura por clase o ejercicio, keyset, RLS)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 60_000);

  it("la migración es idempotente y la función es SECURITY INVOKER, STABLE y con search_path vacío; anon no la ejecuta", async () => {
    for (const m of MIGRACIONES) await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, m), "utf-8"));
    const r = await db.query<{ prosecdef: boolean; provolatile: string; proconfig: string[] | null }>(
      `SELECT prosecdef, provolatile, proconfig FROM pg_proc WHERE oid = '${FUNCION}'::regprocedure`,
    );
    expect(r.rows[0]).toEqual({ prosecdef: false, provolatile: "s", proconfig: ['search_path=""'] });
    await expect(
      db.transaction(async (tx) => {
        await tx.query(`SET LOCAL ROLE anon`);
        return tx.query(`SELECT public.vista_ranking(NULL, NULL, NULL, 10)`);
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("GIVEN una clase con inscriptos THEN trae sus reservas ANOTADO/AUSENTE y solo las marcas de esos alumnos en el ejercicio, con la forma de v_prs", async () => {
    const v = await vista(ENT, E1, CLASE);
    expect(v.modo).toBe("clase");
    expect(v.ejercicio_id).toBe(E1);
    expect(v.reservas.map((r) => r.alumno_id).sort()).toEqual([alumno(0), alumno(1), alumno(2), alumno(3)].sort());
    expect(v.reservas.every((r) => r.clase_id === CLASE && (r.estado === "ANOTADO" || r.estado === "AUSENTE"))).toBe(true);
    // alumno(2) tiene un par sin mejor serie y alumno(3) no tiene E1: quedan fuera.
    expect(v.filas.map((f) => [f.alumno_id, Number(f.peso_kg)])).toEqual([
      [alumno(0), 90],
      [alumno(1), 80],
    ]);
    expect(Object.keys(v.filas[0]!).sort()).toEqual(["alumno_id", "ejercicio_id", "fecha", "peso_kg", "reps", "serie_id"]);
    expect(v.filas[0]).toMatchObject({ ejercicio_id: E1, reps: 1, fecha: "2026-11-03", serie_id: serie(0, 1) });
    expect(v.cursor).toBeNull();
  });

  it("GIVEN una clase sin inscriptos (o sin clase) THEN el ranking es general: las marcas de los alumnos del entrenador, sin las suyas ni las de alumnos ajenos", async () => {
    for (const clase of [CLASE_VACIA, null]) {
      const v = await vista(ENT, E1, clase, null, 500);
      expect(v.modo).toBe("general");
      expect(v.reservas).toEqual([]);
      const ids = v.filas.map((f) => f.alumno_id);
      expect(ids).toEqual(await esperadas(E1));
      expect(ids).not.toContain(ENT);
      expect(ids).not.toContain(AJENO);
    }
  });

  it("GIVEN sin ejercicio elegido THEN sugiere el que más marcas tiene entre los alumnos a la vista (inscriptos o todos)", async () => {
    const enClase = await vista(ENT, null, CLASE);
    // Inscriptos 0..3: E2 lo tienen los cuatro; E1, dos.
    expect(enClase.ejercicio_id).toBe(E2);
    expect(enClase.filas.map((f) => f.alumno_id)).toEqual(await esperadas(E2, [alumno(0), alumno(1), alumno(2), alumno(3)]));
    const general = await vista(ENT, null, null);
    expect(general.ejercicio_id).toBe(E1);
    expect(general.filas).toHaveLength(50);
  });

  it("GIVEN otro entrenador THEN solo ve las marcas de sus alumnos y un ejercicio sin marcas no devuelve filas", async () => {
    const v = await vista(OTRO, null, null);
    // OTRO solo ve a AJENO, que tiene E1: sugiere E1 con esa fila; con E2, nada.
    expect(v.ejercicio_id).toBe(E1);
    expect(v.filas.map((f) => f.alumno_id)).toEqual([AJENO]);
    const sinMarcas = await vista(OTRO, E2, null);
    expect(sinMarcas.filas).toEqual([]);
    expect(sinMarcas.cursor).toBeNull();
  });

  it("escenario trampa: con empates de peso en el borde de la página, el recorrido por cursor no repite ni pierde a nadie", async () => {
    const todas = await esperadas(E1);
    for (const limite of [7, 15, 50]) {
      const { ids, paginas } = await recorrer(ENT, E1, null, limite);
      expect(ids).toEqual(todas);
      expect(new Set(ids).size).toBe(ids.length);
      // Al menos un borde de página cae dentro de un grupo con el mismo peso.
      const pesos = paginas.map((p) => p.filas.map((f) => Number(f.peso_kg)));
      const bordeEmpatado = pesos.some((p, i) => i + 1 < pesos.length && p[p.length - 1] === pesos[i + 1]![0]);
      expect(bordeEmpatado).toBe(true);
      expect(paginas[paginas.length - 1]!.cursor).toBeNull();
    }
  });

  it("GIVEN una página pedida dos veces con el mismo cursor THEN devuelve las mismas filas aunque entre una marca nueva más alta", async () => {
    const primera = await vista(ENT, E1, null, null, 20);
    const a = await vista(ENT, E1, null, primera.cursor, 20);
    await db.exec(
      `INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id)
       VALUES ('${alumno(3)}', '${E1}', 300, 1, '2026-12-01T12:00:00Z', gen_random_uuid())`,
    );
    const b = await vista(ENT, E1, null, primera.cursor, 20);
    expect(b.filas).toEqual(a.filas);
    expect(b.cursor).toEqual(a.cursor);
    // La marca nueva sí sale al pedir de nuevo la primera página.
    expect((await vista(ENT, E1, null, null, 20)).filas[0]!.alumno_id).toBe(alumno(3));
    await db.exec(`DELETE FROM private.marcas_alumno_ejercicio WHERE alumno_id = '${alumno(3)}' AND ejercicio_id = '${E1}'`);
  });

  it("p_limite se acota a [1, 500]", async () => {
    expect((await vista(ENT, E1, null, null, 0)).filas).toHaveLength(1);
    expect((await vista(ENT, E1, null, null, 10_000)).filas).toHaveLength((await esperadas(E1)).length);
  });

  it("escenario trampa (QA ronda 1): el staff con marcas visibles no entra al ranking general ni al ejercicio sugerido, ni para un ADMIN ni para un entrenador con auxiliares", async () => {
    // ADMIN ve todo el resumen por RLS (es_admin); OTRO ve a dos auxiliares ENTRENADOR asignados a él
    // (mis_alumnos no mira el rol). Antes la pantalla filtraba por los alumnos del dataset (GOZS-1437).
    const ADM = "00000000-0000-0000-0000-0000001448ad";
    const AUX2 = "00000000-0000-0000-0000-0000001448a2";
    const AUX3 = "00000000-0000-0000-0000-0000001448a3";
    const AUX4 = "00000000-0000-0000-0000-0000001448a4";
    await db.exec(`
      INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
        ('${ADM}', 'adm@t1448', '{"rol":"ADMIN"}'),
        ('${AUX2}', 'aux2@t1448', '{"rol":"ENTRENADOR"}'),
        ('${AUX3}', 'aux3@t1448', '{"rol":"ENTRENADOR"}'),
        ('${AUX4}', 'aux4@t1448', '{"rol":"ENTRENADOR"}');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
        ('${ADM}', 'adm@t1448', 'Admin', 'ADMIN', 'ACTIVA', NULL),
        ('${AUX2}', 'aux2@t1448', 'Aux 2', 'ENTRENADOR', 'ACTIVA', '${OTRO}'),
        ('${AUX3}', 'aux3@t1448', 'Aux 3', 'ENTRENADOR', 'ACTIVA', '${OTRO}'),
        ('${AUX4}', 'aux4@t1448', 'Aux 4', 'ENTRENADOR', 'ACTIVA', '${OTRO}')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id) VALUES
        ('${ADM}', '${E1}', 600, 1, '2026-11-03T12:00:00Z', gen_random_uuid()),
        ('${AUX2}', '${E1}', 450, 1, '2026-11-03T12:00:00Z', gen_random_uuid()),
        ('${AUX2}', '${E2}', 50, 1, '2026-11-03T12:00:00Z', gen_random_uuid()),
        ('${AUX3}', '${E2}', 60, 1, '2026-11-03T12:00:00Z', gen_random_uuid()),
        ('${AUX4}', '${E2}', 70, 1, '2026-11-03T12:00:00Z', gen_random_uuid());
    `);
    try {
      // OTRO: con el staff, E2 tendría 3 marcas contra 2 de E1 y AUX2 encabezaría E1.
      const otro = await vista(OTRO, null, null);
      expect(otro.ejercicio_id).toBe(E1);
      expect(otro.filas.map((f) => f.alumno_id)).toEqual([AJENO]);
      expect((await vista(OTRO, E2, null)).filas).toEqual([]);

      // ADMIN: solo alumnos (los de ENT y AJENO), sin ENT, AUX2 ni el propio ADMIN.
      const adm = await vista(ADM, E1, null, null, 500);
      const ids = adm.filas.map((f) => f.alumno_id);
      for (const staff of [ADM, ENT, OTRO, AUX2, AUX3, AUX4]) expect(ids).not.toContain(staff);
      expect(ids).toContain(AJENO);
      expect(ids).toHaveLength((await esperadas(E1)).length + 1);
    } finally {
      await db.exec(`DELETE FROM private.marcas_alumno_ejercicio WHERE alumno_id IN ('${ADM}', '${AUX2}', '${AUX3}', '${AUX4}')`);
    }
  });

  it("EXPLAIN sobre el seed de volumen: la página usa el índice (ejercicio, peso, alumno) y no hay seq scan sobre el resumen", async () => {
    // Volumen: 2.000 alumnos más del entrenador con marca en 3 ejercicios, y los 120 en 60 ejercicios más.
    const volAlumno = (col: string) => `('00000000-0000-4000-b000-' || lpad(to_hex(${col}), 12, '0'))::uuid`;
    const volEjercicio = (col: string) => `('14480000-0000-4000-a000-' || lpad(to_hex(${col}), 12, '0'))::uuid`;
    // GOZS-1550: el seed corre sin triggers de usuario (`session_replication_role = replica`, solo en
    // esta transacción). Cada fila de auth.users/perfiles disparaba la cascada de alta (perfil,
    // app_metadata, proyección del directorio): era el ~99 % del test (local 3,3 s de 3,4 s; ANALYZE
    // 42 ms, EXPLAIN 7 ms) y en CI con el runner cargado pasó los 30 s; sin triggers, el seed baja a
    // ~180 ms. La página solo lee el resumen de marcas y, por la RLS, perfiles (rol,
    // profesor_asignado_id), que se insertan igual. El timeout por defecto queda con margen.
    await db.exec(`
      BEGIN;
      SET LOCAL session_replication_role = replica;
      INSERT INTO auth.users (id, email) SELECT ${volAlumno("g")}, 'v' || g || '@t1448' FROM generate_series(1, 2000) g;
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id)
      SELECT ${volAlumno("g")}, 'v' || g || '@t1448', 'Vol ' || g, 'ALUMNO', 'ACTIVA', '${ENT}' FROM generate_series(1, 2000) g
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.ejercicios (id, nombre) SELECT ${volEjercicio("g")}, 'Vol ' || g FROM generate_series(1, 60) g;
      INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id)
      SELECT ${volAlumno("a")}, ${volEjercicio("e")}, (a * 7 + e) % 150, 1, now(), gen_random_uuid()
      FROM generate_series(1, 2000) a, generate_series(1, 3) e;
      INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id)
      SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(x'1448000000'::bigint + a), 12, '0'))::uuid, ${volEjercicio("e")},
             (a * 7 + e) % 150, 1, now(), gen_random_uuid()
      FROM generate_series(0, ${N - 1}) a, generate_series(1, 60) e;
      COMMIT;
      ANALYZE private.marcas_alumno_ejercicio;
    `);
    // La consulta de la página tal como está en el cuerpo de vista_ranking (pg_proc.prosrc, entre las
    // marcas `página:inicio` y `página:fin`), con sus variables como parámetros: EXPLAIN de la función
    // no muestra el plan interno. Página con cursor del ranking general de un ejercicio de volumen.
    const prosrc = (await db.query<{ prosrc: string }>(`SELECT prosrc FROM pg_proc WHERE oid = '${FUNCION}'::regprocedure`))
      .rows[0]!.prosrc;
    const pagina = prosrc
      .slice(prosrc.indexOf("-- página:inicio"), prosrc.indexOf("-- página:fin"))
      .replace(/\bv_ejercicio\b/g, "$1")
      .replace(/\bv_yo\b/g, "$2")
      .replace(/\bv_general\b/g, "$3")
      .replace(/\bv_inscriptos\b/g, "$4")
      .replace(/\bv_c_peso\b/g, "$5")
      .replace(/\bv_c_alumno\b/g, "$6")
      .replace(/\bv_limite\b/g, "$7")
      .replace(/\bv_staff\b/g, "$8");
    expect(pagina).toContain("FROM private.marcas_alumno_ejercicio m");
    const plan = await db.transaction(async (tx: Transaction) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: ENT, role: "authenticated" })]);
      await tx.query(`SET LOCAL ROLE authenticated`);
      await tx.exec(`PREPARE vista_ranking_pagina(uuid, uuid, boolean, uuid[], numeric, uuid, integer, uuid[]) AS ${pagina}`);
      const r = await tx.query<{ "QUERY PLAN": string }>(
        `EXPLAIN EXECUTE vista_ranking_pagina('14480000-0000-4000-a000-000000000002', '${ENT}', true, '{}', 100, 'ffffffff-ffff-ffff-ffff-ffffffffffff', 50, '{${ENT}}')`,
      );
      await tx.exec(`DEALLOCATE vista_ranking_pagina`);
      return r;
    });
    const texto = plan.rows.map((r) => r["QUERY PLAN"]).join("\n");
    expect(texto).toMatch(/Index (Only )?Scan (Backward )?using idx_marcas_alumno_ejercicio_ranking on marcas_alumno_ejercicio/);
    expect(texto).not.toMatch(/Seq Scan on marcas_alumno_ejercicio/);
    // El índice entrega la página ya ordenada: sin Sort, el Limit corta en p_limite + 1 filas.
    expect(texto).toMatch(/Index Cond: \(ejercicio_id = /);
    expect(texto).not.toMatch(/Sort Key/);
  });
});
