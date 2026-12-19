import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1653 (OPT-13): historial del alumno paginado por cursor (fecha DESC, id DESC) con `records`
// calculados en el servidor contra todo el historial. Escenario trampa: con páginas, contar récords en
// el teléfono deja sin comparar a la sesión más vieja de cada página y el número cambia según cuántas
// páginas se cargaron.

const id = (n: number) => `00000000-0000-4000-8000-${(0x1653800 + n).toString(16).padStart(12, "0")}`;
const COACH = id(0xc1);
const A = id(0xa1); // 45 sesiones, el peso sube en cada una
const B = id(0xb1); // 140 sesiones
const EJ_1 = id(0xe1);
const EJ_2 = id(0xe2);
const BASE = "2026-06-01T12:00:00Z";
// Dos sesiones de A con la misma fecha, en la posición 20 y 21 del orden: el borde de la primera página.
const EMPATE = "2026-06-26T12:00:00Z";

type Serie = { id: string; sesion_id: string; ejercicio_id: string; ejercicio_nombre: string | null; peso_kg: number; set_type: string };
type Sesion = { id: string; alumno_id: string; fecha: string; estado: string; records: number; series: Serie[] };
type Pagina = { sesiones: Sesion[]; siguiente: { fecha: string; id: string } | null };

let db: PGlite;

function como<T>(uid: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    if (uid) {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: uid, role: "authenticated" }),
      ]);
      await tx.query(`SET LOCAL ROLE authenticated`);
    } else {
      await tx.query(`SET LOCAL ROLE anon`);
    }
    return tx.query<T>(sql, params);
  });
}

async function pagina(uid: string, cursor: Pagina["siguiente"], limite: number): Promise<Pagina> {
  const r = await como<{ r: Pagina }>(
    uid,
    `SELECT public.historial_sesiones_alumno($1::timestamptz, $2::uuid, $3) AS r`,
    [cursor?.fecha ?? null, cursor?.id ?? null, limite],
  );
  return r.rows[0]!.r;
}

async function recorrer(uid: string, limite: number) {
  const paginas: Pagina[] = [];
  let cursor: Pagina["siguiente"] = null;
  do {
    const p = await pagina(uid, cursor, limite);
    paginas.push(p);
    cursor = p.siguiente;
  } while (cursor && paginas.length < 100);
  return paginas;
}

