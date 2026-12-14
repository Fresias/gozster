import * as fs from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { RUTA_SQL_LIMPIAR, armarCorrida, validarReemplazos } from "../../scripts/limpiar-ejercicios-propios.mjs";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1522 (decisión de Gabriel, 2026-12-14): lo de la biblioteca queda y lo creado por una
// persona se borra, sin reemplazos. Antes se saca de las rutinas; lo que tiene historial no se borra.

const COACH = "15220000-0000-4000-8000-0000000000a1";
const ALUMNO = "15220000-0000-4000-8000-0000000000a2";
const PLAN = "15220000-0000-4000-8000-0000000000b1";
const PLANTILLA = "15220000-0000-4000-8000-0000000000b2";
const DIA = "15220000-0000-4000-8000-0000000000c1";
const DIA_PLANTILLA = "15220000-0000-4000-8000-0000000000c2";
const SESION = "15220000-0000-4000-8000-0000000000d1";

const SIN_USO = "15220000-0000-4000-8000-0000000000e1";
const EN_RUTINAS = "15220000-0000-4000-8000-0000000000e2";
const CON_SERIES = "15220000-0000-4000-8000-0000000000e3";

const eer = (n: number) => `15220000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
let CAT: string[] = [];

type Reporte = { seccion: string; detalle: string }[];

async function correr(db: PGlite, aplicar: boolean): Promise<Reporte> {
  const corrida = armarCorrida(fs.readFileSync(RUTA_SQL_LIMPIAR, "utf8"), aplicar);
  // Mismo SQL que psql: separo la última sentencia (COMMIT/ROLLBACK) para leer el reporte antes.
  const fin = aplicar ? "COMMIT;" : "ROLLBACK;";
  const seleccion = "SELECT seccion, detalle FROM le_reporte ORDER BY orden, clave, detalle;";
  await db.exec(corrida.slice(0, corrida.lastIndexOf(fin)).replace(seleccion, ""));
  const reporte = (await db.query<{ seccion: string; detalle: string }>(seleccion)).rows;
  await db.exec(fin);
  return reporte;
}

const linea = (r: Reporte, id: string) => r.find((x) => x.detalle.endsWith(`id ${id}`));

describe("limpiar-ejercicios-propios (GOZS-1522)", () => {
  let db: PGlite;

  // Todo lo que la limpieza puede tocar.
  const huella = async () =>
    JSON.stringify([
      (await db.query("SELECT id, nombre, creado_por FROM public.ejercicios ORDER BY id")).rows,
      (await db.query("SELECT * FROM public.ejercicios_en_rutina ORDER BY id")).rows,
      (await db.query("SELECT id, updated_at FROM public.planes_entrenamiento ORDER BY id")).rows,
      (await db.query("SELECT id, updated_at FROM public.dias_rutina ORDER BY id")).rows,
      (await db.query("SELECT id, ejercicio_id, peso_kg, reps_hechas, updated_at FROM public.registro_series ORDER BY id")).rows,
    ]);

  const dia = async (id: string) =>
    (
      await db.query<{ id: string; ejercicio_id: string; orden: number; es_superserie: boolean; grupo_superserie: number | null; series: number; notas: string | null }>(
        `SELECT id, ejercicio_id, orden, es_superserie, grupo_superserie, series, notas FROM public.ejercicios_en_rutina WHERE dia_id = $1 ORDER BY orden`,
        [id],
      )
    ).rows;

  beforeAll(async () => {
    db = await crearDbMigrada();
    CAT = (await db.query<{ id: string }>("SELECT id FROM public.ejercicios WHERE creado_por IS NULL ORDER BY nombre LIMIT 5")).rows.map((r) => r.id);
    expect(CAT).toHaveLength(5);

    // Día de la rutina del alumno:
    //   1 CAT0 (superserie 1) · 2 EN_RUTINAS (superserie 1) · 3 CAT1 · 4 CAT2 (superserie 2) · 5 CAT3 (superserie 2) · 6 CON_SERIES
    // Al sacar EN_RUTINAS, la superserie 1 queda con un solo ejercicio y el orden tiene un hueco.
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'coach1522@test.local'), ('${ALUMNO}', 'alumno1522@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
        ('${COACH}', 'coach1522@test.local', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
        ('${ALUMNO}', 'alumno1522@test.local', 'Alumno', 'ALUMNO', '${COACH}', 'ACTIVA')
      ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES
        ('${SIN_USO}', 'Ejercicio raro GOZS-1522', '${COACH}'),
        ('${EN_RUTINAS}', 'Pull apart GOZS-1522', '${COACH}'),
        ('${CON_SERIES}', 'Remo raro GOZS-1522', '${COACH}');
      INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo, updated_at) VALUES
        ('${PLAN}', '${COACH}', '${ALUMNO}', 'Fuerza 1522', 'ACTIVO', 'DE_ALUMNO', '2026-01-01T00:00:00Z'),
        ('${PLANTILLA}', '${COACH}', NULL, 'Plantilla 1522', 'BORRADOR', 'PLANTILLA', '2026-01-01T00:00:00Z');
      INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
        ('${DIA}', '${PLAN}', 'Día 1', 1), ('${DIA_PLANTILLA}', '${PLANTILLA}', 'Día A', 1);
      INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos, notas, es_superserie, grupo_superserie) VALUES
        ('${eer(1)}', '${DIA}', '${CAT[0]}', 1, 4, '8', 90, 'Bajar lento', true, 1),
        ('${eer(2)}', '${DIA}', '${EN_RUTINAS}', 2, 3, '12', 60, NULL, true, 1),
        ('${eer(3)}', '${DIA}', '${CAT[1]}', 3, 5, '5', 120, NULL, false, NULL),
        ('${eer(4)}', '${DIA}', '${CAT[2]}', 4, 3, '10', 60, NULL, true, 2),
        ('${eer(5)}', '${DIA}', '${CAT[3]}', 5, 3, '10', 60, NULL, true, 2),
        ('${eer(6)}', '${DIA}', '${CON_SERIES}', 6, 3, '10', 60, NULL, false, NULL),
        ('${eer(7)}', '${DIA_PLANTILLA}', '${EN_RUTINAS}', 1, 3, '15', 45, NULL, false, NULL),
        ('${eer(8)}', '${DIA_PLANTILLA}', '${CAT[4]}', 2, 3, '10', 60, NULL, false, NULL);
      INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha) VALUES ('${SESION}', '${ALUMNO}', '${DIA}', '2026-12-01T10:00:00Z');
      INSERT INTO public.registro_series (id, sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
        ('15220000-0000-4000-8000-000000000201', '${SESION}', '${CON_SERIES}', 1, 40, 10, true);
      UPDATE public.planes_entrenamiento SET updated_at = '2026-01-01T00:00:00Z' WHERE id IN ('${PLAN}', '${PLANTILLA}');
      UPDATE public.dias_rutina SET updated_at = '2026-01-01T00:00:00Z' WHERE id IN ('${DIA}', '${DIA_PLANTILLA}');
    `);
  }, 120_000);

  it("--reemplazos solo se acepta vacío (ya no hay reemplazos)", () => {
    expect(() => validarReemplazos("")).not.toThrow();
    expect(() => validarReemplazos("  ")).not.toThrow();
    expect(() => validarReemplazos(`${SIN_USO}=${CAT[0]}`)).toThrow(/ya no se usa/);
  });

  it("dry-run: la base queda igual y el reporte lista cada propio con las rutinas de las que sale", async () => {
    const antes = await huella();
    const r = await correr(db, false);
    expect(await huella()).toBe(antes);

    expect(r.find((x) => x.seccion === "Resumen")?.detalle).toBe(
      "3 ejercicios propios: 2 a borrar, 1 a conservar por historial · 2 filas de rutina quitadas en 2 rutinas",
    );
    expect(linea(r, SIN_USO)).toMatchObject({ seccion: "BORRAR" });
    expect(linea(r, SIN_USO)?.detalle).toContain("co***@test.local · sale de 0 rutinas · id");
    expect(linea(r, EN_RUTINAS)).toMatchObject({ seccion: "BORRAR" });
    expect(linea(r, EN_RUTINAS)?.detalle).toContain(
      "sale de 2 rutinas: Fuerza 1522 (alumno al***@test.local); Plantilla 1522 (plantilla)",
    );
    expect(linea(r, CON_SERIES)).toMatchObject({ seccion: "CONSERVAR" });
    expect(linea(r, CON_SERIES)?.detalle).toContain("tiene historial: public.registro_series.ejercicio_id 1");
    // Emails enmascarados (los logs de Actions son públicos).
    expect(r.some((x) => /coach1522@|alumno1522@/.test(x.detalle))).toBe(false);
  });

  it("COMMIT: borra los propios sin historial, cierra el orden, no deja superseries rotas y no toca el historial", async () => {
    const r = await correr(db, true);
    expect(r.find((x) => x.seccion === "Después")?.detalle).toBe("1 ejercicios propios quedan");
    const propios = (await db.query<{ id: string }>("SELECT id FROM public.ejercicios WHERE creado_por IS NOT NULL")).rows;
    expect(propios.map((p) => p.id)).toEqual([CON_SERIES]);

    // La superserie 1 quedó con un solo ejercicio: pasa a normal; la 2 sigue entera; orden 1..5.
    expect(await dia(DIA)).toEqual([
      { id: eer(1), ejercicio_id: CAT[0], orden: 1, es_superserie: false, grupo_superserie: null, series: 4, notas: "Bajar lento" },
      { id: eer(3), ejercicio_id: CAT[1], orden: 2, es_superserie: false, grupo_superserie: null, series: 5, notas: null },
      { id: eer(4), ejercicio_id: CAT[2], orden: 3, es_superserie: true, grupo_superserie: 2, series: 3, notas: null },
      { id: eer(5), ejercicio_id: CAT[3], orden: 4, es_superserie: true, grupo_superserie: 2, series: 3, notas: null },
      { id: eer(6), ejercicio_id: CON_SERIES, orden: 5, es_superserie: false, grupo_superserie: null, series: 3, notas: null },
    ]);
    expect((await dia(DIA_PLANTILLA)).map((e) => [e.ejercicio_id, e.orden])).toEqual([[CAT[4], 1]]);

    // Las rutinas tocadas avisan el cambio a los clientes (sync por updated_at).
    const planes = (
      await db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM public.planes_entrenamiento WHERE id IN ('${PLAN}', '${PLANTILLA}') AND updated_at > '2026-06-01'`,
      )
    ).rows[0]?.n;
    expect(planes).toBe(2);

    // El historial sigue entero.
    const serie = (await db.query("SELECT ejercicio_id, peso_kg, reps_hechas FROM public.registro_series WHERE sesion_id = $1", [SESION])).rows;
    expect(serie).toEqual([{ ejercicio_id: CON_SERIES, peso_kg: "40.00", reps_hechas: 10 }]);
  });

  it("segunda corrida: no hace nada (idempotente)", async () => {
    const antes = await huella();
    const r = await correr(db, true);
    expect(await huella()).toBe(antes);
    expect(r.find((x) => x.seccion === "Resumen")?.detalle).toBe(
      "1 ejercicios propios: 0 a borrar, 1 a conservar por historial · 0 filas de rutina quitadas en 0 rutinas",
    );
  });
});
