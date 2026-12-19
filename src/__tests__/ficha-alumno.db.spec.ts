import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// OPT-03 (GOZS-1654): public.ficha_alumno y public.clases_fijas_alumno. Datos inventados.

const MIG = "20261231180000_opt03_ficha_alumno.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const COACH = "00000000-0000-4000-8000-0000001654c1"; // asignado de A
const APOYO = "00000000-0000-4000-8000-0000001654c2"; // apoyo de A
const AJENO = "00000000-0000-4000-8000-0000001654c3"; // asignado de B, nada que ver con A
const ADMIN = "00000000-0000-4000-8000-0000001654c4";
const A = "00000000-0000-4000-8000-0000001654a1";
const B = "00000000-0000-4000-8000-0000001654b1";
const EJ = "30000000-0000-4000-8000-000000165401";
const PLAN_A = "40000000-0000-4000-8000-000000165401";
const PLAN_A_VIEJO = "40000000-0000-4000-8000-000000165402";
const PLAN_B = "40000000-0000-4000-8000-000000165403";
const HORARIO = "50000000-0000-4000-8000-000000165401";
// Dos sesiones con la misma fecha exacta que caen en el borde entre la página 1 y la 2 (posiciones 10 y 11).
const GEMELA_1 = "60000000-0000-4000-8000-000000165401";
const GEMELA_2 = "60000000-0000-4000-8000-000000165402";

let db: PGlite;

type Ficha = {
  historial: {
    filas: { sesion: Record<string, unknown> & { id: string; fecha: string }; series: Record<string, unknown>[] }[];
    siguiente: { fecha: string; id: string } | null;
  };
  adherencia?: { fechas: string[]; primera: string | null };
  cuestionario?: Record<string, unknown> | null;
  cuestionario_requerido?: boolean | null;
  rutinas?: { dias: { id: string; plan_id: string }[]; ejercicios_en_rutina: { dia_id: string }[] };
  total_sesiones?: number;
  marcas?: {
    mejores: { ejercicio_id: string; ejercicioNombre: string; reps: number; peso_kg: number }[];
    prs: { sesion_id: string; ejercicio_id: string; peso_kg: number }[];
  };
};

async function comoUsuario<T>(sub: string, sql: string, params: unknown[]): Promise<T> {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    const { rows } = await tx.query<{ r: T }>(sql, params);
    return rows[0]!.r;
  });
}

const ficha = (sub: string, alumno: string, sesiones: unknown = null) =>
  comoUsuario<Ficha>(sub, `SELECT public.ficha_alumno($1::uuid, $2::jsonb) AS r`, [
    alumno,
    sesiones === null ? null : JSON.stringify(sesiones),
  ]);

