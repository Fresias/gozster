import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { type PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1590: la disposición del canvas vive en `canvas_layout_entrenador`, una fila por entrenador.
// RLS: cada usuario lee, crea y actualiza solo la suya; nadie lee ni pisa la ajena.

const COACH_A = "00000000-0000-4000-8000-000000159001";
const COACH_B = "00000000-0000-4000-8000-000000159002";

let db: PGlite;

async function como<T>(uid: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec("RESET ROLE");
  if (uid) {
    await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ sub: uid, role: "authenticated" }),
    ]);
    await db.exec("SET ROLE authenticated");
  } else {
    await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role: "anon" })]);
    await db.exec("SET ROLE anon");
  }
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("RESET ROLE");
  }
}

const upsert = (layout: object) =>
  `INSERT INTO public.canvas_layout_entrenador (entrenador_id, layout)
   VALUES ((SELECT auth.uid()), '${JSON.stringify(layout)}'::jsonb)
   ON CONFLICT (entrenador_id) DO UPDATE SET layout = EXCLUDED.layout, updated_at = now()
   RETURNING entrenador_id`;

describe("GOZS-1590: canvas_layout_entrenador (RLS por entrenador)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`INSERT INTO auth.users (id, email) VALUES
      ('${COACH_A}', 'coach.a@gozster.local'), ('${COACH_B}', 'coach.b@gozster.local')`);
  });

  afterAll(async () => {
    await db?.close();
  });

  it("cada entrenador guarda su layout y al releer ve el suyo, sin pisar al otro", async () => {
    await como(COACH_A, upsert({ version: 2, leftColumn: ["salud_anamnesis"], rightColumn: [] }));
    await como(COACH_B, upsert({ version: 2, leftColumn: [], rightColumn: ["salud_anamnesis"] }));
    // A reordena otra vez: el upsert actualiza su fila, no crea otra.
    await como(COACH_A, upsert({ version: 2, leftColumn: ["metricas_1rm"], rightColumn: [] }));

    const a = await como<{ layout: { leftColumn: string[] } }>(COACH_A, "SELECT layout FROM public.canvas_layout_entrenador");
    const b = await como<{ layout: { rightColumn: string[] } }>(COACH_B, "SELECT layout FROM public.canvas_layout_entrenador");
    expect(a).toHaveLength(1);
    expect(a[0]!.layout.leftColumn).toEqual(["metricas_1rm"]);
    expect(b).toHaveLength(1);
    expect(b[0]!.layout.rightColumn).toEqual(["salud_anamnesis"]);
  });

  it("otro entrenador no lee ni actualiza el layout ajeno", async () => {
    const ajeno = await como(COACH_B, "SELECT * FROM public.canvas_layout_entrenador WHERE entrenador_id = $1", [COACH_A]);
    expect(ajeno).toHaveLength(0);

    const pisado = await como(
      COACH_B,
      `UPDATE public.canvas_layout_entrenador SET layout = '{"hack":true}'::jsonb WHERE entrenador_id = $1 RETURNING id`,
      [COACH_A]
    );
    expect(pisado).toHaveLength(0);
    const real = await db.query<{ layout: { leftColumn: string[] } }>(
      "SELECT layout FROM public.canvas_layout_entrenador WHERE entrenador_id = $1",
      [COACH_A]
    );
    expect(real.rows[0]!.layout.leftColumn).toEqual(["metricas_1rm"]);
  });

  it("no se puede insertar una fila a nombre de otro ni reasignar la propia", async () => {
    await expect(
      como(COACH_B, `INSERT INTO public.canvas_layout_entrenador (entrenador_id, layout) VALUES ($1, '{}'::jsonb)`, [COACH_A])
    ).rejects.toThrow(/row-level security/i);
    await expect(
      como(COACH_B, `UPDATE public.canvas_layout_entrenador SET entrenador_id = $1`, [COACH_A])
    ).rejects.toThrow();
  });

  it("anon no tiene acceso y nadie borra filas", async () => {
    await expect(como(null, "SELECT * FROM public.canvas_layout_entrenador")).rejects.toThrow(/permission denied/i);
    await expect(como(COACH_A, "DELETE FROM public.canvas_layout_entrenador")).rejects.toThrow(/permission denied/i);
  });

  it("el layout tiene que ser un objeto chico", async () => {
    await expect(
      como(COACH_A, `UPDATE public.canvas_layout_entrenador SET layout = '[1,2]'::jsonb`)
    ).rejects.toThrow(/canvas_layout_entrenador_layout_objeto_chico/);
    const grande = JSON.stringify({ basura: "x".repeat(20000) });
    await expect(
      como(COACH_A, `UPDATE public.canvas_layout_entrenador SET layout = $1::jsonb`, [grande])
    ).rejects.toThrow(/canvas_layout_entrenador_layout_objeto_chico/);
  });
});
