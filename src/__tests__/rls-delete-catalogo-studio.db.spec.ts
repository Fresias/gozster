// GOZS-1713 (SEC-03) · borrar clases, horarios y feriados queda para el admin o un entrenador con
// acceso financiero; el resto del staff los sigue creando y editando, pero no los borra.
// GOZS-1768: el acceso financiero del coach pasa a solo lectura; borrar queda solo para el head coach (ADMIN).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { como, sqlMigracion } from "./helpers/rls-conjuntos";
import { H, MIGRACION_1713, SEMILLA_1713, aplicarHardening, intentar } from "./helpers/hardening-1713";

const TABLAS = ["clases", "clases_horario", "feriados"] as const;

let db: PGlite;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(SEMILLA_1713);
  await db.exec(`
    SET session_replication_role = replica;
    INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad)
      VALUES ('${H.CLASE}', 'FUNCIONAL', now() + interval '3 day', 60, 20);
    INSERT INTO public.clases_horario (id, actividad, dia_semana, hora_inicio, duracion_minutos, capacidad)
      VALUES ('${H.HORARIO}', 'BOXEO', 2, '19:00', 60, 15);
    INSERT INTO public.feriados (fecha, nombre, tipo) VALUES ('2099-07-09', 'Feriado 1713', 'INAMOVIBLE');
    SET session_replication_role = origin;
  `);
}, 240_000);

afterAll(async () => {
  await db?.close();
});

async function borrados(uid: string): Promise<Record<string, number | string>> {
  return como(db, uid, async () => {
    const r: Record<string, number | string> = {};
    for (const t of TABLAS) r[t] = await intentar(db, `DELETE FROM public.${t}`);
    return r;
  });
}

describe("SEC-03 · DELETE del catálogo del estudio", () => {
  it("GIVEN la migración WHEN se busca THEN existe", () => {
    expect(sqlMigracion(MIGRACION_1713)).not.toBeNull();
  });

  it("GIVEN un coach sin acceso financiero WHEN borra clases/horarios/feriados THEN 0 filas", async () => {
    expect(await borrados(H.COACH_A)).toEqual({ clases: 0, clases_horario: 0, feriados: 0 });
  });

  it("GIVEN un coach sin acceso financiero WHEN edita un horario THEN sigue pudiendo", async () => {
    const r = await como(db, H.COACH_A, () =>
      intentar(db, `UPDATE public.clases_horario SET capacidad = 16 WHERE id = '${H.HORARIO}'`),
    );
    expect(r).toBe(1);
  });

  it("GIVEN un alumno WHEN borra THEN 0 filas", async () => {
    expect(await borrados(H.ALUMNO_A)).toEqual({ clases: 0, clases_horario: 0, feriados: 0 });
  });

  it("GIVEN un coach con acceso financiero (solo lectura) WHEN borra THEN 0 filas; el admin borra las tres", async () => {
    expect(await borrados(H.COACH_FIN)).toEqual({ clases: 0, clases_horario: 0, feriados: 0 });
    expect(await borrados(H.ADMIN)).toEqual({ clases: 1, clases_horario: 1, feriados: 1 });
  });

  it("GIVEN la migración WHEN se reaplica THEN no falla y deja una sola policy DELETE por tabla", async () => {
    expect(await aplicarHardening(db)).toBe(true);
    const r = await db.query<{ tablename: string; policyname: string }>(`
      SELECT tablename, policyname FROM pg_policies
      WHERE schemaname = 'public' AND cmd = 'DELETE' AND tablename IN ('clases', 'clases_horario', 'feriados')
      ORDER BY tablename, policyname`);
    // GOZS-1765: feriados suma su RESTRICTIVE de DELETE (globales: solo superadmin o staff de GOZS);
    // clases y clases_horario tienen la suya como FOR ALL (cmd = 'ALL').
    expect(r.rows).toEqual([
      { tablename: "clases", policyname: "clases_delete_admin_financiero" },
      { tablename: "clases_horario", policyname: "clases_horario_delete_admin_financiero" },
      { tablename: "feriados", policyname: "feriados_aislamiento_org_delete" },
      { tablename: "feriados", policyname: "feriados_aislamiento_org_delete_def" },
      { tablename: "feriados", policyname: "feriados_delete_admin_financiero" },
    ]);
  });
});
