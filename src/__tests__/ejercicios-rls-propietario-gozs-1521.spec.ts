import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1521: RLS de `ejercicios` por propietario, sobre Postgres real (PGlite). Datos inventados.
// Catálogo global: lo ven todos, solo lo toca un admin. Propio: solo su creador, más quien ve una
// rutina o un historial que lo usa (alumno asignado, incluida la sincronización `sync_alumno`).

const MIG = "20261224120000_ejercicios_rls_propietario.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const ADMIN = "00000000-0000-4000-8000-0000001521ad";
// GOZS-1765 (ADR-008, matriz fila 20): el catálogo global solo lo escribe el superadmin.
const SUPER = "00000000-0000-4000-8000-0000001521af";
const COACH_A = "00000000-0000-4000-8000-0000001521ca";
const COACH_B = "00000000-0000-4000-8000-0000001521cb";
const ALUMNO_A = "00000000-0000-4000-8000-0000001521a1";
const ALUMNO_B = "00000000-0000-4000-8000-0000001521b1";
const GLOBAL = "30000000-0000-4000-8000-000000152101";
const PROPIO_A = "30000000-0000-4000-8000-000000152102";
const PROPIO_A_LIBRE = "30000000-0000-4000-8000-000000152103";
const PROPIO_A_HISTORIAL = "30000000-0000-4000-8000-000000152104";
const PLAN_A = "40000000-0000-4000-8000-0000001521a1";
const DIA_A = "50000000-0000-4000-8000-0000001521a1";
const SESION_A = "70000000-0000-4000-8000-0000001521a1";

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

const idsVisibles = async (sub: string) =>
  (await como<{ id: string }>(sub, `SELECT id FROM public.ejercicios WHERE id = ANY($1::uuid[]) ORDER BY id`, [
    [GLOBAL, PROPIO_A, PROPIO_A_LIBRE, PROPIO_A_HISTORIAL],
  ])).rows.map((r) => r.id);

