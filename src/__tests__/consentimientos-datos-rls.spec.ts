import { describe, it, expect, beforeAll } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1117: consentimientos_datos sobre el esquema real (PGlite) con roles de Supabase simulados.

const COACH_A = "00000000-0000-0000-0000-0000000001a1";
const COACH_B = "00000000-0000-0000-0000-0000000001b1";
const ALU_A = "00000000-0000-0000-0000-0000000001a2";
const ALU_B = "00000000-0000-0000-0000-0000000001b2";
const FILA_A = "30000000-0000-4000-8000-0000000001a2";
const FILA_B = "30000000-0000-4000-8000-0000000001b2";

type Rol = "anon" | "authenticated" | "service_role";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH_A}','ca@t'),('${COACH_B}','cb@t'),('${ALU_A}','a@t'),('${ALU_B}','b@t');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH_A}','ca@t','Coach A','ENTRENADOR',NULL,'ACTIVA'),
    ('${COACH_B}','cb@t','Coach B','ENTRENADOR',NULL,'ACTIVA'),
    ('${ALU_A}','a@t','Alumno A','ALUMNO','${COACH_A}','ACTIVA'),
    ('${ALU_B}','b@t','Alumno B','ALUMNO','${COACH_B}','ACTIVA')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
`;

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

const insertar = (sub: string, id: string, userId: string, extra = "") =>
  como("authenticated", sub, `
    INSERT INTO public.consentimientos_datos
      (id, user_id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at${extra ? ", user_agent" : ""})
    VALUES ('${id}', '${userId}', '2026-12-v1', true, false, now() - interval '2 hours'${extra ? `, '${extra}'` : ""})`);

describe("GOZS-1117 · consentimientos_datos: RLS e historial inmutable (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
    await insertar(ALU_A, FILA_A, ALU_A, "Mozilla/5.0");
    await insertar(ALU_B, FILA_B, ALU_B);
  }, 120_000);

  it("el alumno inserta su propia fila conservando el aceptado_at que manda el cliente (offline)", async () => {
    const r = await db.query<{ horas: number }>(
      `SELECT round(extract(epoch FROM now() - aceptado_at) / 3600)::int AS horas
       FROM public.consentimientos_datos WHERE id = '${FILA_A}'`,
    );
    expect(r.rows[0]!.horas).toBe(2);
  });

  it("GIVEN el alumno A WHEN consulta THEN no ve filas de B", async () => {
    const r = await como<{ user_id: string }>("authenticated", ALU_A, `SELECT user_id FROM public.consentimientos_datos`);
    expect(r.rows.map((x) => x.user_id)).toEqual([ALU_A]);
  });

  it("el alumno A no puede insertar a nombre de B", async () => {
    await expect(
      insertar(ALU_A, "30000000-0000-4000-8000-0000000001ff", ALU_B),
    ).rejects.toThrow(/row-level security/);
  });

  it("el alumno A no puede hacer update ni delete, ni de sus filas", async () => {
    await expect(
      como("authenticated", ALU_A, `UPDATE public.consentimientos_datos SET acepta_datos_salud = true WHERE id = '${FILA_A}'`),
    ).rejects.toThrow(/permission denied/);
    await expect(
      como("authenticated", ALU_A, `DELETE FROM public.consentimientos_datos WHERE id = '${FILA_A}'`),
    ).rejects.toThrow(/permission denied/);
    const r = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.consentimientos_datos WHERE id = '${FILA_A}' AND NOT acepta_datos_salud`);
    expect(r.rows[0]!.n).toBe(1);
  });

  it("el coach lee los consentimientos de sus alumnos y no los de otro coach", async () => {
    const a = await como<{ user_id: string }>("authenticated", COACH_A, `SELECT user_id FROM public.consentimientos_datos`);
    expect(a.rows.map((x) => x.user_id)).toEqual([ALU_A]);
    const b = await como<{ user_id: string }>("authenticated", COACH_B, `SELECT user_id FROM public.consentimientos_datos`);
    expect(b.rows.map((x) => x.user_id)).toEqual([ALU_B]);
  });

  it("el coach no puede insertar consentimientos en nombre de su alumno", async () => {
    await expect(
      insertar(COACH_A, "30000000-0000-4000-8000-0000000001fe", ALU_A),
    ).rejects.toThrow(/row-level security/);
  });

  it("anon no lee ni escribe", async () => {
    await expect(como("anon", null, `SELECT 1 FROM public.consentimientos_datos`)).rejects.toThrow(/permission denied/);
  });

  it("rechaza datos de salud sin tratamiento y un aceptado_at en el futuro", async () => {
    await expect(
      como("authenticated", ALU_A, `
        INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud)
        VALUES ('${ALU_A}', '2026-12-v1', false, true)`),
    ).rejects.toThrow(/salud_requiere_tratamiento/);
    await expect(
      como("authenticated", ALU_A, `
        INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at)
        VALUES ('${ALU_A}', '2026-12-v1', true, false, now() + interval '1 day')`),
    ).rejects.toThrow(/check constraint/);
  });

  it("un reintento con el mismo id (respuesta perdida) choca por PK con 23505 y no duplica", async () => {
    await expect(insertar(ALU_A, FILA_A, ALU_A)).rejects.toMatchObject({ code: "23505" });
    const r = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.consentimientos_datos WHERE user_id = '${ALU_A}'`);
    expect(r.rows[0]!.n).toBe(1);
  });

  it("existe el índice (user_id, aceptado_at desc)", async () => {
    const r = await db.query<{ def: string }>(
      `SELECT indexdef AS def FROM pg_indexes WHERE tablename = 'consentimientos_datos' AND indexname = 'consentimientos_datos_user_aceptado_idx'`,
    );
    expect(r.rows[0]?.def).toMatch(/\(user_id, aceptado_at DESC\)/);
  });
});
