import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { aplicarMigracion, listarMigraciones, MIGRATIONS_DIR, STUBS } from "./helpers/pglite-migrada";
import { BLOQUES_CATALOGO_V12 } from "@/lib/catalogo-ejercicios-v12";
import { AVISOS_POR_BLOQUE_V12, SUSTITUTOS_MOLESTIA_V12 } from "@/lib/sustitutos-molestia-v12";

// GOZS-1520: el catálogo global pasa de 11 a 9 bloques. La migración solo cambia
// bloque_num / bloque / patron_movimiento: ni id ni rutinas, y nunca ejercicios propios.

const MIGRACION = "20261226120000_recategorizar_bloques_gozs_1520.sql";
const SQL_1520 = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");

const NUEVE = [
  "Bisagra de cadera",
  "Dominante rodilla",
  "Empuje",
  "Tracción",
  "Core / Zona media",
  "Accesorios tren inferior",
  "Potencia (balísticos y plio)",
  "Movilidad-flexi-prehab",
  "Acondicionamiento-cardio",
];

const COACH_ID = "00000000-0000-4000-8000-0000001520c1";
const ALUMNO_ID = "00000000-0000-4000-8000-0000001520a1";
const PLAN_ID = "15200000-0000-4000-8000-000000000001";
const DIA_ID = "15200000-0000-4000-8000-000000000002";
const EJ_PROPIO_ID = "15200000-0000-4000-8000-000000000099";

async function crearDbPre1520(): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(STUBS);
  for (const archivo of listarMigraciones().filter((m) => m < MIGRACION)) {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
  }
  return db;
}

type Fila = { id: string; codigo: string | null; nombre: string; bloque_num: number; bloque: string; patron_movimiento: string };

async function porCodigo(db: PGlite, codigo: string): Promise<Fila> {
  const r = await db.query<Fila>(
    `SELECT id, codigo, nombre, bloque_num, bloque, patron_movimiento FROM public.ejercicios WHERE codigo = $1`,
    [codigo],
  );
  expect(r.rows, codigo).toHaveLength(1);
  return r.rows[0]!;
}

