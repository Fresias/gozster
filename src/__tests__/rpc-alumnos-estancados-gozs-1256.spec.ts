import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { diasSinPR, estaEstancado } from "./helpers/estancamiento";
import type { SerieHistorica } from "@/lib/historial-ejercicio";
import { fetchAlumnosEstancados } from "@/services/alumnos-service";

// GOZS-1256: «estancados» pasa de paginar registro_series en JS a una RPC agregada
// SECURITY INVOKER. Paridad con helpers/estancamiento.ts sobre el mismo fixture y RLS.

const MIGRACION = "20261208010000_rpc_obtener_alumnos_estancados.sql";

const COACH = "00000000-0000-0000-0000-00000000c0ac";
const OTRO_COACH = "00000000-0000-0000-0000-0000000000c2";
const ESTANCADO = "00000000-0000-0000-0000-0000000000a1";
const PROGRESA = "00000000-0000-0000-0000-0000000000a2";
const GRANDE = "00000000-0000-0000-0000-0000000000a3";
const NUEVO = "00000000-0000-0000-0000-0000000000a4";
const AJENO = "00000000-0000-0000-0000-0000000000a5";
const EJ = [
  "30000000-0000-0000-0000-000000000001",
  "30000000-0000-0000-0000-000000000002",
  "30000000-0000-0000-0000-000000000003",
];

type Rol = "anon" | "authenticated" | "service_role";
type Fila = { alumno_id: string; dias_sin_pr: number };

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql);
  });
}

