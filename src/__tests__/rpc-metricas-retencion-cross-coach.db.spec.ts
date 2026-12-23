// GOZS-1713 (SEC-02) · obtener_metricas_retencion: un entrenador no admin solo cuenta su cartera,
// pase lo que pase en p_profesor_id; el admin ve todo o filtra por entrenador.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { como, sqlMigracion } from "./helpers/rls-conjuntos";
import { H, MIGRACION_1713, SEMILLA_1713, aplicarHardening } from "./helpers/hardening-1713";

let db: PGlite;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(SEMILLA_1713);
}, 240_000);

afterAll(async () => {
  await db?.close();
});

async function activas(uid: string, arg: string): Promise<number> {
  return como(db, uid, async () => {
    const r = await db.query<{ cantActivas: number | bigint }>(
      `SELECT "cantActivas" FROM public.obtener_metricas_retencion(${arg})`,
    );
    return Number(r.rows[0]!.cantActivas);
  });
}

describe("SEC-02 · métricas de retención por cartera", () => {
  it("GIVEN la migración WHEN se busca THEN existe", () => {
    expect(sqlMigracion(MIGRACION_1713)).not.toBeNull();
  });

  it("GIVEN un coach WHEN llama con {} THEN solo su cartera", async () => {
    expect(await activas(H.COACH_A, "")).toBe(2);
    expect(await activas(H.COACH_B, "")).toBe(1);
  });

  it("GIVEN un coach WHEN llama con el id de otro coach THEN sigue viendo solo su cartera", async () => {
    expect(await activas(H.COACH_A, `'${H.COACH_B}'::uuid`)).toBe(2);
    expect(await activas(H.COACH_B, `'${H.COACH_A}'::uuid`)).toBe(1);
  });

  it("GIVEN un alumno WHEN llama THEN no cuenta a nadie", async () => {
    expect(await activas(H.ALUMNO_A, `'${H.COACH_A}'::uuid`)).toBe(0);
  });

  it("GIVEN un admin WHEN llama sin filtro o filtrando THEN todo o la cartera pedida", async () => {
    expect(await activas(H.ADMIN, "")).toBe(3);
    expect(await activas(H.ADMIN, `'${H.COACH_B}'::uuid`)).toBe(1);
  });

  it("GIVEN la migración WHEN se reaplica THEN no falla y la ACL queda en authenticated + service_role", async () => {
    expect(await aplicarHardening(db)).toBe(true);
    const r = await db.query<{ anon: boolean; auth: boolean; svc: boolean }>(`
      SELECT has_function_privilege('anon', 'public.obtener_metricas_retencion(uuid)', 'EXECUTE') AS anon,
             has_function_privilege('authenticated', 'public.obtener_metricas_retencion(uuid)', 'EXECUTE') AS auth,
             has_function_privilege('service_role', 'public.obtener_metricas_retencion(uuid)', 'EXECUTE') AS svc`);
    expect(r.rows[0]).toEqual({ anon: false, auth: true, svc: true });
  });
});