beforeAll(async () => {
  db = await crearDbMigrada();
  // Idempotencia: la migración se puede volver a aplicar.
  await aplicarMigracion(db, SQL_MIG);
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${ADMIN}','ad1521@t'),('${SUPER}','sa1521@t'),('${COACH_A}','ca1521@t'),('${COACH_B}','cb1521@t'),('${ALUMNO_A}','a1521@t'),('${ALUMNO_B}','b1521@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${ADMIN}','ad1521@t','Admin 1521','ADMIN',NULL),
      ('${SUPER}','sa1521@t','Super 1521','ADMIN',NULL),
      ('${COACH_A}','ca1521@t','Coach A 1521','ENTRENADOR',NULL),
      ('${COACH_B}','cb1521@t','Coach B 1521','ENTRENADOR',NULL),
      ('${ALUMNO_A}','a1521@t','Alumno A 1521','ALUMNO','${COACH_A}'),
      ('${ALUMNO_B}','b1521@t','Alumno B 1521','ALUMNO','${COACH_B}')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.platform_admins (user_id) VALUES ('${SUPER}');
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, url_video, creado_por) VALUES
      ('${GLOBAL}','Global 1521','{PIERNAS}',NULL,NULL),
      ('${PROPIO_A}','Propio A 1521','{ESPALDA}','https://video.test/propio-a',  '${COACH_A}'),
      ('${PROPIO_A_LIBRE}','Propio A libre 1521','{PECHO}',NULL,'${COACH_A}'),
      ('${PROPIO_A_HISTORIAL}','Propio A historial 1521','{HOMBROS}',NULL,'${COACH_A}');
    INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id, estado) VALUES
      ('${PLAN_A}','Plan A 1521','${ALUMNO_A}','${COACH_A}','ACTIVO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA_A}','${PLAN_A}','Día A',1);
    INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos) VALUES
      ('${DIA_A}','${PROPIO_A}',1,3,'8',90);
    INSERT INTO public.registro_sesiones (id, alumno_id, fecha) VALUES ('${SESION_A}','${ALUMNO_A}', timestamptz '2026-12-01 10:00+00');
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type) VALUES
      ('${SESION_A}','${PROPIO_A_HISTORIAL}',1,40,10,true,'NORMAL');
  `);
}, 120_000);

describe("GOZS-1521 · RLS de ejercicios por propietario", () => {
  it("el entrenador B no ve los ejercicios propios del entrenador A; el global sí", async () => {
    expect(await idsVisibles(COACH_B)).toEqual([GLOBAL]);
  });

  it("el entrenador A ve el global y todos los suyos", async () => {
    expect(await idsVisibles(COACH_A)).toEqual([GLOBAL, PROPIO_A, PROPIO_A_LIBRE, PROPIO_A_HISTORIAL]);
  });

  it("un alumno de otro entrenador no ve los ejercicios propios de A", async () => {
    expect(await idsVisibles(ALUMNO_B)).toEqual([GLOBAL]);
  });

  it("trampa: el alumno de A ve el ejercicio propio de su rutina con nombre y video, y el de su historial", async () => {
    expect(await idsVisibles(ALUMNO_A)).toEqual([GLOBAL, PROPIO_A, PROPIO_A_HISTORIAL]);
    const { rows } = await como<{ nombre: string; url_video: string }>(
      ALUMNO_A,
      `SELECT e.nombre, e.url_video FROM public.ejercicios_en_rutina er JOIN public.ejercicios e ON e.id = er.ejercicio_id WHERE er.dia_id = $1`,
      [DIA_A],
    );
    expect(rows).toEqual([{ nombre: "Propio A 1521", url_video: "https://video.test/propio-a" }]);
  });

  it("trampa: la sincronización offline (sync_alumno) trae el ejercicio propio con nombre y video", async () => {
    const { rows } = await como<{ r: { plan: { ejercicios: Array<{ id: string; nombre: string; url_video: string }> } } }>(
      ALUMNO_A,
      `SELECT public.sync_alumno('{}'::jsonb) AS r`,
    );
    const ejercicios = rows[0]!.r.plan.ejercicios;
    expect(ejercicios.map((e) => [e.id, e.nombre, e.url_video])).toEqual([[PROPIO_A, "Propio A 1521", "https://video.test/propio-a"]]);
  });

  it("trampa: un UPDATE directo de B sobre un ejercicio de A afecta 0 filas", async () => {
    const res = await como(COACH_B, `UPDATE public.ejercicios SET nombre = 'Pisado' WHERE id = $1`, [PROPIO_A]);
    expect(res.affectedRows).toBe(0);
    const del = await como(COACH_B, `DELETE FROM public.ejercicios WHERE id = $1`, [PROPIO_A_LIBRE]);
    expect(del.affectedRows).toBe(0);
    const { rows } = await db.query<{ nombre: string }>(`SELECT nombre FROM public.ejercicios WHERE id = $1`, [PROPIO_A]);
    expect(rows[0]!.nombre).toBe("Propio A 1521");
  });

  it("un entrenador no puede editar ni borrar el catálogo global", async () => {
    expect((await como(COACH_A, `UPDATE public.ejercicios SET nombre = 'Pisado' WHERE id = $1`, [GLOBAL])).affectedRows).toBe(0);
    expect((await como(COACH_A, `DELETE FROM public.ejercicios WHERE id = $1`, [GLOBAL])).affectedRows).toBe(0);
    const { rows } = await db.query<{ nombre: string }>(`SELECT nombre FROM public.ejercicios WHERE id = $1`, [GLOBAL]);
    expect(rows[0]!.nombre).toBe("Global 1521");
  });

  it("el superadmin edita un ejercicio global y se guarda; un admin (head coach) de una org no (GOZS-1765)", async () => {
    expect((await como(ADMIN, `UPDATE public.ejercicios SET nombre = 'Pisado por admin' WHERE id = $1`, [GLOBAL])).affectedRows).toBe(0);
    const res = await como(SUPER, `UPDATE public.ejercicios SET nombre = 'Global 1521 editado' WHERE id = $1`, [GLOBAL]);
    expect(res.affectedRows).toBe(1);
    const { rows } = await db.query<{ nombre: string }>(`SELECT nombre FROM public.ejercicios WHERE id = $1`, [GLOBAL]);
    expect(rows[0]!.nombre).toBe("Global 1521 editado");
  });

  it("el creador edita y borra lo suyo, pero no lo puede volver global ni pasárselo a otro", async () => {
    expect((await como(COACH_A, `UPDATE public.ejercicios SET nombre = 'Propio A libre editado' WHERE id = $1`, [PROPIO_A_LIBRE])).affectedRows).toBe(1);
    await expect(como(COACH_A, `UPDATE public.ejercicios SET creado_por = NULL WHERE id = $1`, [PROPIO_A_LIBRE])).rejects.toThrow(/row-level security/);
    await expect(como(COACH_A, `UPDATE public.ejercicios SET creado_por = $2 WHERE id = $1`, [PROPIO_A_LIBRE, COACH_B])).rejects.toThrow(/row-level security/);
    expect((await como(COACH_A, `DELETE FROM public.ejercicios WHERE id = $1`, [PROPIO_A_LIBRE])).affectedRows).toBe(1);
  });

  it("INSERT de entrenador fuerza creado_por = auth.uid(); el global solo lo crea el superadmin", async () => {
    const insertar = (sub: string, id: string, creadoPor: string | null) =>
      como(sub, `INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES ($1, $2, '{PIERNAS}', $3)`, [id, `Nuevo ${id.slice(-4)}`, creadoPor]);
    await expect(insertar(COACH_B, "30000000-0000-4000-8000-000000152110", COACH_B)).resolves.toBeDefined();
    await expect(insertar(COACH_B, "30000000-0000-4000-8000-000000152111", null)).rejects.toThrow(/row-level security/);
    await expect(insertar(COACH_B, "30000000-0000-4000-8000-000000152112", COACH_A)).rejects.toThrow(/row-level security/);
    await expect(insertar(ALUMNO_A, "30000000-0000-4000-8000-000000152113", ALUMNO_A)).rejects.toThrow(/row-level security/);
    await expect(insertar(ADMIN, "30000000-0000-4000-8000-000000152115", null)).rejects.toThrow(/row-level security/);
    await expect(insertar(SUPER, "30000000-0000-4000-8000-000000152114", null)).resolves.toBeDefined();
  });

  // GOZS-1765: además de las 4 permisivas, las 4 RESTRICTIVE de aislamiento por org (una por acción),
  // su clon para org_definer (_def) y la permisiva de org_definer (lote 2).
  it("solo quedan las 4 policies nuevas sobre ejercicios, más las 4 de aislamiento por org", async () => {
    const { rows } = await db.query<{ policyname: string; permissive: string }>(
      `SELECT policyname, permissive FROM pg_policies WHERE schemaname = 'public' AND tablename = 'ejercicios' ORDER BY policyname`,
    );
    expect(rows.map((r) => [r.policyname, r.permissive])).toEqual([
      ["ejercicios_aislamiento_org_delete", "RESTRICTIVE"],
      ["ejercicios_aislamiento_org_delete_def", "RESTRICTIVE"],
      ["ejercicios_aislamiento_org_insert", "RESTRICTIVE"],
      ["ejercicios_aislamiento_org_insert_def", "RESTRICTIVE"],
      ["ejercicios_aislamiento_org_select", "RESTRICTIVE"],
      ["ejercicios_aislamiento_org_select_def", "RESTRICTIVE"],
      ["ejercicios_aislamiento_org_update", "RESTRICTIVE"],
      ["ejercicios_aislamiento_org_update_def", "RESTRICTIVE"],
      ["ejercicios_delete_propio_o_admin", "PERMISSIVE"],
      ["ejercicios_insert_propio_o_admin", "PERMISSIVE"],
      ["ejercicios_org_definer", "PERMISSIVE"],
      ["ejercicios_select_global_propio_o_en_uso", "PERMISSIVE"],
      ["ejercicios_update_propio_o_admin", "PERMISSIVE"],
    ]);
  });
});
