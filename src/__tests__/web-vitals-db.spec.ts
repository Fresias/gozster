import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1436 (T-03): tabla `web_vitals` sobre la base migrada (PGlite).
// Insert solo para `authenticated`, sin SELECT para clientes, sin datos personales y retención de 90 días.

const COACH = "00000000-0000-0000-0000-0000000014a6";
const UUID = "5f0c2a8e-1b3d-4e6f-9a7b-0c1d2e3f4a5b";

let db: PGlite;

function como<T>(rol: "authenticated" | "anon", sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    const claims = rol === "authenticated" ? { sub: COACH, role: "authenticated" } : { role: "anon" };
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

const INSERT = `INSERT INTO public.web_vitals (superficie, ruta, metrica, valor, rating, tipo_navegacion, build_sha)
  VALUES ($1, $2, $3, $4, 'good', 'navigate', 'abc1234')`;

describe("GOZS-1436 · web_vitals (RLS, privacidad y retención)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
  });

  it("no tiene columnas de usuario ni datos personales", async () => {
    const r = await db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'web_vitals' ORDER BY column_name`,
    );
    expect(r.rows.map((c) => c.column_name)).toEqual([
      "build_sha",
      "created_at",
      "id",
      "metrica",
      "rating",
      "ruta",
      "superficie",
      "tipo_navegacion",
      "valor",
    ]);
  });

  it("authenticated inserta pero no puede leer", async () => {
    await como("authenticated", INSERT, ["studio", "/studio/agenda", "LCP", 2100.5]);
    await expect(como("authenticated", `SELECT * FROM public.web_vitals`)).rejects.toThrow(/permission denied/);
    const r = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.web_vitals WHERE ruta = '/studio/agenda'`);
    expect(r.rows[0]!.n).toBe(1);
  });

  it("anon no inserta", async () => {
    await expect(como("anon", INSERT, ["studio", "/studio", "LCP", 1])).rejects.toThrow(/permission denied/);
  });

  it("TRAMPA: una ruta con uuid o con query se rechaza en la base", async () => {
    await expect(como("authenticated", INSERT, ["studio", `/studio/alumnos/${UUID}`, "LCP", 1])).rejects.toThrow(
      /web_vitals_ruta/,
    );
    await expect(como("authenticated", INSERT, ["studio", `/studio?ficha=x`, "LCP", 1])).rejects.toThrow(
      /web_vitals_ruta/,
    );
  });

  it("rechaza métricas, superficies o valores fuera de contrato", async () => {
    await expect(como("authenticated", INSERT, ["studio", "/studio", "FCP", 1])).rejects.toThrow(/web_vitals_metrica/);
    await expect(como("authenticated", INSERT, ["otra", "/studio", "LCP", 1])).rejects.toThrow(/web_vitals_superficie/);
    await expect(como("authenticated", INSERT, ["studio", "/studio", "LCP", -1])).rejects.toThrow(/web_vitals_valor/);
  });

  it("purgar_web_vitals borra lo de más de 90 días y conserva lo reciente", async () => {
    await db.query(
      `INSERT INTO public.web_vitals (superficie, ruta, metrica, valor, created_at) VALUES
        ('athlete', '/athlete/viejo', 'TTFB', 100, now() - interval '91 days'),
        ('athlete', '/athlete/reciente', 'TTFB', 100, now() - interval '89 days')`,
    );
    const borradas = await db.query<{ n: number }>(`SELECT public.purgar_web_vitals() AS n`);
    expect(borradas.rows[0]!.n).toBeGreaterThanOrEqual(1);
    const r = await db.query<{ ruta: string }>(`SELECT ruta FROM public.web_vitals WHERE superficie = 'athlete'`);
    expect(r.rows.map((x) => x.ruta)).toEqual(["/athlete/reciente"]);
  });

  it("los clientes no pueden ejecutar la purga", async () => {
    await expect(como("authenticated", `SELECT public.purgar_web_vitals()`)).rejects.toThrow(/permission denied/);
  });
});
