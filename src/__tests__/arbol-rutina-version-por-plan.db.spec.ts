import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1658 · OPT-15 · ESCENARIO TRAMPA. Studio guarda el árbol de cada plan en memoria con clave
// `planId + updated_at` de `vista_planes_rutinas`. Eso solo es correcto si TODA escritura del árbol
// (`dias_rutina` / `ejercicios_en_rutina`) sube `planes_entrenamiento.updated_at` del plan afectado.
// Si una función lo deja de hacer (o aparece otra que edita el árbol sin tocar el plan), el
// entrenador vería el ejercicio viejo sin ningún error. Este spec lo detecta.

const uid = (n: number) => `16581000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH = uid(1);
const ALUMNO = uid(2);
const EJ_PRESS = uid(3);
const EJ_REMO = uid(4);

/**
 * Funciones que hoy escriben el árbol. Si aparece otra, este spec falla hasta que se le agregue
 * un caso que pruebe que sube `updated_at` del plan (o que crea un plan nuevo).
 */
const ESCRITORES_DEL_ARBOL = [
  "public.clonar_plan_entrenamiento",
  "public.guardar_rutina",
  "public.quick_swap_ejercicio",
];

let db: PGlite;
let plan: string;

function como<T>(sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: COACH, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

/** `updated_at` tal como lo ve el cliente: el que devuelve `vista_planes_rutinas` (clave de la caché). */
async function versionEnLista(planId: string): Promise<string | undefined> {
  const r = await como<{ v: { planes: { id: string; updated_at: string }[] } }>(`SELECT public.vista_planes_rutinas() AS v`);
  return r.rows[0]!.v.planes.find((p) => p.id === planId)?.updated_at;
}

async function arbol(planId: string) {
  const dia = (await db.query<{ id: string }>(`SELECT id::text FROM public.dias_rutina WHERE plan_id = $1`, [planId])).rows[0]!;
  const ej = (await db.query<{ id: string }>(`SELECT id::text FROM public.ejercicios_en_rutina WHERE dia_id = $1`, [dia.id])).rows[0]!;
  return { diaId: dia.id, ejId: ej.id, version: (await versionEnLista(planId))! };
}

async function guardar(payload: Record<string, unknown>): Promise<string> {
  const r = await como<{ id: string }>(`SELECT public.guardar_rutina($1::jsonb)::text AS id`, [JSON.stringify(payload)]);
  return r.rows[0]!.id;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c16581@t'), ('${ALUMNO}', 'a16581@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'c16581@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'a16581@t', 'Alumno', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_PRESS}', 'Press 16581'), ('${EJ_REMO}', 'Remo 16581');
  `);
  plan = await guardar({
    alumno_id: ALUMNO,
    nombre: "Plan",
    dias: [{ nombre: "Día 1", ejercicios: [{ ejercicio_id: EJ_PRESS, series: 3, repeticiones: "10", descanso_segundos: 90 }] }],
  });
}, 120_000);

describe("GOZS-1658 · OPT-15 TRAMPA: toda escritura del árbol sube updated_at del plan (PGlite)", () => {
  it("las funciones que escriben dias_rutina / ejercicios_en_rutina son las conocidas (una nueva necesita su caso acá)", async () => {
    const r = await db.query<{ f: string }>(`
      SELECT n.nspname || '.' || p.proname AS f
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname IN ('public', 'private')
        AND p.prosrc ~* '(insert\\s+into|update|delete\\s+from)\\s+(public\\.)?(dias_rutina|ejercicios_en_rutina)\\M'
      ORDER BY 1`);
    expect(r.rows.map((x) => x.f)).toEqual(ESCRITORES_DEL_ARBOL);
  });

  it("GIVEN la rutina abierta WHEN se edita en sitio con guardar_rutina THEN updated_at del plan en la lista es mayor", async () => {
    const { diaId, ejId, version } = await arbol(plan);
    await guardar({
      plan_id: plan,
      como_nueva: false,
      version,
      nombre: "Plan",
      dias: [{ id: diaId, nombre: "Día 1", ejercicios: [{ id: ejId, ejercicio_id: EJ_PRESS, series: 5, repeticiones: "10", descanso_segundos: 90 }] }],
    });
    const despues = await versionEnLista(plan);
    expect(new Date(despues!).getTime()).toBeGreaterThan(new Date(version).getTime());
  });

  it("TRAMPA · GIVEN la rutina abierta WHEN quick_swap_ejercicio cambia un ejercicio THEN updated_at del plan en la lista es mayor", async () => {
    const { ejId, version } = await arbol(plan);
    await como(`SELECT public.quick_swap_ejercicio($1::uuid, $2::uuid, NULL, 'molestia')`, [ejId, EJ_REMO]);
    const despues = await versionEnLista(plan);
    expect(new Date(despues!).getTime()).toBeGreaterThan(new Date(version).getTime());
    const ej = await db.query<{ ejercicio_id: string }>(`SELECT ejercicio_id::text FROM public.ejercicios_en_rutina WHERE id = $1`, [ejId]);
    expect(ej.rows).toEqual([{ ejercicio_id: EJ_REMO }]);
  });

  it("GIVEN clonar_plan_entrenamiento THEN el árbol nuevo cuelga de un plan nuevo (sin entrada previa en la caché) y el origen no cambia", async () => {
    const { version } = await arbol(plan);
    const r = await como<{ id: string }>(`SELECT public.clonar_plan_entrenamiento($1::uuid, 'Copia')::text AS id`, [plan]);
    const copia = r.rows[0]!.id;
    expect(copia).not.toBe(plan);
    expect(await versionEnLista(copia)).toBeTruthy();
    expect(await versionEnLista(plan)).toBe(version);
    const dias = await db.query(`SELECT 1 FROM public.dias_rutina WHERE plan_id = $1`, [copia]);
    expect(dias.rows.length).toBeGreaterThan(0);
  });
});
