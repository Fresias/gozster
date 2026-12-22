import * as fs from "node:fs";
import * as path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, listarMigraciones, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1445 (T-21a, ADR-006): `vista_alumnos(p_cursor, p_limite, p_filtro)` pagina el directorio de
// Alumnos con keyset por (nombre_completo, id). La búsqueda va al servidor y RLS sigue decidiendo.

const COACH = "00000000-0000-0000-0000-00000000c1a5";
const OTRO_COACH = "00000000-0000-0000-0000-00000000c2a5";
const APOYO = "00000000-0000-0000-0000-00000000c3a5";
const ALUMNO_BUSCADO = "00000000-0000-0000-0000-0000000b05ca";
const ALUMNO_PLAN = "00000000-0000-0000-0000-0000000b07a1";
const ALUMNO_APOYADO = "00000000-0000-0000-0000-0000000b0a90";
// Tres homónimos: con página de 2 el borde cae entre ellos (escenario trampa).
const MISMO_1 = "00000000-0000-0000-0000-00000000aa01";
const MISMO_2 = "00000000-0000-0000-0000-00000000aa02";
const MISMO_3 = "00000000-0000-0000-0000-00000000aa03";

type Pagina = {
  filas: Array<{ id: string; nombre_completo: string; profesor_asignado_id: string | null; plan_activo: { id: string; nombre: string } | null }>;
  siguiente: { nombre: string; id: string } | null;
};

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function vista(sub: string, cursor: unknown = null, limite: number | null = null, filtro: unknown = null): Promise<Pagina> {
  const r = await como<{ v: Pagina }>(sub, `SELECT public.vista_alumnos($1::jsonb, $2::int, $3::jsonb) AS v`, [
    cursor === null ? null : JSON.stringify(cursor),
    limite,
    filtro === null ? null : JSON.stringify(filtro),
  ]);
  return r.rows[0]!.v;
}

async function recorrer(sub: string, limite: number, filtro: unknown = null): Promise<string[]> {
  const ids: string[] = [];
  let cursor: unknown = null;
  for (let i = 0; i < 1000; i++) {
    const p = await vista(sub, cursor, limite, filtro);
    ids.push(...p.filas.map((f) => f.id));
    if (!p.siguiente) return ids;
    cursor = p.siguiente;
  }
  throw new Error("la paginación no termina");
}