describe("GOZS-1520 · Recategorización del catálogo a 9 bloques (PGlite)", () => {
  it(
    "reasigna los 9 bloques, respeta rutinas y ejercicios propios, rehace sustitutos/avisos y es idempotente",
    async () => {
      const db = await crearDbPre1520();

      // Estado previo: 11 bloques en el catálogo v1.2.
      const previos = await db.query<{ n: number }>(
        `SELECT count(DISTINCT bloque)::int AS n FROM public.ejercicios WHERE creado_por IS NULL AND bloque IS NOT NULL`,
      );
      expect(previos.rows[0]!.n).toBe(11);

      const triceps = await porCodigo(db, "TR02"); // Extensión de tríceps en polea alta con cuerda
      const granjero = await porCodigo(db, "AC01"); // Paseo del granjero con mancuernas
      const swing = await porCodigo(db, "PO03"); // Swing con kettlebell a una mano
      expect(triceps.bloque).toBe("Bíceps, tríceps y hombros");
      expect(granjero.bloque).toBe("Acarreos y locomoción");

      // Trampa 1: rutina de alumno que usa ejercicios recategorizados.
      // Trampa 2: ejercicio propio (codigo NULL) con bloque y patrón que el mapeo de respaldo
      // reescribiría si la migración no filtrara por creado_por IS NULL.
      await db.exec(`
        INSERT INTO auth.users (id, email) VALUES
          ('${COACH_ID}', 'coach1520@gozs.test'),
          ('${ALUMNO_ID}', 'alumno1520@gozs.test');
        INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
          ('${COACH_ID}', 'coach1520@gozs.test', 'Coach 1520', 'ENTRENADOR', 'ACTIVA', NULL),
          ('${ALUMNO_ID}', 'alumno1520@gozs.test', 'Alumno 1520', 'ALUMNO', 'ACTIVA', '${COACH_ID}')
        ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
        INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
        VALUES ('${PLAN_ID}', '${COACH_ID}', '${ALUMNO_ID}', 'Plan 1520', 'ACTIVO', 'DE_ALUMNO');
        INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA_ID}', '${PLAN_ID}', 'Día 1', 1);
        INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos)
        VALUES ('${DIA_ID}', '${triceps.id}', 1, 3, '12', 60),
               ('${DIA_ID}', '${granjero.id}', 2, 3, '30', 90);
        INSERT INTO public.ejercicios (id, nombre, comentario, musculos_principales, creado_por, bloque_num, bloque, patron_movimiento)
        VALUES ('${EJ_PROPIO_ID}', 'Sentadilla casera del coach', 'Nota', ARRAY['Cuádriceps'], '${COACH_ID}', 2, 'Rodilla dominante', 'Rodilla dominante');
      `);
      const rutinaAntes = await db.query(
        `SELECT id, dia_id, ejercicio_id, orden, series, repeticiones FROM public.ejercicios_en_rutina WHERE dia_id = $1 ORDER BY orden`,
        [DIA_ID],
      );
      const propioAntes = await db.query(`SELECT * FROM public.ejercicios WHERE id = $1`, [EJ_PROPIO_ID]);
      const totalAntes = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.ejercicios`);

      await aplicarMigracion(db, SQL_1520);

      // GIVEN la migración aplicada WHEN cuento bloques distintos THEN son exactamente los 9.
      const bloques = await db.query<{ bloque_num: number; bloque: string }>(
        `SELECT DISTINCT bloque_num, bloque FROM public.ejercicios
         WHERE creado_por IS NULL AND bloque IS NOT NULL ORDER BY bloque_num`,
      );
      expect(bloques.rows.map((r) => r.bloque)).toEqual(NUEVE);
      expect(bloques.rows.map((r) => r.bloque_num)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      // La UI lista los mismos 9 (num + nombre) que la base.
      expect(BLOQUES_CATALOGO_V12.map((b) => [b.num, b.nombre])).toEqual(
        bloques.rows.map((r) => [r.bloque_num, r.bloque]),
      );

      // Casos del Gherkin (mismo id: solo cambia la categoría).
      const tricepsDespues = await porCodigo(db, "TR02");
      expect(tricepsDespues).toMatchObject({ id: triceps.id, nombre: triceps.nombre, bloque: "Empuje", bloque_num: 3 });
      for (const c of ["TR01", "TR03", "TR04", "TR06"]) expect((await porCodigo(db, c)).bloque, c).toBe("Empuje");
      expect(await porCodigo(db, "AC01")).toMatchObject({ id: granjero.id, bloque: "Core / Zona media", bloque_num: 5 });
      expect(await porCodigo(db, "PO03")).toMatchObject({ id: swing.id, bloque: "Potencia (balísticos y plio)", bloque_num: 7 });
      for (const c of ["PO02", "PO04", "PO05"]) expect((await porCodigo(db, c)).bloque, c).toBe("Potencia (balísticos y plio)");

      // Fronteras del adjunto.
      expect((await porCodigo(db, "BI14")).bloque).toBe("Tracción"); // bíceps
      expect((await porCodigo(db, "HO25")).bloque).toBe("Movilidad-flexi-prehab"); // manguito rotador
      expect((await porCodigo(db, "HO25")).patron_movimiento).toBe("Hombro, escápula y muñeca");
      expect((await porCodigo(db, "AC35")).bloque).toBe("Acondicionamiento-cardio"); // empuje de trineo
      expect((await porCodigo(db, "AC46")).bloque).toBe("Core / Zona media"); // bear crawl
      expect((await porCodigo(db, "CA54")).bloque).toBe("Acondicionamiento-cardio"); // burpee
      expect((await porCodigo(db, "CA48")).bloque).toBe("Acondicionamiento-cardio"); // wall balls
      expect((await porCodigo(db, "RD123")).bloque).toBe("Potencia (balísticos y plio)"); // salto al cajón
      expect((await porCodigo(db, "AI10")).bloque).toBe("Accesorios tren inferior"); // gemelos
      expect((await porCodigo(db, "AI24")).bloque).toBe("Movilidad-flexi-prehab"); // pie intrínseco
      expect((await porCodigo(db, "RD20")).patron_movimiento).toBe("Dominante rodilla");

      // Escenario trampa: rutina intacta (mismo id, ejercicio_id y prescripción) y ningún ejercicio borrado.
      const rutinaDespues = await db.query(
        `SELECT id, dia_id, ejercicio_id, orden, series, repeticiones FROM public.ejercicios_en_rutina WHERE dia_id = $1 ORDER BY orden`,
        [DIA_ID],
      );
      expect(rutinaDespues.rows).toEqual(rutinaAntes.rows);
      expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.ejercicios`)).rows[0]!.n).toBe(
        totalAntes.rows[0]!.n,
      );

      // Escenario trampa: el ejercicio propio del entrenador no se toca.
      const propioDespues = await db.query(`SELECT * FROM public.ejercicios WHERE id = $1`, [EJ_PROPIO_ID]);
      expect(propioDespues.rows).toEqual(propioAntes.rows);

      // Sustitutos y avisos: iguales al fallback estático y cada opción en el bloque de su regla.
      const reglas = await db.query<{ bloque_num: number; bloque: string; zona_molestia: string; opciones_codigos: string[] }>(
        `SELECT bloque_num, bloque, zona_molestia, opciones_codigos FROM public.ejercicios_sustitutos_molestia`,
      );
      const clave = (r: { bloque_num: number; zona_molestia: string }) => `${r.bloque_num}|${r.zona_molestia}`;
      expect(reglas.rows.map((r) => ({ ...r })).sort((a, b) => clave(a).localeCompare(clave(b)))).toEqual(
        SUSTITUTOS_MOLESTIA_V12.map((r) => ({ ...r, opciones_codigos: [...r.opciones_codigos] })).sort((a, b) =>
          clave(a).localeCompare(clave(b)),
        ),
      );
      const fueraDeBloque = await db.query(
        `SELECT s.bloque_num, s.zona_molestia, c AS codigo
         FROM public.ejercicios_sustitutos_molestia s, unnest(s.opciones_codigos) c
         JOIN public.ejercicios e ON e.codigo = c
         WHERE e.bloque_num <> s.bloque_num`,
      );
      expect(fueraDeBloque.rows).toEqual([]);
      const avisos = await db.query<{ bloque_num: number; bloque: string }>(
        `SELECT bloque_num, bloque FROM public.ejercicios_avisos_bloque ORDER BY bloque_num`,
      );
      expect(avisos.rows.map((a) => a.bloque)).toEqual(NUEVE);
      expect(AVISOS_POR_BLOQUE_V12.map((a) => a.bloque)).toEqual(NUEVE);
      const escaleras = await db.query<{ n: number; fuera: number }>(
        `SELECT count(*)::int AS n, count(*) FILTER (WHERE bloque <> ALL ($1::text[]))::int AS fuera
         FROM public.ejercicios_escaleras_progresion`,
        [NUEVE],
      );
      expect(escaleras.rows[0]).toEqual({ n: 119, fuera: 0 });

      // Idempotente: re-aplicarla no cambia nada.
      const foto = async () =>
        (
          await db.query(
            `SELECT id, bloque_num, bloque, patron_movimiento, updated_at FROM public.ejercicios ORDER BY id`,
          )
        ).rows;
      const antesDeRepetir = await foto();
      await aplicarMigracion(db, SQL_1520);
      expect(await foto()).toEqual(antesDeRepetir);
    },
    240_000,
  );
});