/** Misma regla que contarRecordsPorSesion, sobre TODO el historial del alumno (independiente de la RPC). */
async function recordsHistorialCompleto(uid: string): Promise<Map<string, number>> {
  const r = await db.query<{ sesion_id: string; ejercicio_id: string; fecha: string; mejor: number }>(
    `SELECT rs.sesion_id, rs.ejercicio_id, s.fecha::text AS fecha, max(rs.peso_kg)::float8 AS mejor
       FROM public.registro_series rs JOIN public.registro_sesiones s ON s.id = rs.sesion_id
      WHERE s.alumno_id = $1 AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W','WARMUP')
      GROUP BY 1, 2, 3`,
    [uid],
  );
  const sesiones = await db.query<{ id: string }>(
    `SELECT id FROM public.registro_sesiones WHERE alumno_id = $1 ORDER BY fecha, id`,
    [uid],
  );
  const maxPrevio = new Map<string, number>();
  const res = new Map<string, number>();
  for (const { id: sid } of sesiones.rows) {
    let n = 0;
    for (const f of r.rows.filter((x) => x.sesion_id === sid)) {
      const previo = maxPrevio.get(f.ejercicio_id);
      if (previo !== undefined && f.mejor > previo) n += 1;
      maxPrevio.set(f.ejercicio_id, Math.max(previo ?? 0, f.mejor));
    }
    res.set(sid, n);
  }
  return res;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}','c@h1653'),('${A}','a@h1653'),('${B}','b@h1653');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${COACH}','c@h1653','Coach H1653','ENTRENADOR',NULL),
      ('${A}','a@h1653','Alumna H1653','ALUMNO','${COACH}'),
      ('${B}','b@h1653','Alumno H1653','ALUMNO','${COACH}')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_1}','Sentadilla H1653'),('${EJ_2}','Press H1653')
    ON CONFLICT (id) DO NOTHING;
    -- A: 45 sesiones diarias; las de g = 25 y 26 comparten fecha (quedan 20.ª y 21.ª desde la más nueva).
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado)
      SELECT md5('ha1653' || g)::uuid, '${A}',
             CASE WHEN g IN (25, 26) THEN timestamptz '${EMPATE}' ELSE timestamptz '${BASE}' + make_interval(days => g) END,
             'COMPLETADA'
        FROM generate_series(1, 45) g;
    -- Sentadilla sube en cada sesión (récord en todas menos la primera). Press sube cada 3 sesiones.
    -- Una aproximación pesada por sesión que no debe contar.
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT md5('ha1653' || g)::uuid, '${EJ_1}'::uuid, n, 50 + g, 8, true, 'NORMAL' FROM generate_series(1, 45) g, generate_series(1, 2) n
      UNION ALL
      SELECT md5('ha1653' || g)::uuid, '${EJ_2}'::uuid, 1, 30 + (g / 3), 8, true, 'NORMAL' FROM generate_series(1, 45) g
      UNION ALL
      SELECT md5('ha1653' || g)::uuid, '${EJ_2}'::uuid, 2, 999, 3, true, 'WARMUP' FROM generate_series(1, 45) g;
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado)
      SELECT md5('hb1653' || g)::uuid, '${B}', timestamptz '${BASE}' + make_interval(hours => g), 'COMPLETADA'
        FROM generate_series(1, 140) g;
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
      SELECT md5('hb1653' || g)::uuid, '${EJ_1}', 1, 40 + (g % 7), 8, true, 'NORMAL' FROM generate_series(1, 140) g;
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("historial_sesiones_alumno (OPT-13)", () => {
  it("140 sesiones en 7 páginas de 20, sin repetidos ni huecos, y siguiente null en la última", async () => {
    const paginas = await recorrer(B, 20);
    expect(paginas).toHaveLength(7);
    expect(paginas.map((p) => p.sesiones.length)).toEqual([20, 20, 20, 20, 20, 20, 20]);
    expect(paginas.at(-1)!.siguiente).toBeNull();
    expect(paginas.slice(0, -1).every((p) => p.siguiente !== null)).toBe(true);
    const ids = paginas.flatMap((p) => p.sesiones.map((s) => s.id));
    expect(new Set(ids).size).toBe(140);
    const fechas = paginas.flatMap((p) => p.sesiones.map((s) => Date.parse(s.fecha)));
    expect(fechas).toEqual([...fechas].sort((a, b) => b - a));
  });

  it("dos sesiones con la misma fecha en el borde de la página no se repiten ni se pierden", async () => {
    const primera = await pagina(A, null, 20);
    const empatadas = primera.sesiones.filter((s) => Date.parse(s.fecha) === Date.parse(EMPATE));
    expect(empatadas).toHaveLength(1); // una en la página 1 y la otra en la 2
    const segunda = await pagina(A, primera.siguiente, 20);
    expect(segunda.sesiones.filter((s) => Date.parse(s.fecha) === Date.parse(EMPATE))).toHaveLength(1);
    const ids = (await recorrer(A, 20)).flatMap((p) => p.sesiones.map((s) => s.id));
    expect(ids).toHaveLength(45);
    expect(new Set(ids).size).toBe(45);
  });

  it("trampa: records es el mismo con páginas de 5 o de 50 e igual al cálculo sobre todo el historial", async () => {
    const esperado = await recordsHistorialCompleto(A);
    const de5 = new Map((await recorrer(A, 5)).flatMap((p) => p.sesiones.map((s) => [s.id, s.records] as const)));
    const de50 = new Map((await recorrer(A, 50)).flatMap((p) => p.sesiones.map((s) => [s.id, s.records] as const)));
    expect(de5.size).toBe(45);
    expect(Object.fromEntries(de5)).toEqual(Object.fromEntries(esperado));
    expect(Object.fromEntries(de50)).toEqual(Object.fromEntries(esperado));
    const suma = [...de5.values()].reduce((a, b) => a + b, 0);
    expect(suma).toBe([...esperado.values()].reduce((a, b) => a + b, 0));
    // La sesión más vieja de cada página de 5 tiene historial anterior: su récord no queda en 0.
    const paginas5 = await recorrer(A, 5);
    for (const p of paginas5.slice(0, -1)) expect(p.sesiones.at(-1)!.records).toBeGreaterThan(0);
  });

  it("devuelve las columnas del componente, el nombre del ejercicio y acota el límite a 1..50", async () => {
    const p = await pagina(A, null, 1);
    const s = p.sesiones[0]!;
    expect(Object.keys(s).sort()).toEqual(
      [
        "alumno_id", "dia_id", "dia_sugerido_id", "duracion_minutos", "effective_volume_kg", "estado", "fecha", "id",
        "motivo_cambio_dia", "records", "series", "volumen_total_kg",
      ].sort(),
    );
    expect(s.series.find((x) => x.ejercicio_id === EJ_1)!.ejercicio_nombre).toBe("Sentadilla H1653");
    expect((await pagina(B, null, 500)).sesiones).toHaveLength(50);
    expect((await pagina(B, null, 0)).sesiones).toHaveLength(1);
  });

  it("otro alumno no recibe sesiones ajenas y anon no puede ejecutar", async () => {
    const deB = (await recorrer(B, 50)).flatMap((p) => p.sesiones);
    expect(deB.every((s) => s.alumno_id === B)).toBe(true);
    let codigo: string | undefined;
    try {
      await como(null, `SELECT public.historial_sesiones_alumno()`);
    } catch (e) {
      codigo = (e as { code?: string }).code;
    }
    expect(codigo).toBe("42501");
  });
});