// LCG determinista: el fixture es el mismo en cada corrida.
function lcg(semilla: number) {
  let s = semilla >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

type Serie = { ejercicio: string; numero: number; peso: number; reps: number; tipo: string; completada: boolean };
type Sesion = { alumno: string; horasAtras: number; series: Serie[] };

/** Sesiones cada `paso` días entre `desdeDias` y `hastaDias` atrás (+5 h para no caer en bordes de día). */
function sesiones(alumno: string, desdeDias: number, hastaDias: number, paso: number, series: (dias: number, i: number) => Serie[]): Sesion[] {
  const out: Sesion[] = [];
  for (let d = desdeDias, i = 0; d >= hastaDias; d -= paso, i++) {
    out.push({ alumno, horasAtras: d * 24 + 5, series: series(d, i) });
  }
  return out;
}

function fixture(): Sesion[] {
  const azar = lcg(1256);
  return [
    // Subió hasta hace 45 días y después bajó la carga: sin PR en la ventana de 30 días.
    ...sesiones(ESTANCADO, 120, 1, 2, (d) =>
      EJ.slice(0, 2).map((ejercicio, k) => ({
        ejercicio, numero: k + 1, peso: d > 45 ? 40 + (120 - d) : 30, reps: 5, tipo: "NORMAL", completada: true,
      })),
    ),
    // Sube siempre: PR reciente.
    ...sesiones(PROGRESA, 90, 1, 3, (d) => [
      { ejercicio: EJ[0]!, numero: 1, peso: 50 + (90 - d), reps: 5, tipo: "NORMAL", completada: true },
    ]),
    // Muchas series al azar (> 1000 en total), con calentamientos, incompletas y peso corporal.
    ...sesiones(GRANDE, 150, 1, 1, () =>
      EJ.flatMap((ejercicio) =>
        [1, 2, 3].map((numero) => ({
          ejercicio,
          numero,
          peso: azar() < 0.1 ? 0 : 20 + Math.floor(azar() * 24) * 2.5,
          reps: 1 + Math.floor(azar() * 12),
          tipo: numero === 1 && azar() < 0.3 ? "W" : azar() < 0.1 ? "DROPSET" : "NORMAL",
          completada: azar() > 0.05,
        })),
      ),
    ),
    // Entrena hace menos de 30 días: no se evalúa.
    ...sesiones(NUEVO, 10, 1, 2, (d) => [
      { ejercicio: EJ[1]!, numero: 1, peso: 30, reps: 5, tipo: "NORMAL", completada: true },
    ]),
    // Alumno de otro coach con el mismo patrón que ESTANCADO.
    ...sesiones(AJENO, 120, 1, 2, (d) => [
      { ejercicio: EJ[2]!, numero: 1, peso: d > 45 ? 40 + (120 - d) : 30, reps: 5, tipo: "NORMAL", completada: true },
    ]),
  ];
}

async function sembrar(lista: Sesion[]) {
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}','c1@t'),('${OTRO_COACH}','c2@t'),('${ESTANCADO}','a1@t'),('${PROGRESA}','a2@t'),
      ('${GRANDE}','a3@t'),('${NUEVO}','a4@t'),('${AJENO}','a5@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${COACH}','c1@t','Coach','ENTRENADOR',NULL),
      ('${OTRO_COACH}','c2@t','Otro','ENTRENADOR',NULL),
      ('${ESTANCADO}','a1@t','Est','ALUMNO','${COACH}'),
      ('${PROGRESA}','a2@t','Pro','ALUMNO','${COACH}'),
      ('${GRANDE}','a3@t','Gra','ALUMNO','${COACH}'),
      ('${NUEVO}','a4@t','Nue','ALUMNO','${COACH}'),
      ('${AJENO}','a5@t','Aje','ALUMNO','${OTRO_COACH}')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.ejercicios (id, nombre) VALUES
      ('${EJ[0]}','Sentadilla'),('${EJ[1]}','Press'),('${EJ[2]}','Remo');
  `);
  const sesionesSql: string[] = [];
  const seriesSql: string[] = [];
  for (const s of lista) {
    const id = randomUUID();
    sesionesSql.push(`('${id}','${s.alumno}', now() - interval '${s.horasAtras} hours')`);
    for (const x of s.series) {
      seriesSql.push(`('${id}','${x.ejercicio}',${x.numero},${x.peso},${x.reps},'${x.tipo}',${x.completada})`);
    }
  }
  await db.exec(`
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES ${sesionesSql.join(",")};
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, set_type, completada)
      VALUES ${seriesSql.join(",")};
  `);
}

/** Lo que calculaba la versión anterior (JS) sobre las series completadas de los alumnos del coach. */
async function esperadoJs(profesor: string) {
  const { rows } = await db.query<{
    alumno_id: string; ejercicio_id: string; sesion_id: string; numero_serie: number; peso_kg: string;
    reps_hechas: number; rpe_real: string | null; completada: boolean; set_type: string; fecha: Date;
  }>(
    `SELECT se.alumno_id, s.ejercicio_id, s.sesion_id, s.numero_serie, s.peso_kg, s.reps_hechas, s.rpe_real,
            s.completada, s.set_type, se.fecha
       FROM public.registro_series s
       JOIN public.registro_sesiones se ON se.id = s.sesion_id
       JOIN public.perfiles p ON p.id = se.alumno_id
      WHERE s.completada AND p.profesor_asignado_id = $1
      ORDER BY s.id`,
    [profesor],
  );
  const porAlumno = new Map<string, SerieHistorica[]>();
  for (const { alumno_id, fecha, peso_kg, rpe_real, ...s } of rows) {
    const lista = porAlumno.get(alumno_id) ?? [];
    lista.push({ ...s, peso_kg: Number(peso_kg), rpe_real: rpe_real == null ? null : Number(rpe_real), fecha: fecha.toISOString() });
    porAlumno.set(alumno_id, lista);
  }
  const ahora = Date.now();
  return {
    total: rows.length,
    estancados: [...porAlumno]
      .filter(([, series]) => estaEstancado(series, ahora))
      .map(([alumno_id, series]) => ({ alumno_id, dias_sin_pr: diasSinPR(series, ahora) }))
      .sort((a, b) => b.dias_sin_pr - a.dias_sin_pr || a.alumno_id.localeCompare(b.alumno_id)),
  };
}

describe("GOZS-1256: RPC obtener_alumnos_estancados (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await sembrar(fixture());
  }, 120_000);

  it("la migración es idempotente y la función es SECURITY INVOKER con search_path vacío", async () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await db.exec(sql);
    await db.exec(sql);
    const { rows } = await db.query<{ prosecdef: boolean; proconfig: string[] | null }>(
      `SELECT prosecdef, proconfig FROM pg_proc WHERE oid = 'public.obtener_alumnos_estancados()'::regprocedure`,
    );
    expect(rows[0]?.prosecdef).toBe(false);
    expect(rows[0]?.proconfig).toContain('search_path=""');
  });

  it("devuelve lo mismo que la versión JS sobre > 1000 series, con estancados y no estancados", async () => {
    const esperado = await esperadoJs(COACH);
    expect(esperado.total).toBeGreaterThan(1000);
    expect(esperado.estancados.map((e) => e.alumno_id)).toContain(ESTANCADO);
    expect(esperado.estancados.map((e) => e.alumno_id)).not.toContain(PROGRESA);
    expect(esperado.estancados.map((e) => e.alumno_id)).not.toContain(NUEVO);

    const { rows } = await como<Fila>("authenticated", COACH, `SELECT * FROM public.obtener_alumnos_estancados()`);
    expect(rows).toEqual(esperado.estancados);
  });

  it("escenario trampa: RLS no deja ver alumnos de otro coach", async () => {
    const coach = await como<Fila>("authenticated", COACH, `SELECT * FROM public.obtener_alumnos_estancados()`);
    expect(coach.rows.map((r) => r.alumno_id)).not.toContain(AJENO);

    const otro = await como<Fila>("authenticated", OTRO_COACH, `SELECT * FROM public.obtener_alumnos_estancados()`);
    expect(otro.rows).toEqual((await esperadoJs(OTRO_COACH)).estancados);
    expect(otro.rows.map((r) => r.alumno_id)).toEqual([AJENO]);

    const alumno = await como<Fila>("authenticated", ESTANCADO, `SELECT * FROM public.obtener_alumnos_estancados()`);
    expect(alumno.rows.map((r) => r.alumno_id)).toEqual([ESTANCADO]);
  });

  it("anon no puede ejecutarla", async () => {
    await expect(como("anon", null, `SELECT * FROM public.obtener_alumnos_estancados()`)).rejects.toThrow(/permission denied/i);
  });
});

describe("GOZS-1256: fetchAlumnosEstancados hace 1 llamada RPC y no pagina registro_series", () => {
  it("mapea la respuesta de la RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ alumno_id: ESTANCADO, dias_sin_pr: 44 }], error: null });
    const from = vi.fn();
    const res = await fetchAlumnosEstancados({ rpc, from } as never);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("obtener_alumnos_estancados");
    expect(from).not.toHaveBeenCalled();
    expect(res).toEqual([{ alumnoId: ESTANCADO, diasSinPR: 44 }]);
  });

  it("si la RPC falla devuelve lista vacía", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "x" } });
    expect(await fetchAlumnosEstancados({ rpc } as never)).toEqual([]);
  });
});
