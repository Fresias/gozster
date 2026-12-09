import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { diasSinPR, estaEstancado } from "@/lib/estancamiento";
import type { SerieHistorica } from "@/lib/historial-ejercicio";
import { fetchAlumnosEstancados, type AlumnoEstancado } from "@/services/alumnos-service";

// GOZS-1256: «estancados» en 1 RPC agregada (obtener_alumnos_estancados, SECURITY INVOKER) en lugar
// de paginar registro_series de a 1000. El resultado debe ser idéntico al cálculo anterior en JS
// (estaEstancado/diasSinPR) sobre el mismo fixture. Postgres real (PGlite). Datos inventados.

const MIG = "20261209000000_rpc_estancados_y_resumen_chat.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const COACH_1 = "00000000-0000-4000-8000-0000001256c1";
const COACH_2 = "00000000-0000-4000-8000-0000001256c2";
const ALUMNOS_1 = Array.from({ length: 7 }, (_, i) => `00000000-0000-4000-8000-0000001256a${i}`);
const ALUMNOS_2 = Array.from({ length: 3 }, (_, i) => `00000000-0000-4000-8000-0000001256b${i}`);
const EJERCICIOS = Array.from({ length: 4 }, (_, i) => `30000000-0000-4000-8000-00000012560${i}`);
const DIA_MS = 86_400_000;

let db: PGlite;

type Rol = "anon" | "authenticated";

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: rol } : { role: rol })]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

// PRNG determinista (mulberry32): el fixture es siempre el mismo.
function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const uuid = (prefijo: string, n: number) => `${prefijo}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

/**
 * Perfil de cada alumno (días hacia atrás de la primera y la última sesión, y si sigue progresando).
 * Las sesiones caen a mitad de día respecto de "ahora" para que el redondeo de días no dependa de
 * los milisegundos entre la RPC y el cálculo en JS.
 */
const PERFILES: Array<{ id: string; desde: number; hasta: number; progresa: boolean }> = [
  { id: ALUMNOS_1[0]!, desde: 90, hasta: 2, progresa: false }, // estancado clásico
  { id: ALUMNOS_1[1]!, desde: 90, hasta: 1, progresa: true }, // PR reciente: no
  { id: ALUMNOS_1[2]!, desde: 20, hasta: 1, progresa: false }, // menos de 30 días de datos: no
  { id: ALUMNOS_1[3]!, desde: 120, hasta: 45, progresa: false }, // no entrenó en la ventana: no
  { id: ALUMNOS_1[4]!, desde: 75, hasta: 3, progresa: false },
  { id: ALUMNOS_1[5]!, desde: 60, hasta: 5, progresa: true },
  { id: ALUMNOS_1[6]!, desde: 40, hasta: 2, progresa: false },
  { id: ALUMNOS_2[0]!, desde: 90, hasta: 2, progresa: false }, // estancado del otro coach
  { id: ALUMNOS_2[1]!, desde: 80, hasta: 4, progresa: false },
  { id: ALUMNOS_2[2]!, desde: 50, hasta: 3, progresa: true },
];

let totalSeries = 0;

beforeAll(async () => {
  db = await crearDbMigrada();
  // Idempotencia: la migración se puede volver a aplicar.
  await aplicarMigracion(db, SQL_MIG);
  const perfiles = [
    `('${COACH_1}','c1@t1256','Coach Uno','ENTRENADOR',NULL)`,
    `('${COACH_2}','c2@t1256','Coach Dos','ENTRENADOR',NULL)`,
    ...ALUMNOS_1.map((id, i) => `('${id}','a${i}@t1256','Alumno A${i}','ALUMNO','${COACH_1}')`),
    ...ALUMNOS_2.map((id, i) => `('${id}','b${i}@t1256','Alumno B${i}','ALUMNO','${COACH_2}')`),
  ];
  const usuarios = [COACH_1, COACH_2, ...ALUMNOS_1, ...ALUMNOS_2].map((id, i) => `('${id}','u${i}@t1256')`);
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ${usuarios.join(",")};
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES ${perfiles.join(",")}
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ${EJERCICIOS.map((id, i) => `('${id}','Ejercicio 1256 ${i}','{PIERNAS}','${COACH_1}')`).join(",")}
    ON CONFLICT (id) DO NOTHING;
  `);

  const rnd = prng(1256);
  const ahora = Date.now();
  const sesiones: string[] = [];
  const series: string[] = [];
  let nSesion = 0;
  let nSerie = 0;
  const tipos = ["NORMAL", "NORMAL", "NORMAL", "WARMUP", "W", "DROPSET", "FAILURE", "N"];
  PERFILES.forEach((p, idxAlumno) => {
    for (let d = p.desde; d >= p.hasta; d -= 2) {
      nSesion += 1;
      const sesionId = uuid("70001256", nSesion);
      const fecha = new Date(ahora - d * DIA_MS - DIA_MS / 2).toISOString();
      sesiones.push(`('${sesionId}','${p.id}','${fecha}')`);
      // Quien no progresa sube carga solo al principio; después repite o baja.
      const avance = p.progresa ? (p.desde - d) : Math.min(p.desde - d, 20);
      for (const [idxEj, ejercicioId] of EJERCICIOS.entries()) {
        for (let numero = 1; numero <= 4; numero += 1) {
          nSerie += 1;
          const base = idxEj === 3 ? 0 : 40 + idxAlumno * 5 + idxEj * 10; // ejercicio 3: peso corporal
          const peso = base === 0 ? 0 : base + Math.floor(avance / 4) * 2.5 - Math.floor(rnd() * 3) * 2.5;
          const reps = Math.max(0, 6 + Math.floor(rnd() * 5) - (rnd() < 0.05 ? 7 : 0) + (base === 0 && p.progresa ? Math.floor(avance / 6) : 0));
          const tipo = tipos[Math.floor(rnd() * tipos.length)]!;
          const completada = rnd() > 0.08;
          series.push(
            `('${uuid("80001256", nSerie)}','${sesionId}','${ejercicioId}',${numero},${peso},${reps},${completada},'${tipo}')`,
          );
        }
      }
    }
  });
  totalSeries = series.length;
  await db.exec(`
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES ${sesiones.join(",")};
    INSERT INTO public.registro_series (id, sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
    VALUES ${series.join(",")};
  `);
}, 180_000);