/** Recorre todas las páginas con el cursor, como hace el scroll de la ficha. */
async function todasLasPaginas(sub: string, alumno: string, limite: number) {
  const paginas: Ficha[] = [];
  let cursor: Ficha["historial"]["siguiente"] = null;
  do {
    const p: Ficha = await ficha(sub, alumno, { limite, cursor, solo_historial: paginas.length > 0 });
    paginas.push(p);
    cursor = p.historial.siguiente;
  } while (cursor && paginas.length < 100);
  return paginas;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await aplicarMigracion(db, SQL_MIG);
  await aplicarMigracion(db, SQL_MIG); // idempotente
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}','c1654@t'),('${APOYO}','ap1654@t'),('${AJENO}','aj1654@t'),('${ADMIN}','ad1654@t'),
      ('${A}','a1654@t'),('${B}','b1654@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id) VALUES
      ('${COACH}','c1654@t','Coach 1654','ENTRENADOR',NULL,NULL),
      ('${APOYO}','ap1654@t','Apoyo 1654','ENTRENADOR',NULL,NULL),
      ('${AJENO}','aj1654@t','Ajeno 1654','ENTRENADOR',NULL,NULL),
      ('${ADMIN}','ad1654@t','Admin 1654','ADMIN',NULL,NULL),
      ('${A}','a1654@t','Alumno A','ALUMNO','${COACH}','${APOYO}'),
      ('${B}','b1654@t','Alumno B','ALUMNO','${AJENO}',NULL)
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      profesor_apoyo_id = EXCLUDED.profesor_apoyo_id;
    UPDATE public.perfiles SET cuestionario_requerido = true WHERE id = '${A}';
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ('${EJ}','Sentadilla 1654','{PIERNAS}','${COACH}') ON CONFLICT (id) DO NOTHING;

    -- A: 140 sesiones, una por día hacia atrás desde hoy, con 3 series cada una. B: 5 sesiones.
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha)
      SELECT md5('${A}' || g)::uuid, '${A}', date_trunc('minute', now()) - make_interval(days => g)
      FROM generate_series(1, 140) g;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT md5('${A}' || g)::uuid, '${EJ}', n, 100 + g, 8, true, 'NORMAL'
      FROM generate_series(1, 140) g, generate_series(1, 3) n;
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha)
      SELECT md5('${B}' || g)::uuid, '${B}', now() - make_interval(days => g) FROM generate_series(1, 5) g;

    -- Las gemelas comparten fecha y quedan en las posiciones 10 y 11 (entre la sesión de 9 y la de 10 días).
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES
      ('${GEMELA_1}', '${A}', date_trunc('minute', now()) - interval '9 days 12 hours'),
      ('${GEMELA_2}', '${A}', date_trunc('minute', now()) - interval '9 days 12 hours');

    INSERT INTO public.alumno_cuestionario_inicial (alumno_id, objetivo_principal, dias_disponibles_semana)
      VALUES ('${A}', 'Ganar fuerza 1654', 3);

    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado) VALUES
      ('${PLAN_A}', '${COACH}', '${A}', 'Fuerza A', 'ACTIVO'),
      ('${PLAN_A_VIEJO}', '${COACH}', '${A}', 'Base A', 'INACTIVO'),
      ('${PLAN_B}', '${AJENO}', '${B}', 'Fuerza B', 'ACTIVO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden)
      SELECT md5(p || o)::uuid, p::uuid, 'Día ' || o, o
      FROM unnest(ARRAY['${PLAN_A}','${PLAN_A_VIEJO}','${PLAN_B}']) p, generate_series(1, 3) o;
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones)
      SELECT d.id, '${EJ}', 1, 3, '10' FROM public.dias_rutina d
      WHERE d.plan_id IN ('${PLAN_A}','${PLAN_A_VIEJO}','${PLAN_B}');

    INSERT INTO public.clases_horario (id, actividad, dia_semana, hora_inicio, duracion_minutos, activo)
      VALUES ('${HORARIO}', 'FUNCIONAL', 1, '18:00', 60, true);
    INSERT INTO public.clases_fijas (alumno_id, horario_id) VALUES ('${A}', '${HORARIO}');
  `);
}, 180_000);

afterAll(async () => {
  await db?.close();
});

describe("OPT-03 · ficha_alumno", () => {
  it("primera página: 10 sesiones con sus series, ordenadas de la más nueva a la más vieja, y todos los bloques", async () => {
    const f = await ficha(COACH, A);
    expect(f.historial.filas).toHaveLength(10);
    const fechas = f.historial.filas.map((x) => new Date(x.sesion.fecha).getTime());
    expect(fechas).toEqual([...fechas].sort((x, y) => y - x));
    expect(f.historial.filas[0]!.series.map((s) => s.numero_serie)).toEqual([1, 2, 3]);
    expect(f.historial.filas[0]!.series[0]!.ejercicioNombre).toBe("Sentadilla 1654");
    // Columnas que dejan de viajar; las que usa la ficha (dia_sugerido_id del cajón) siguen.
    expect(f.historial.filas[0]!.sesion).not.toHaveProperty("created_at");
    expect(f.historial.filas[0]!.sesion).toHaveProperty("dia_sugerido_id");
    expect(f.historial.filas[0]!.series[0]).not.toHaveProperty("created_at");
    expect(f.historial.siguiente).not.toBeNull();

    expect(f.adherencia!.fechas).toHaveLength(142);
    expect(f.adherencia!.primera).not.toBeNull();
    expect(f.cuestionario!.objetivo_principal).toBe("Ganar fuerza 1654");
    expect(f.cuestionario_requerido).toBe(true);
  });

  it("rutinas trae solo los planes del alumno (activo e inactivo), nunca los de otro", async () => {
    const f = await ficha(COACH, A);
    const planes = new Set(f.rutinas!.dias.map((d) => d.plan_id));
    expect(planes).toEqual(new Set([PLAN_A, PLAN_A_VIEJO]));
    expect(f.rutinas!.dias).toHaveLength(6);
    expect(f.rutinas!.ejercicios_en_rutina).toHaveLength(6);
  });

  it("el historial pagina por clave: con el cursor y solo_historial no repite sesiones ni trae los otros bloques", async () => {
    const p1 = await ficha(COACH, A, { limite: 20 });
    const p2 = await ficha(COACH, A, { limite: 20, cursor: p1.historial.siguiente, solo_historial: true });
    expect(p1.historial.filas).toHaveLength(20);
    expect(p2.historial.filas).toHaveLength(20);
    const ids1 = new Set(p1.historial.filas.map((x) => x.sesion.id));
    expect(p2.historial.filas.some((x) => ids1.has(x.sesion.id))).toBe(false);
    expect(Object.keys(p2).sort()).toEqual(["historial"]);
  });

  it("dos sesiones con la misma fecha en el borde de página no se pierden ni se repiten", async () => {
    const paginas = await todasLasPaginas(COACH, A, 10);
    const ids = paginas.flatMap((p) => p.historial.filas.map((x) => x.sesion.id));
    expect(ids).toHaveLength(142);
    expect(new Set(ids).size).toBe(142);
    expect(ids).toContain(GEMELA_1);
    expect(ids).toContain(GEMELA_2);
    // El borde cae entre las gemelas: una cierra la página 1 y la otra abre la 2.
    const p1 = paginas[0]!.historial.filas.map((x) => x.sesion.id);
    const p2 = paginas[1]!.historial.filas.map((x) => x.sesion.id);
    expect(p1.at(-1) === GEMELA_2 || p1.at(-1) === GEMELA_1).toBe(true);
    expect(p2[0] === GEMELA_1 || p2[0] === GEMELA_2).toBe(true);
    expect(paginas.at(-1)!.historial.siguiente).toBeNull();
  });

  it("el entrenador de apoyo y el ADMIN ven la ficha; un entrenador ajeno recibe 42501", async () => {
    expect((await ficha(APOYO, A)).historial.filas).toHaveLength(10);
    expect((await ficha(ADMIN, A)).historial.filas).toHaveLength(10);
    await expect(ficha(AJENO, A)).rejects.toMatchObject({ code: "42501" });
    // El alumno tampoco usa esta RPC (ni para sí mismo ni para otro).
    await expect(ficha(A, B)).rejects.toMatchObject({ code: "42501" });
  });

  it("un cursor incompleto se rechaza en vez de devolver una página vacía", async () => {
    await expect(ficha(COACH, A, { cursor: { fecha: "2026-01-01T00:00:00Z" } })).rejects.toMatchObject({
      code: "22023",
    });
  });

  it("alumno sin cuestionario: cuestionario null y la bandera del perfil", async () => {
    const f = await ficha(AJENO, B);
    expect(f.cuestionario).toBeNull();
    expect(f.cuestionario_requerido).toBe(false);
    expect(f.historial.filas).toHaveLength(5);
    expect(f.historial.siguiente).toBeNull();
  });

  it("es SECURITY INVOKER y no la puede llamar anon", async () => {
    const r = await db.query<{ prosecdef: boolean; anon: boolean }>(
      `SELECT prosecdef, has_function_privilege('anon', oid, 'EXECUTE') AS anon FROM pg_proc
        WHERE oid IN ('public.ficha_alumno(uuid, jsonb)'::regprocedure, 'public.clases_fijas_alumno(uuid)'::regprocedure)`,
    );
    expect(r.rows).toHaveLength(2);
    expect(r.rows.every((x) => x.prosecdef === false && x.anon === false)).toBe(true);
  });
});

describe("OPT-03 · totales y marcas de todo el historial (decisión de Gabriel)", () => {
  it("total_sesiones cuenta todas las sesiones, no la página", async () => {
    const f = await ficha(COACH, A);
    expect(f.historial.filas).toHaveLength(10);
    expect(f.total_sesiones).toBe(142);
  });

  it("mejores: el mejor peso por (ejercicio, reps) de todo el historial, aunque esté fuera de la página", async () => {
    const f = await ficha(COACH, A);
    // A hizo 3 series de 8 reps por sesión con 100 + días atrás: la mejor es la más vieja (140 días, 240 kg).
    expect(f.marcas!.mejores).toEqual([{ ejercicio_id: EJ, ejercicioNombre: "Sentadilla 1654", reps: 8, peso_kg: 240 }]);
    // Ninguna sesión de A superó a las anteriores (el peso baja con el tiempo).
    expect(f.marcas!.prs).toEqual([]);
  });

  it("prs: marca solo las sesiones que superaron su mejor peso anterior (la primera no cuenta)", async () => {
    // B, de la más vieja a la más nueva: 100, 90, 110, 105, 120 kg → PR en la de 110 y en la de 120.
    await db.exec(`
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      VALUES (md5('${B}' || 5)::uuid, '${EJ}', 1, 100, 5, true, 'NORMAL'),
             (md5('${B}' || 4)::uuid, '${EJ}', 1, 90, 5, true, 'NORMAL'),
             (md5('${B}' || 3)::uuid, '${EJ}', 1, 110, 3, true, 'NORMAL'),
             (md5('${B}' || 2)::uuid, '${EJ}', 1, 105, 5, true, 'NORMAL'),
             (md5('${B}' || 1)::uuid, '${EJ}', 1, 120, 2, true, 'NORMAL');
    `);
    const { rows } = await db.query<{ id: string; g: number }>(
      `SELECT md5('${B}' || g)::uuid::text AS id, g FROM generate_series(1, 5) g`,
    );
    const sesion = (g: number) => rows.find((x) => x.g === g)!.id;
    const f = await ficha(AJENO, B);
    expect(f.total_sesiones).toBe(5);
    expect([...f.marcas!.prs].sort((x, y) => x.peso_kg - y.peso_kg)).toEqual([
      { sesion_id: sesion(3), ejercicio_id: EJ, peso_kg: 110 },
      { sesion_id: sesion(1), ejercicio_id: EJ, peso_kg: 120 },
    ]);
    // Mejor peso por reps: 5 reps → 105 (no 100 ni 90), 3 → 110, 2 → 120.
    const porReps = Object.fromEntries(f.marcas!.mejores.map((m) => [m.reps, Number(m.peso_kg)]));
    expect(porReps).toEqual({ 2: 120, 3: 110, 5: 105 });
  });

  it("solo_historial no recalcula totales ni marcas", async () => {
    const f = await ficha(COACH, A, { solo_historial: true });
    expect(f).not.toHaveProperty("total_sesiones");
    expect(f).not.toHaveProperty("marcas");
  });
});

describe("OPT-03 · clases_fijas_alumno", () => {
  it("devuelve las fijas con su horario y el cupo en 1 llamada", async () => {
    const r = await comoUsuario<{ fijas: Record<string, unknown>[]; cupo: unknown[] }>(
      COACH,
      `SELECT public.clases_fijas_alumno($1::uuid) AS r`,
      [A],
    );
    expect(r.fijas).toHaveLength(1);
    expect(r.fijas[0]).toMatchObject({ horario_id: HORARIO, actividad: "FUNCIONAL", dia_semana: 1, hora_inicio: "18:00:00" });
    expect(Array.isArray(r.cupo)).toBe(true);
  });

  // GOZS-1666 (nota de QA en #1177): `Array.isArray(r.cupo)` también pasa con el cupo vacío. Con una actividad
  // sin días fijos, el cupo trae una fila con la forma de `CupoClasesAlumno`.
  it("con una actividad sin días fijos, el cupo trae la fila del ciclo con la forma de CupoClasesAlumno", async () => {
    await db.query(
      `INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre, sin_dias_fijos)
       VALUES ($1::uuid, 'BOXEO', 2, false, true)`,
      [A],
    );
    try {
      const r = await comoUsuario<{ cupo: Record<string, unknown>[] }>(
        COACH,
        `SELECT public.clases_fijas_alumno($1::uuid) AS r`,
        [A],
      );
      expect(r.cupo).toHaveLength(1);
      expect(r.cupo[0]).toEqual({
        actividad: "BOXEO",
        pase_libre: false,
        cupo_mensual: expect.any(Number),
        clases_usadas: 0,
        clases_restantes: expect.any(Number),
        ciclo_inicio: expect.stringMatching(/^\d{4}-\d{2}-\d{2}/),
        ciclo_fin: expect.stringMatching(/^\d{4}-\d{2}-\d{2}/),
      });
      expect(r.cupo[0]!.clases_restantes).toBe(r.cupo[0]!.cupo_mensual);
    } finally {
      await db.query(`DELETE FROM public.alumno_actividades WHERE alumno_id = $1::uuid AND actividad = 'BOXEO'`, [A]);
    }
  });

  it("es INVOKER: devuelve lo mismo que la lectura directa bajo la RLS vigente (sin abrir nada nuevo)", async () => {
    // La política de clases_fijas deja leer a todo el staff (la Agenda lo usa); la RPC no amplía ni recorta eso.
    for (const sub of [COACH, AJENO, B]) {
      const r = await comoUsuario<{ fijas: { id: string }[] }>(sub, `SELECT public.clases_fijas_alumno($1::uuid) AS r`, [A]);
      const directa = await comoUsuario<string[] | null>(
        sub,
        `SELECT array_agg(id::text ORDER BY id) AS r FROM public.clases_fijas WHERE alumno_id = $1::uuid`,
        [A],
      );
      expect(r.fijas.map((f) => f.id).sort()).toEqual(directa ?? []);
    }
  });
});