// uuid determinista por prefijo y número (los de esta suite no chocan con el resto del seed).
const uid = (prefijo: string, n: number) => `${prefijo}-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("GOZS-1445 · vista_alumnos con keyset", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH}', 'c1@t'), ('${OTRO_COACH}', 'c2@t'), ('${APOYO}', 'c3@t'),
        ('${ALUMNO_BUSCADO}', 'buscado@t'), ('${ALUMNO_PLAN}', 'plan@t'), ('${ALUMNO_APOYADO}', 'apoyado@t'),
        ('${MISMO_1}', 'm1@t'), ('${MISMO_2}', 'm2@t'), ('${MISMO_3}', 'm3@t');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, acceso_financiero) VALUES
        ('${COACH}', 'c1@t', 'Coach Uno', 'ENTRENADOR', true),
        ('${OTRO_COACH}', 'c2@t', 'Coach Dos', 'ENTRENADOR', false),
        ('${APOYO}', 'c3@t', 'Coach Apoyo', 'ENTRENADOR', false)
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
        acceso_financiero = EXCLUDED.acceso_financiero;

      -- Volumen: 200 alumnos del coach y 3000 de otro (la tabla grande que no se debe recorrer).
      INSERT INTO auth.users (id, email)
        SELECT ('a1a50000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'v' || g || '@t' FROM generate_series(1, 197) g;
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id)
        SELECT ('a1a50000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'v' || g || '@t',
               'Alumno ' || lpad(g::text, 3, '0'), 'ALUMNO', '${COACH}'
        FROM generate_series(1, 197) g
      ON CONFLICT (id) DO UPDATE SET profesor_asignado_id = EXCLUDED.profesor_asignado_id, nombre_completo = EXCLUDED.nombre_completo;
      INSERT INTO auth.users (id, email)
        SELECT ('b2b50000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'o' || g || '@t' FROM generate_series(1, 3000) g;
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id)
        SELECT ('b2b50000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid, 'o' || g || '@t',
               'Ajeno ' || lpad(g::text, 4, '0'), 'ALUMNO', '${OTRO_COACH}'
        FROM generate_series(1, 3000) g
      ON CONFLICT (id) DO UPDATE SET profesor_asignado_id = EXCLUDED.profesor_asignado_id, nombre_completo = EXCLUDED.nombre_completo;

      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, profesor_apoyo_id) VALUES
        ('${ALUMNO_BUSCADO}', 'buscado@t', 'Zoe Buscada', 'ALUMNO', '${COACH}', NULL),
        ('${ALUMNO_PLAN}', 'plan@t', 'Yago Conplan', 'ALUMNO', '${COACH}', NULL),
        ('${ALUMNO_APOYADO}', 'apoyado@t', 'Bruno Apoyado', 'ALUMNO', '${OTRO_COACH}', '${APOYO}'),
        ('${MISMO_1}', 'm1@t', 'Ana Igual', 'ALUMNO', '${OTRO_COACH}', NULL),
        ('${MISMO_2}', 'm2@t', 'Ana Igual', 'ALUMNO', '${OTRO_COACH}', NULL),
        ('${MISMO_3}', 'm3@t', 'Ana Igual', 'ALUMNO', '${OTRO_COACH}', NULL)
      ON CONFLICT (id) DO UPDATE SET nombre_completo = EXCLUDED.nombre_completo,
        profesor_asignado_id = EXCLUDED.profesor_asignado_id, profesor_apoyo_id = EXCLUDED.profesor_apoyo_id;

      INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre, estado)
        VALUES ('${COACH}', '${ALUMNO_PLAN}', 'Hipertrofia Otoño', 'ACTIVO');
      ANALYZE;
    `);
  });

  it("GIVEN 200 alumnos WHEN se abre la vista THEN bajan 50 y el resto llega página a página, sin ajenos", async () => {
    const p = await vista(COACH);
    expect(p.filas).toHaveLength(50);
    expect(p.siguiente).toEqual({ orden: "nombre", nombre: p.filas[49]!.nombre_completo, id: p.filas[49]!.id });

    const ids = await recorrer(COACH, 50);
    expect(ids).toHaveLength(199);
    expect(new Set(ids).size).toBe(199);
    expect(ids).not.toContain(ALUMNO_APOYADO);
    expect(ids).not.toContain(MISMO_1);
  });

  it("el límite se acota a [1, 100] y por defecto es 50", async () => {
    expect((await vista(COACH, null, 500)).filas).toHaveLength(100);
    expect((await vista(COACH, null, 0)).filas).toHaveLength(1);
  });

  it("las filas vienen ordenadas por nombre y traen el plan activo", async () => {
    const ids = await recorrer(COACH, 100);
    const r = await db.query<{ id: string }>(
      `SELECT id FROM public.perfiles WHERE profesor_asignado_id = $1 ORDER BY nombre_completo, id`,
      [COACH],
    );
    expect(ids).toEqual(r.rows.map((x) => x.id));

    const yago = (await vista(COACH, null, 5, { q: "yago" })).filas;
    expect(yago.map((f) => f.plan_activo?.nombre)).toEqual(["Hipertrofia Otoño"]);
  });

  it("GIVEN la misma página pedida dos veces con el mismo cursor THEN mismas filas, aunque haya un alta intermedia", async () => {
    const primera = await vista(COACH);
    const a = await vista(COACH, primera.siguiente);
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${uid("a1a5ffff", 1)}', 'alta@t');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id)
        VALUES ('${uid("a1a5ffff", 1)}', 'alta@t', 'Aaron Alta', 'ALUMNO', '${COACH}')
        ON CONFLICT (id) DO UPDATE SET profesor_asignado_id = EXCLUDED.profesor_asignado_id, nombre_completo = EXCLUDED.nombre_completo;
    `);
    const b = await vista(COACH, primera.siguiente);
    expect(b.filas.map((f) => f.id)).toEqual(a.filas.map((f) => f.id));
    expect(b.siguiente).toEqual(a.siguiente);
    await db.exec(`DELETE FROM public.perfiles WHERE id = '${uid("a1a5ffff", 1)}'; DELETE FROM auth.users WHERE id = '${uid("a1a5ffff", 1)}';`);
  });

  it("TRAMPA: homónimos en el borde de una página no se repiten ni se pierden (el cursor lleva id)", async () => {
    const ids = await recorrer(OTRO_COACH, 2, { q: "Ana Igual" });
    expect(ids).toEqual([MISMO_1, MISMO_2, MISMO_3]);
  });

  it("TRAMPA: la búsqueda va al servidor y encuentra a un alumno que no está en la primera página", async () => {
    const primera = await vista(COACH);
    expect(primera.filas.map((f) => f.id)).not.toContain(ALUMNO_BUSCADO);

    for (const q of ["buscada", "BUSCADO@T", "zoe"]) {
      const p = await vista(COACH, null, 50, { q });
      expect(p.filas.map((f) => f.id)).toEqual([ALUMNO_BUSCADO]);
      expect(p.siguiente).toBeNull();
    }
    // También por el nombre del plan activo, como el buscador del directorio.
    expect((await vista(COACH, null, 50, { q: "otoño" })).filas.map((f) => f.id)).toEqual([ALUMNO_PLAN]);
    // Los comodines de LIKE se buscan como texto.
    expect((await vista(COACH, null, 50, { q: "%" })).filas).toEqual([]);
    // Vacío o en blanco no filtra.
    expect((await vista(COACH, null, 50, { q: "   " })).filas).toHaveLength(50);
  });

  it("aislamiento: otro coach no ve los alumnos del coach ni por búsqueda; el apoyo ve a su apoyado", async () => {
    expect((await vista(OTRO_COACH, null, 50, { q: "zoe" })).filas).toEqual([]);
    expect((await recorrer(APOYO, 50)).sort()).toEqual([ALUMNO_APOYADO]);
    expect((await vista(ALUMNO_BUSCADO)).filas.map((f) => f.id)).toEqual([ALUMNO_BUSCADO]);
  });

  it("un cursor incompleto se rechaza", async () => {
    await expect(vista(COACH, { nombre: "Alumno 010" })).rejects.toThrow(/cursor/);
  });

  it("GIVEN el seed de volumen THEN la vista usa índices y no recorre perfiles con seq scan", async () => {
    const leer = async () =>
      (
        await db.query<{ seq: number; idx: number }>(
          `SELECT seq_scan::int AS seq, idx_scan::int AS idx FROM pg_stat_user_tables WHERE relid = 'public.perfiles'::regclass`,
        )
      ).rows[0]!;
    await db.exec(`SET stats_fetch_consistency = none`);
    await db.query(`SELECT pg_stat_force_next_flush()`);
    const antes = await leer();
    const primera = await vista(COACH);
    await vista(COACH, primera.siguiente);
    await vista(COACH, null, 50, { q: "zoe" });
    // Filtros en la base (GOZS-1445, opción (a)): cuota, actividad, pestaña de baja y contadores.
    await vista(COACH, null, 50, { pestana: "activos", cuota: "pendiente" });
    await vista(COACH, null, 50, { pestana: "activos", actividad: "BOXEO", sin_entrenar: true });
    await vista(COACH, null, 50, { pestana: "baja" });
    await como(COACH, `SELECT public.contar_alumnos('{"pestana":"activos"}'::jsonb)`);
    await db.query(`SELECT pg_stat_force_next_flush()`);
    const despues = await leer();
    expect(despues.seq - antes.seq).toBe(0);
    expect(despues.idx - antes.idx).toBeGreaterThan(0);
  });
});

// GOZS-1709: la cuota del resumen depende del día de Argentina, así que el job que lo recalcula tiene
// que correr al empezar ese día. PGlite toma `now()` de `Date`: el reloj falso mueve también la base.
describe("GOZS-1709 · la cuota del directorio cambia de día a la medianoche de Argentina", () => {
  const JOB = "gozster_reconciliar_directorio_alumnos";
  const COACH_1709 = "17090000-0000-4000-8000-0000000000c0";
  const DEBE = "17090000-0000-4000-8000-0000000000a1"; // cobro que vence el 9
  const TERMINA = "17090000-0000-4000-8000-0000000000a2"; // contratación que termina el 9, sin cobros
  const RENUEVA = "17090000-0000-4000-8000-0000000000a3"; // termina el 12: el job diario le genera la cuota

  // Agenda de pg_cron que dejan las migraciones: se ejecutan en orden sus bloques DO que nombran el job.
  async function agendar() {
    for (const archivo of listarMigraciones()) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8");
      for (const [bloque] of sql.matchAll(/^DO \$\$[\s\S]*?^END;?\s*\$\$;/gm)) {
        if (bloque.includes(`'${JOB}'`)) await db.exec(bloque);
      }
    }
  }

  async function agenda() {
    return (await db.query<{ schedule: string; command: string }>(`SELECT schedule, command FROM cron.job WHERE jobname = $1`, [JOB])).rows;
  }

  // Corre el job a su hora (UTC) del 10/3 solo si esa hora ya pasó en `hasta`, y deja el reloj en `hasta`.
  async function avanzarHasta(hasta: string) {
    const [{ schedule, command }] = (await agenda()) as [{ schedule: string; command: string }];
    const [minuto, hora] = schedule.split(" ").map(Number) as [number, number];
    const corrida = new Date(Date.UTC(2027, 2, 10, hora, minuto));
    if (corrida <= new Date(hasta)) {
      vi.setSystemTime(corrida);
      await db.exec(command);
    }
    vi.setSystemTime(new Date(hasta));
  }

  async function cuotas() {
    const filas = (await vista(COACH_1709)).filas as unknown as Array<{ id: string; cuota: string }>;
    return Object.fromEntries(filas.map((f) => [f.id, f.cuota]));
  }

  // `v_estado_alumno` con el vocabulario del directorio (POR_VENCER se muestra AL_DIA).
  async function estados() {
    const r = await como<{ id: string; cuota: string }>(
      COACH_1709,
      `SELECT alumno_id AS id, CASE estado WHEN 'POR_VENCER' THEN 'AL_DIA' WHEN 'SIN_CONTRATACION' THEN 'SIN_PLAN' ELSE estado END AS cuota
       FROM public.v_estado_alumno WHERE profesor_asignado_id = '${COACH_1709}'`,
    );
    return Object.fromEntries(r.rows.map((f) => [f.id, f.cuota]));
  }

  beforeAll(async () => {
    db = await crearDbMigrada();
    // PGlite no trae pg_cron: esquema de prueba con la misma semántica (`schedule` con nombre reprograma).
    await db.exec(`
      SET allow_system_table_mods = on;
      INSERT INTO pg_extension (oid, extname, extowner, extnamespace, extrelocatable, extversion)
        VALUES (99999, 'pg_cron', 10, 11, false, '1.6');
      RESET allow_system_table_mods;
      CREATE SCHEMA cron;
      CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text);
      CREATE FUNCTION cron.schedule(n text, s text, c text) RETURNS bigint LANGUAGE sql AS $f$
        INSERT INTO cron.job (jobname, schedule, command) VALUES (n, s, c)
        ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command RETURNING jobid $f$;
      CREATE FUNCTION cron.unschedule(n text) RETURNS boolean LANGUAGE sql AS $f$
        DELETE FROM cron.job WHERE jobname = n RETURNING true $f$;
    `);
    await agendar();

    // 9/3/2027 20:00 de Argentina: nadie debe nada todavía.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-09T23:00:00Z") });
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH_1709}', 'c1709@t'), ('${DEBE}', 'a1@1709'), ('${TERMINA}', 'a2@1709'), ('${RENUEVA}', 'a3@1709');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, acceso_financiero) VALUES
        ('${COACH_1709}', 'c1709@t', 'Coach 1709', 'ENTRENADOR', NULL, true),
        ('${DEBE}', 'a1@1709', 'Debe', 'ALUMNO', '${COACH_1709}', false),
        ('${TERMINA}', 'a2@1709', 'Termina', 'ALUMNO', '${COACH_1709}', false),
        ('${RENUEVA}', 'a3@1709', 'Renueva', 'ALUMNO', '${COACH_1709}', false)
      ON CONFLICT (id) DO UPDATE SET nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
        profesor_asignado_id = EXCLUDED.profesor_asignado_id, acceso_financiero = EXCLUDED.acceso_financiero;
      INSERT INTO public.contrataciones (id, alumno_id, estado, dia_vencimiento, fecha_inicio, fecha_fin, precio_pactado, dias_aviso_previo) VALUES
        ('17090000-0000-4000-8000-0000000000b1', '${DEBE}', 'VIGENTE', 9, '2027-03-01', '2027-03-31', 100, 3),
        ('17090000-0000-4000-8000-0000000000b2', '${TERMINA}', 'VIGENTE', 9, '2027-02-09', '2027-03-09', NULL, 3),
        ('17090000-0000-4000-8000-0000000000b3', '${RENUEVA}', 'VIGENTE', 12, '2027-02-12', '2027-03-12', 100, 3);
      INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
        VALUES ('17090000-0000-4000-8000-0000000000b1', '${DEBE}', '2027-03-01', 100, '2027-03-09', 'PENDIENTE');
    `);
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("GIVEN las migraciones aplicadas una o dos veces THEN queda un solo job, a las 03:00 UTC (00:00 AR) y con el mismo comando", async () => {
    const esperado = [{ schedule: "0 3 * * *", command: "SELECT private.reconciliar_directorio_alumnos();" }];
    expect(await agenda()).toEqual(esperado);
    await agendar();
    expect(await agenda()).toEqual(esperado);
  });

  it("GIVEN un cobro que venció ayer en Argentina WHEN se consulta a las 00:30 AR THEN la cuota coincide con v_estado_alumno", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-10T02:59:00Z") }); // 23:59 AR del 9
    const antes = { [DEBE]: "PENDIENTE", [TERMINA]: "AL_DIA", [RENUEVA]: "AL_DIA" };
    expect(await cuotas()).toEqual(antes);
    expect(await estados()).toEqual(antes);

    await avanzarHasta("2027-03-10T03:30:00Z"); // 00:30 AR del 10
    const despues = { [DEBE]: "VENCIDA", [TERMINA]: "VENCIDA", [RENUEVA]: "AL_DIA" };
    expect(await estados()).toEqual(despues);
    expect(await cuotas()).toEqual(despues);
  });

  it("GIVEN el resumen ya recalculado WHEN después corre el job diario de contrataciones THEN los triggers dejan la cuota al día", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-03-10T03:00:00Z") });
    await db.exec(`SELECT private.reconciliar_directorio_alumnos()`);
    expect((await cuotas())[RENUEVA]).toBe("AL_DIA");

    vi.setSystemTime(new Date("2027-03-10T06:05:00Z"));
    await db.exec(`SELECT public.job_diario_contrataciones()`);
    const despues = { [DEBE]: "VENCIDA", [TERMINA]: "VENCIDA", [RENUEVA]: "PENDIENTE" };
    expect(await estados()).toEqual(despues);
    expect(await cuotas()).toEqual(despues);
  });
});