/** La versión anterior de fetchAlumnosEstancados (paginaba registro_series y calculaba en JS). */
async function calculoAnterior(sub: string): Promise<AlumnoEstancado[]> {
  const { rows } = await como<{
    ejercicio_id: string; sesion_id: string; numero_serie: number; peso_kg: string; reps_hechas: number;
    rpe_real: string | null; completada: boolean; set_type: string; fecha: string; alumno_id: string;
  }>(
    "authenticated",
    sub,
    `SELECT rs.ejercicio_id, rs.sesion_id, rs.numero_serie, rs.peso_kg, rs.reps_hechas, rs.rpe_real, rs.completada,
            rs.set_type, s.fecha, s.alumno_id
     FROM public.registro_series rs JOIN public.registro_sesiones s ON s.id = rs.sesion_id
     WHERE rs.completada ORDER BY rs.id`,
  );
  const porAlumno = new Map<string, SerieHistorica[]>();
  for (const r of rows) {
    const lista = porAlumno.get(r.alumno_id) ?? [];
    lista.push({
      ejercicio_id: r.ejercicio_id,
      sesion_id: r.sesion_id,
      numero_serie: r.numero_serie,
      peso_kg: Number(r.peso_kg),
      reps_hechas: r.reps_hechas,
      rpe_real: r.rpe_real == null ? null : Number(r.rpe_real),
      completada: r.completada,
      set_type: r.set_type,
      fecha: new Date(r.fecha).toISOString(),
    });
    porAlumno.set(r.alumno_id, lista);
  }
  return [...porAlumno]
    .filter(([, s]) => estaEstancado(s))
    .map(([alumnoId, s]) => ({ alumnoId, diasSinPR: diasSinPR(s) }))
    .sort((a, b) => b.diasSinPR - a.diasSinPR || a.alumnoId.localeCompare(b.alumnoId));
}

