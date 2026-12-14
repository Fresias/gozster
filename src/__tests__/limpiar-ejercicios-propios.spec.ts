import * as fs from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { RUTA_SQL_LIMPIAR, armarCorrida, parsearReemplazos } from "../../scripts/limpiar-ejercicios-propios.mjs";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1522: borrar los ejercicios creados por usuarios sin uso y reemplazar por el del catálogo
// los que tienen uso, sin perder rutinas ni historial.

const COACH = "15220000-0000-4000-8000-0000000000a1";
const ALUMNO = "15220000-0000-4000-8000-0000000000a2";
const PLAN = "15220000-0000-4000-8000-0000000000b1";
const DIA = "15220000-0000-4000-8000-0000000000c1";
const SESION = "15220000-0000-4000-8000-0000000000d1";
const SESION_2 = "15220000-0000-4000-8000-0000000000d2";

const SIN_USO = "15220000-0000-4000-8000-0000000000e1"; // borrar
const USADO = "15220000-0000-4000-8000-0000000000e2"; // reemplazar por nombre (trampa: rutina + series)
const HUERFANO = "15220000-0000-4000-8000-0000000000e3"; // conservar: sin equivalente
const CHOQUE = "15220000-0000-4000-8000-0000000000e4"; // conservar: choca con el catálogo en la sesión
const INDICADO = "15220000-0000-4000-8000-0000000000e5"; // reemplazar por el indicado a mano

let CAT_1 = { id: "", nombre: "" };
let CAT_2 = { id: "", nombre: "" };
let CAT_3 = { id: "", nombre: "" };

type Reporte = { seccion: string; detalle: string }[];

