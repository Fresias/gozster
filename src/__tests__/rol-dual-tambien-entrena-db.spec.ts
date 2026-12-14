import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { aplicarMigracion, listarMigraciones, MIGRATIONS_DIR, STUBS } from "./helpers/pglite-migrada";

// GOZS-1530: rol dual formal (`perfiles.tambien_entrena`). La base se arma con las migraciones previas,
// se siembran los perfiles como quedaron en prod por SQL (atajo `profesor_asignado_id`) y recién ahí se
// aplica la migración: el backfill tiene que activarlos solo.

const MIGRACIONES = [
  "20261227120000_rol_dual_tambien_entrena.sql",
  "20261227120100_rol_dual_qa_ajustes.sql",
];

const id = (n: number) => `15300000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const U = {
  ADMIN: id(0xa1), // ADMIN que también entrena con COACH_B de titular (configurado por SQL)
  COACH_SELF: id(0xc1), // ENTRENADOR que también entrena con él mismo de titular (configurado por SQL)
  COACH_A: id(0xc2), // titular de alumnos reales; activa «También entrena» por la RPC
  COACH_B: id(0xc3), // titular del ADMIN y (después) de COACH_A
  COACH_SIN: id(0xc4), // ENTRENADOR sin «También entrena»
  AL_1: id(0xe1), // alumnos reales de COACH_A
  AL_2: id(0xe2),
};

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function directorio(sub: string): Promise<string[]> {
  const r = await como<{ v: { filas: { id: string }[] } }>(sub, `SELECT public.vista_alumnos(NULL, 100, '{"pestana":"activos"}'::jsonb) AS v`);
  return r.rows[0]!.v.filas.map((f) => f.id).sort();
}

async function activos(sub: string): Promise<number> {
  const r = await como<{ c: { activos: number } }>(sub, `SELECT public.contar_alumnos(NULL) AS c`);
  return r.rows[0]!.c.activos;
}

async function datasetIds(sub: string): Promise<string[]> {
  const r = await como<{ d: { alumnos: { id: string }[] } }>(sub, `SELECT public.obtener_dataset_studio() AS d`);
  return r.rows[0]!.d.alumnos.map((a) => a.id).sort();
}

async function flags(): Promise<Record<string, boolean>> {
  const r = await db.query<{ id: string; t: boolean }>(`SELECT id::text, tambien_entrena AS t FROM public.perfiles`);
  return Object.fromEntries(r.rows.map((x) => [x.id, x.t]));
}

const ordenar = (xs: string[]) => [...xs].sort();

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(STUBS);
  const previas = listarMigraciones().filter((f) => f < MIGRACIONES[0]!);
  for (const f of previas) await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf-8"));

  // Estado de prod antes de la migración: el atajo por SQL.
  await db.exec(`
    SET session_replication_role = replica;
    INSERT INTO auth.users (id, email) VALUES
      ${Object.values(U).map((u, i) => `('${u}', 'u${i}@t1530')`).join(", ")};
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${U.ADMIN}', 'u0@t1530', 'Admin Dual', 'ADMIN', '${U.COACH_B}', 'ACTIVA'),
      ('${U.COACH_SELF}', 'u1@t1530', 'Coach Self', 'ENTRENADOR', '${U.COACH_SELF}', 'ACTIVA'),
      ('${U.COACH_A}', 'u2@t1530', 'Coach A', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${U.COACH_B}', 'u3@t1530', 'Coach B', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${U.COACH_SIN}', 'u4@t1530', 'Coach Sin', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${U.AL_1}', 'u5@t1530', 'Alumno Uno', 'ALUMNO', '${U.COACH_A}', 'ACTIVA'),
      ('${U.AL_2}', 'u6@t1530', 'Alumno Dos', 'ALUMNO', '${U.COACH_A}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
    SET session_replication_role = origin;
  `);

  for (const m of MIGRACIONES) await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, m), "utf-8"));
}, 300_000);

afterAll(async () => {
  await db?.close();
});

describe("GOZS-1530 · rol dual formal (tambien_entrena)", () => {
  it("trampa: el backfill activa a los perfiles de prod configurados por SQL, sin tocar al resto", async () => {
    const f = await flags();
    expect(f[U.ADMIN]).toBe(true);
    expect(f[U.COACH_SELF]).toBe(true);
    expect(f[U.COACH_A]).toBe(false);
    expect(f[U.COACH_B]).toBe(false);
    expect(f[U.COACH_SIN]).toBe(false);
    expect(f[U.AL_1]).toBe(false); // los alumnos son alumnos por rol, no por bandera
  });

  it("la migración es reaplicable y no reactiva a quien apagó la bandera", async () => {
    await db.query(`UPDATE public.perfiles SET tambien_entrena = false WHERE id = $1`, [U.COACH_SELF]);
    for (const m of MIGRACIONES) await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, m), "utf-8"));
    expect((await flags())[U.COACH_SELF]).toBe(false);
    await db.query(`UPDATE public.perfiles SET tambien_entrena = true WHERE id = $1`, [U.COACH_SELF]);
  });

  it("GIVEN entrenador con «También entrena» y él mismo de titular THEN se ve, cuenta en activos y puede asignarse una rutina", async () => {
    expect(await directorio(U.COACH_SELF)).toEqual([U.COACH_SELF]);
    expect(await activos(U.COACH_SELF)).toBe(1);
    expect(await datasetIds(U.COACH_SELF)).toEqual([U.COACH_SELF]);
    const plan = await como<{ id: string }>(
      U.COACH_SELF,
      `INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre) VALUES ($1, $1, 'Mi rutina') RETURNING id::text`,
      [U.COACH_SELF],
    );
    expect(plan.rows).toHaveLength(1);
  });

  it("GIVEN admin con «También entrena» y otro entrenador de titular THEN ese entrenador lo ve como alumno y puede asignarle rutinas", async () => {
    expect(await directorio(U.COACH_B)).toEqual([U.ADMIN]);
    expect(await activos(U.COACH_B)).toBe(1);
    const plan = await como<{ id: string }>(
      U.COACH_B,
      `INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre) VALUES ($1, $2, 'Rutina admin') RETURNING id::text`,
      [U.COACH_B, U.ADMIN],
    );
    expect(plan.rows).toHaveLength(1);
  });

  it("GIVEN entrenador sin «También entrena» (aunque tenga titular) THEN no aparece en ningún listado ni contador", async () => {
    // Un auxiliar dado de alta hoy: titular = ADMIN, sin bandera.
    await db.query(`UPDATE public.perfiles SET profesor_asignado_id = $1 WHERE id = $2`, [U.ADMIN, U.COACH_SIN]);
    const delAdmin = await directorio(U.ADMIN);
    expect(delAdmin).not.toContain(U.COACH_SIN);
    expect(delAdmin).not.toContain(U.COACH_B);
    expect(delAdmin).toEqual(ordenar([U.ADMIN, U.COACH_SELF, U.AL_1, U.AL_2]));
    expect(await activos(U.ADMIN)).toBe(4);
    expect(await datasetIds(U.ADMIN)).not.toContain(U.COACH_SIN);
    const cuotas = await como<{ alumno_id: string }>(U.ADMIN, `SELECT alumno_id::text FROM public.v_estado_alumno`);
    const enCobros = cuotas.rows.map((r) => r.alumno_id);
    expect(enCobros).not.toContain(U.COACH_SIN);
    expect(enCobros).toContain(U.ADMIN);
    expect(enCobros).toContain(U.COACH_SELF);
    // Y el admin, titular del auxiliar, tampoco lo ve en su propio directorio de entrenador.
    await db.query(`UPDATE public.perfiles SET profesor_asignado_id = NULL WHERE id = $1`, [U.COACH_SIN]);
  });

  it("trampa: COACH_A (titular de alumnos reales) activa «También entrena» con COACH_B de titular → COACH_B ve solo a COACH_A, no a sus alumnos", async () => {
    await como(U.COACH_A, `SELECT public.configurar_tambien_entrena($1, true, $2)`, [U.COACH_A, U.COACH_B]);
    expect(await directorio(U.COACH_B)).toEqual(ordenar([U.ADMIN, U.COACH_A]));
    expect(await activos(U.COACH_B)).toBe(2);
    expect(await datasetIds(U.COACH_B)).toEqual(ordenar([U.ADMIN, U.COACH_A]));
    const visibles = await como<{ id: string }>(U.COACH_B, `SELECT id::text FROM public.perfiles WHERE id IN ($1, $2)`, [U.AL_1, U.AL_2]);
    expect(visibles.rows).toEqual([]);
    // COACH_A sigue viendo a sus alumnos (y no a sí mismo: su titular es COACH_B).
    expect(await directorio(U.COACH_A)).toEqual(ordenar([U.AL_1, U.AL_2]));
  });

  it("solo un admin o el propio entrenador cambia la bandera (ni siquiera su titular)", async () => {
    await expect(como(U.COACH_B, `SELECT public.configurar_tambien_entrena($1, false)`, [U.COACH_A])).rejects.toThrow(
      /administrador o el propio entrenador/,
    );
    await expect(
      como(U.COACH_B, `UPDATE public.perfiles SET tambien_entrena = false WHERE id = $1`, [U.COACH_A]),
    ).rejects.toThrow(/administrador o el propio entrenador/);
    await expect(como(U.COACH_SIN, `SELECT public.configurar_tambien_entrena($1, true)`, [U.COACH_SIN])).rejects.toThrow(
      /titular/,
    );
    await expect(
      como(U.COACH_SIN, `SELECT public.configurar_tambien_entrena($1, true, $2)`, [U.COACH_SIN, U.AL_1]),
    ).rejects.toThrow(/entrenador o administrador activo/);
    await expect(como(U.ADMIN, `SELECT public.configurar_tambien_entrena($1, true, $2)`, [U.AL_1, U.COACH_A])).rejects.toThrow(
      /solo para entrenadores/,
    );
    await expect(
      como(U.AL_1, `UPDATE public.perfiles SET tambien_entrena = true WHERE id = $1`, [U.AL_1]),
    ).rejects.toThrow(/administrador o el propio entrenador/);
  });

  it("un admin activa a otro entrenador y el propio entrenador lo desactiva: deja de ser alumno", async () => {
    await como(U.ADMIN, `SELECT public.configurar_tambien_entrena($1, true, $1)`, [U.COACH_SIN]);
    expect(await directorio(U.COACH_SIN)).toEqual([U.COACH_SIN]);
    await como(U.COACH_SIN, `SELECT public.configurar_tambien_entrena($1, false)`, [U.COACH_SIN]);
    expect(await directorio(U.COACH_SIN)).toEqual([]);
    expect(await activos(U.COACH_SIN)).toBe(0);
  });

  it("ranking, KPIs y retención incluyen al staff con «También entrena» (incluido el propio llamante) y excluyen al resto", async () => {
    const EJ = id(0xf1);
    await db.exec(`
      INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ}', 'Back Squat 1530') ON CONFLICT (id) DO NOTHING;
      UPDATE public.perfiles SET sexo = 'M', peso_corporal_kg = 80
       WHERE id IN ('${U.ADMIN}', '${U.COACH_SELF}', '${U.COACH_SIN}', '${U.AL_1}');
      INSERT INTO public.alumno_actividades (alumno_id, actividad, pase_libre) VALUES
        ('${U.ADMIN}', 'FUNCIONAL', true),
        ('${U.COACH_SELF}', 'FUNCIONAL', true),
        ('${U.COACH_SIN}', 'FUNCIONAL', true),
        ('${U.AL_1}', 'FUNCIONAL', true)
      ON CONFLICT DO NOTHING;
      INSERT INTO private.marcas_alumno_ejercicio (alumno_id, ejercicio_id, mejor_peso, mejor_reps, mejor_fecha, mejor_serie_id) VALUES
        ('${U.ADMIN}', '${EJ}', 140, 1, '2026-12-10T12:00:00Z', gen_random_uuid()),
        ('${U.COACH_SELF}', '${EJ}', 130, 1, '2026-12-10T12:00:00Z', gen_random_uuid()),
        ('${U.COACH_SIN}', '${EJ}', 200, 1, '2026-12-10T12:00:00Z', gen_random_uuid()),
        ('${U.AL_1}', '${EJ}', 110, 1, '2026-12-10T12:00:00Z', gen_random_uuid())
      ON CONFLICT (alumno_id, ejercicio_id) DO UPDATE SET mejor_peso = EXCLUDED.mejor_peso;
    `);

    // vista_ranking: COACH_SELF compite en su propio ranking (con y sin ejercicio); ADMIN también se ve; COACH_SIN queda afuera.
    const rSelf = await como<{ v: { ejercicio_id: string | null; filas: { alumno_id: string }[] } }>(
      U.COACH_SELF,
      `SELECT public.vista_ranking() AS v`,
    );
    expect(rSelf.rows[0]!.v.ejercicio_id).toBe(EJ);
    expect(rSelf.rows[0]!.v.filas.map((f) => f.alumno_id)).toEqual([U.COACH_SELF]);

    const rAdmin = await como<{ v: { filas: { alumno_id: string }[] } }>(
      U.ADMIN,
      `SELECT public.vista_ranking($1::uuid) AS v`,
      [EJ],
    );
    const idsAdmin = rAdmin.rows[0]!.v.filas.map((f) => f.alumno_id);
    expect(idsAdmin).toEqual([U.ADMIN, U.COACH_SELF, U.AL_1]);
    expect(idsAdmin).not.toContain(U.COACH_SIN);

    // obtener_kpis_negocio: activos_fin cuenta ADMIN, COACH_SELF, COACH_A, AL_1 y AL_2 (= 5), excluye COACH_B y COACH_SIN.
    const kpis = await como<{ activos_fin: string | number }>(
      U.ADMIN,
      `SELECT activos_fin FROM public.obtener_kpis_negocio(CURRENT_DATE - 30, CURRENT_DATE)`,
    );
    expect(Number(kpis.rows[0]!.activos_fin)).toBe(5);

    // obtener_metricas_retencion: global (= 5), COACH_SELF (= 1) y COACH_B (= 2: ADMIN + COACH_A).
    const retGlobal = await como<{ cantActivas: string | number }>(
      U.ADMIN,
      `SELECT "cantActivas" FROM public.obtener_metricas_retencion(NULL)`,
    );
    expect(Number(retGlobal.rows[0]!.cantActivas)).toBe(5);
    const retSelf = await como<{ cantActivas: string | number }>(
      U.COACH_SELF,
      `SELECT "cantActivas" FROM public.obtener_metricas_retencion($1::uuid)`,
      [U.COACH_SELF],
    );
    expect(Number(retSelf.rows[0]!.cantActivas)).toBe(1);
    const retCoachB = await como<{ cantActivas: string | number }>(
      U.COACH_B,
      `SELECT "cantActivas" FROM public.obtener_metricas_retencion($1::uuid)`,
      [U.COACH_B],
    );
    expect(Number(retCoachB.rows[0]!.cantActivas)).toBe(2);

    // obtener_ranking_funcional_alumno: ADMIN, COACH_SELF y AL_1 compiten; COACH_SIN queda afuera.
    const rfAdmin = await como<{ nombre_corto: string; es_usuario_actual: boolean }>(
      U.ADMIN,
      `SELECT nombre_corto, es_usuario_actual FROM public.obtener_ranking_funcional_alumno($1::uuid)`,
      [EJ],
    );
    expect(rfAdmin.rows.map((r) => r.nombre_corto)).toEqual(["Admin D.", "Coach S.", "Alumno U."]);
    expect(rfAdmin.rows.find((r) => r.nombre_corto === "Admin D.")?.es_usuario_actual).toBe(true);
    expect(rfAdmin.rows.filter((r) => r.nombre_corto === "Coach S.")).toHaveLength(1);
    expect(rfAdmin.rows.find((r) => r.nombre_corto === "Coach S.")?.es_usuario_actual).toBe(false);
  });
});
