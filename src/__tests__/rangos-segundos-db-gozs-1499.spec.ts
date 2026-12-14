import { describe, it, expect, beforeAll } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1499: rangos en segundos en ejercicios_en_rutina, guardar_rutina y clonar_plan_entrenamiento (PGlite con todas las migraciones).

const COACH = "00000000-0000-0000-0000-0000000014c1";
const EJ = "10000000-0000-0000-0000-0000000014e1";

let db: PGlite;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}','c1499@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
      VALUES ('${COACH}','c1499@t','Coach','ENTRENADOR','ACTIVA')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, estado_membresia = EXCLUDED.estado_membresia;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ}','Plancha frontal');
  `);
});

const ej = (o: Record<string, unknown> = {}) => ({
  ejercicio_id: EJ, nombre: "Plancha frontal", series: 3, repeticiones: "10", descanso_segundos: 90, ...o,
});

async function comoCoach<T>(sql: string, params: unknown[]): Promise<{ data?: T; error?: { message: string; code?: string } }> {
  try {
    let data: T | undefined;
    await db.transaction(async (tx: Transaction) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: COACH, role: "authenticated" })]);
      await tx.query(`SET LOCAL ROLE authenticated`);
      data = (await tx.query<{ id: T }>(sql, params)).rows[0]?.id;
    });
    return { data };
  } catch (e) {
    return { error: e as { message: string; code?: string } };
  }
}
const guardar = (ejercicio: Record<string, unknown>) =>
  comoCoach<string>(`SELECT public.guardar_rutina($1::jsonb) AS id`, [
    JSON.stringify({ nombre: "Rangos", dias: [{ nombre: "Día 1", ejercicios: [ejercicio] }] }),
  ]);
const filaDe = async (planId: string) =>
  (
    await db.query<{ repeticiones: string; tiempo_objetivo_segundos: number | null; descanso_segundos: number; descanso_max_segundos: number | null }>(
      `SELECT er.repeticiones, er.tiempo_objetivo_segundos, er.descanso_segundos, er.descanso_max_segundos
         FROM public.ejercicios_en_rutina er JOIN public.dias_rutina d ON d.id = er.dia_id WHERE d.plan_id = $1`,
      [planId],
    )
  ).rows[0]!;

describe("GOZS-1499 · guardar_rutina con rangos en segundos", () => {
  it("guarda 30/45 en tiempo (con el mínimo para el temporizador) y 60/90 en descanso", async () => {
    const r = await guardar(ej({ tipo_medicion: "TIEMPO", repeticiones: "30/45", tiempo_objetivo_segundos: 30, descanso_segundos: 60, descanso_max_segundos: 90 }));
    expect(r.error).toBeUndefined();
    expect(await filaDe(r.data!)).toEqual({ repeticiones: "30/45", tiempo_objetivo_segundos: 30, descanso_segundos: 60, descanso_max_segundos: 90 });
  });

  it("un rango de tiempo de más de 100 s (120/180) es válido solo para TIEMPO", async () => {
    expect((await guardar(ej({ tipo_medicion: "TIEMPO", repeticiones: "120/180", tiempo_objetivo_segundos: 120 }))).error).toBeUndefined();
    const reps = await guardar(ej({ repeticiones: "120/180" }));
    expect(reps.error?.code).toBe("GZ010");
    expect(reps.error?.message).toContain("las repeticiones deben ser como");
  });

  it("el descanso sin tope sigue guardándose como antes (NULL)", async () => {
    const r = await guardar(ej());
    expect((await filaDe(r.data!)).descanso_max_segundos).toBeNull();
  });

  it.each([
    ["descanso invertido 90/60", { descanso_segundos: 90, descanso_max_segundos: 60 }, "el rango de descanso va de menor a mayor"],
    ["descanso con tope igual al mínimo", { descanso_segundos: 60, descanso_max_segundos: 60 }, "el rango de descanso va de menor a mayor"],
    ["descanso con tope 901", { descanso_segundos: 60, descanso_max_segundos: 901 }, "el rango de descanso va de menor a mayor"],
    ["tiempo invertido 45/30", { tipo_medicion: "TIEMPO", repeticiones: "45/30" }, "las repeticiones deben ser como"],
    ["tiempo incompleto 30/", { tipo_medicion: "TIEMPO", repeticiones: "30/" }, "las repeticiones deben ser como"],
    ["tiempo 0/30", { tipo_medicion: "TIEMPO", repeticiones: "0/30" }, "las repeticiones deben ser como"],
  ])("TRAMPA (cualquier cliente): %s se rechaza con GZ010 y sin escribir", async (_n, campos, mensaje) => {
    const antes = (await db.query<{ n: string }>(`SELECT count(*)::text n FROM public.planes_entrenamiento`)).rows[0]!.n;
    const r = await guardar(ej(campos));
    expect(r.error?.code).toBe("GZ010");
    expect(r.error?.message).toContain(mensaje);
    expect((await db.query<{ n: string }>(`SELECT count(*)::text n FROM public.planes_entrenamiento`)).rows[0]!.n).toBe(antes);
  });
});

describe("GOZS-1499 · clonar_plan_entrenamiento copia el rango de descanso", () => {
  it("la copia conserva 60/90 y 30/45", async () => {
    const origen = await guardar(ej({ tipo_medicion: "TIEMPO", repeticiones: "30/45", tiempo_objetivo_segundos: 30, descanso_segundos: 60, descanso_max_segundos: 90 }));
    const copia = await comoCoach<string>(`SELECT public.clonar_plan_entrenamiento($1::uuid, 'Copia') AS id`, [origen.data]);
    expect(copia.error).toBeUndefined();
    expect(await filaDe(copia.data!)).toEqual({ repeticiones: "30/45", tiempo_objetivo_segundos: 30, descanso_segundos: 60, descanso_max_segundos: 90 });
  });
});
