import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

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