/** Cliente que cuenta peticiones y resuelve la RPC contra PGlite con la sesión de `sub`. */
function clienteContado(sub: string) {
  const llamadas = { rpc: [] as string[], from: [] as string[] };
  const client = {
    rpc: async (nombre: string) => {
      llamadas.rpc.push(nombre);
      const { rows } = await como("authenticated", sub, `SELECT * FROM public.${nombre}()`);
      return { data: rows, error: null };
    },
    from: (tabla: string) => {
      llamadas.from.push(tabla);
      throw new Error(`lectura de tabla inesperada: ${tabla}`);
    },
  };
  return { client: client as never, llamadas };
}

const ordenar = (xs: AlumnoEstancado[]) =>
  [...xs].sort((a, b) => b.diasSinPR - a.diasSinPR || a.alumnoId.localeCompare(b.alumnoId));

describe("GOZS-1256: obtener_alumnos_estancados", () => {
  it("el fixture tiene más de 1000 series completadas (antes hacía falta paginar)", async () => {
    const { rows } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.registro_series WHERE completada`);
    expect(totalSeries).toBeGreaterThan(1000);
    expect(rows[0]!.n).toBeGreaterThan(1000);
  });

  it("es SECURITY INVOKER, de solo lectura (STABLE) y anon no la puede ejecutar", async () => {
    const r = await db.query<{ prosecdef: boolean; provolatile: string }>(
      `SELECT prosecdef, provolatile FROM pg_proc WHERE oid = 'public.obtener_alumnos_estancados()'::regprocedure`,
    );
    expect(r.rows[0]).toEqual({ prosecdef: false, provolatile: "s" });
    await expect(como("anon", null, `SELECT * FROM public.obtener_alumnos_estancados()`)).rejects.toThrow(/permission denied/);
  });

  it("GIVEN >1000 series WHEN se calcula «estancados» THEN 1 llamada RPC, 0 lecturas de registro_series y mismo resultado que la versión anterior", async () => {
    const { client, llamadas } = clienteContado(COACH_1);
    const nuevo = await fetchAlumnosEstancados(client);
    expect(llamadas.rpc).toEqual(["obtener_alumnos_estancados"]);
    expect(llamadas.from).toEqual([]);

    const anterior = await calculoAnterior(COACH_1);
    expect(anterior.length).toBeGreaterThan(0); // el fixture tiene estancados de verdad
    expect(ordenar(nuevo)).toEqual(anterior);
    // Sigue ordenado de más a menos días sin PR, como antes.
    expect(nuevo.map((e) => e.diasSinPR)).toEqual([...nuevo.map((e) => e.diasSinPR)].sort((a, b) => b - a));
  });

  it("casos de borde del fixture: PR reciente, pocos días de datos y sin entrenar en la ventana no cuentan", async () => {
    const { client } = clienteContado(COACH_1);
    const ids = (await fetchAlumnosEstancados(client)).map((e) => e.alumnoId);
    expect(ids).toContain(ALUMNOS_1[0]);
    expect(ids).not.toContain(ALUMNOS_1[2]);
    expect(ids).not.toContain(ALUMNOS_1[3]);
  });

  it("escenario trampa: dos coaches con alumnos distintos no ven los estancados del otro (RLS)", async () => {
    const uno = await fetchAlumnosEstancados(clienteContado(COACH_1).client);
    const dos = await fetchAlumnosEstancados(clienteContado(COACH_2).client);
    expect(uno.every((e) => ALUMNOS_1.includes(e.alumnoId))).toBe(true);
    expect(dos.length).toBeGreaterThan(0);
    expect(dos.every((e) => ALUMNOS_2.includes(e.alumnoId))).toBe(true);
    expect(ordenar(dos)).toEqual(await calculoAnterior(COACH_2));
    // Un alumno solo se ve a sí mismo.
    const propio = await fetchAlumnosEstancados(clienteContado(ALUMNOS_1[0]!).client);
    expect(propio.map((e) => e.alumnoId)).toEqual([ALUMNOS_1[0]]);
  });

  it("si la RPC falla devuelve [] sin caer a leer filas", async () => {
    const client = {
      rpc: async () => ({ data: null, error: { message: "boom" } }),
      from: () => {
        throw new Error("no debería leer tablas");
      },
    };
    expect(await fetchAlumnosEstancados(client as never)).toEqual([]);
  });
});