async function correr(db: PGlite, aplicar: boolean, reemplazos = `${INDICADO}=${CAT_3.id}`): Promise<Reporte> {
  const corrida = armarCorrida(parsearReemplazos(reemplazos), fs.readFileSync(RUTA_SQL_LIMPIAR, "utf8"), aplicar);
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
      (await db.query("SELECT id, ejercicio_id, series, repeticiones, notas, updated_at FROM public.ejercicios_en_rutina ORDER BY id")).rows,
      (await db.query("SELECT id, sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, updated_at FROM public.registro_series ORDER BY id")).rows,
    ]);

  const propios = async () =>
    (await db.query<{ id: string }>("SELECT id FROM public.ejercicios WHERE creado_por IS NOT NULL ORDER BY id")).rows.map((r) => r.id);

  beforeAll(async () => {
    db = await crearDbMigrada();
    const cat = (
      await db.query<{ id: string; nombre: string }>(
        "SELECT id, nombre FROM public.ejercicios WHERE creado_por IS NULL AND nombre ~ '^[A-Za-zÁÉÍÓÚáéíóúñ ]+$' ORDER BY nombre LIMIT 3",
      )
    ).rows;
    [CAT_1, CAT_2, CAT_3] = cat as [typeof CAT_1, typeof CAT_1, typeof CAT_1];
    expect(cat).toHaveLength(3);

    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'coach1522@test.local'), ('${ALUMNO}', 'alumno1522@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
        ('${COACH}', 'coach1522@test.local', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
        ('${ALUMNO}', 'alumno1522@test.local', 'Alumno', 'ALUMNO', '${COACH}', 'ACTIVA')
      ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES
        ('${SIN_USO}', 'Ejercicio raro GOZS-1522', '${COACH}'),
        ('${USADO}', '${upper(CAT_1.nombre)}  (Propio)', '${COACH}'),
        ('${HUERFANO}', 'Zumba invertida GOZS-1522', '${COACH}'),
        ('${CHOQUE}', '${CAT_2.nombre}.', '${COACH}'),
        ('${INDICADO}', 'Variante rara GOZS-1522', '${COACH}');
      INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
        ('${PLAN}', '${COACH}', '${ALUMNO}', 'Fuerza 1522', 'ACTIVO', 'DE_ALUMNO');
      INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA}', '${PLAN}', 'Día 1', 1);
      INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos, notas) VALUES
        ('15220000-0000-4000-8000-0000000000f1', '${DIA}', '${USADO}', 1, 4, '8-10', 90, 'Bajar lento'),
        ('15220000-0000-4000-8000-0000000000f2', '${DIA}', '${HUERFANO}', 2, 3, '12', 60, NULL),
        ('15220000-0000-4000-8000-0000000000f3', '${DIA}', '${CHOQUE}', 3, 3, '10', 60, NULL),
        ('15220000-0000-4000-8000-0000000000f4', '${DIA}', '${INDICADO}', 4, 3, '10', 60, NULL);
      INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, fecha) VALUES
        ('${SESION}', '${ALUMNO}', '${DIA}', '2026-12-01T10:00:00Z'),
        ('${SESION_2}', '${ALUMNO}', '${DIA}', '2026-12-03T10:00:00Z');
      INSERT INTO public.registro_series (id, sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
        ('15220000-0000-4000-8000-000000000101', '${SESION}', '${USADO}', 1, 60, 10, true),
        ('15220000-0000-4000-8000-000000000102', '${SESION}', '${USADO}', 2, 62.5, 8, true),
        ('15220000-0000-4000-8000-000000000103', '${SESION_2}', '${USADO}', 1, 65, 8, true),
        ('15220000-0000-4000-8000-000000000104', '${SESION}', '${CHOQUE}', 1, 20, 12, true),
        ('15220000-0000-4000-8000-000000000105', '${SESION}', '${CAT_2.id}', 1, 22, 12, true);
    `);
  }, 120_000);

  it("valida los reemplazos indicados (solo UUID propio=catálogo)", () => {
    expect(parsearReemplazos("")).toEqual([]);
    expect(parsearReemplazos(` ${SIN_USO.toUpperCase()} = ${USADO} ,`)).toEqual([{ propio: SIN_USO, catalogo: USADO }]);
    expect(() => parsearReemplazos(`${SIN_USO}=x'; DROP TABLE x;--`)).toThrow(/Reemplazo inválido/);
    expect(() => parsearReemplazos(SIN_USO)).toThrow(/Reemplazo inválido/);
  });

  it("dry-run: la base queda igual y el reporte lista cada ejercicio propio con su uso y su propuesta", async () => {
    const antes = await huella();
    const r = await correr(db, false);
    expect(await huella()).toBe(antes);

    expect(r.find((x) => x.seccion === "Resumen")?.detalle).toBe(
      "5 ejercicios propios: 1 a borrar, 2 a reemplazar por el catálogo, 2 a conservar",
    );
    expect(linea(r, SIN_USO)).toMatchObject({ seccion: "BORRAR" });
    expect(linea(r, SIN_USO)?.detalle).toContain("rutinas 0 · series 0 · otras refs 0");
    expect(linea(r, USADO)).toMatchObject({ seccion: "REEMPLAZAR" });
    expect(linea(r, USADO)?.detalle).toContain(`co***@test.local · rutinas 1 · series 3 · otras refs 0 · catálogo: ${CAT_1.nombre} · equivalente por nombre`);
    expect(linea(r, HUERFANO)).toMatchObject({ seccion: "CONSERVAR" });
    expect(linea(r, HUERFANO)?.detalle).toContain("sin equivalente en el catálogo");
    expect(linea(r, CHOQUE)).toMatchObject({ seccion: "CONSERVAR" });
    expect(linea(r, CHOQUE)?.detalle).toContain("choca con series del catálogo en la misma sesión");
    expect(linea(r, INDICADO)?.detalle).toContain(`catálogo: ${CAT_3.nombre} · equivalente por indicado`);
    // El email del creador no sale entero (logs públicos).
    expect(r.some((x) => x.detalle.includes("coach1522@"))).toBe(false);
  });

  it("ignora y reporta un reemplazo indicado hacia un ejercicio que no es del catálogo", async () => {
    const r = await correr(db, false, `${HUERFANO}=${INDICADO}`);
    expect(r.find((x) => x.seccion === "Reemplazo indicado ignorado")?.detalle).toContain("el segundo no es del catálogo");
    expect(linea(r, HUERFANO)).toMatchObject({ seccion: "CONSERVAR" });
  });

  it("COMMIT: 0 propios sin uso, los reemplazados apuntan al catálogo y el historial queda entero (trampa)", async () => {
    const seriesAntes = (
      await db.query<{ id: string; sesion_id: string; numero_serie: number; peso_kg: string; reps_hechas: number; fecha: string }>(
        `SELECT s.id, s.sesion_id, s.numero_serie, s.peso_kg, s.reps_hechas, ses.fecha FROM public.registro_series s
         JOIN public.registro_sesiones ses ON ses.id = s.sesion_id WHERE s.ejercicio_id = '${USADO}' ORDER BY s.id`,
      )
    ).rows;
    expect(seriesAntes).toHaveLength(3);

    const r = await correr(db, true);
    expect(r.find((x) => x.seccion === "Después")?.detalle).toBe("2 ejercicios propios quedan (0 sin uso)");
    expect(await propios()).toEqual([HUERFANO, CHOQUE]);

    // La rutina sigue con sus 4 ejercicios y la configuración intacta, ahora con el del catálogo.
    const rutina = (
      await db.query<{ ejercicio_id: string; series: number; repeticiones: string; notas: string | null }>(
        `SELECT ejercicio_id, series, repeticiones, notas FROM public.ejercicios_en_rutina WHERE dia_id = '${DIA}' ORDER BY orden`,
      )
    ).rows;
    expect(rutina).toEqual([
      { ejercicio_id: CAT_1.id, series: 4, repeticiones: "8-10", notas: "Bajar lento" },
      { ejercicio_id: HUERFANO, series: 3, repeticiones: "12", notas: null },
      { ejercicio_id: CHOQUE, series: 3, repeticiones: "10", notas: null },
      { ejercicio_id: CAT_3.id, series: 3, repeticiones: "10", notas: null },
    ]);

    // Las mismas series (kilos, reps, fechas) bajo el ejercicio del catálogo.
    const seriesDespues = (
      await db.query(
        `SELECT s.id, s.sesion_id, s.numero_serie, s.peso_kg, s.reps_hechas, ses.fecha FROM public.registro_series s
         JOIN public.registro_sesiones ses ON ses.id = s.sesion_id
         WHERE s.id = ANY($1::uuid[]) AND s.ejercicio_id = $2 ORDER BY s.id`,
        [seriesAntes.map((s) => s.id), CAT_1.id],
      )
    ).rows;
    expect(seriesDespues).toEqual(seriesAntes);
    expect(r.find((x) => x.seccion === "Filas reapuntadas" && x.detalle.startsWith("public.registro_series.ejercicio_id"))?.detalle).toBe(
      "public.registro_series.ejercicio_id: 3",
    );

    // Ninguna fila apunta a un ejercicio inexistente.
    const colgados = await db.query<{ n: number }>(
      `SELECT (SELECT count(*) FROM public.ejercicios_en_rutina er WHERE NOT EXISTS (SELECT 1 FROM public.ejercicios e WHERE e.id = er.ejercicio_id))
            + (SELECT count(*) FROM public.registro_series s WHERE NOT EXISTS (SELECT 1 FROM public.ejercicios e WHERE e.id = s.ejercicio_id)) AS n`,
    );
    expect(Number(colgados.rows[0]?.n)).toBe(0);
  });

  it("segunda corrida: no hace nada (idempotente)", async () => {
    const antes = await huella();
    const r = await correr(db, true);
    expect(await huella()).toBe(antes);
    expect(r.find((x) => x.seccion === "Resumen")?.detalle).toBe(
      "2 ejercicios propios: 0 a borrar, 0 a reemplazar por el catálogo, 2 a conservar",
    );
    expect(r.some((x) => x.seccion === "Filas reapuntadas")).toBe(false);
  });
});

function upper(s: string): string {
  return s.toUpperCase();
}
