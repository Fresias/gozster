import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1710: el CHECK de registro_sesiones.motivo_cambio_dia acepta ORDEN_ENTRENADOR.
// Escenario trampa: con el CHECK anterior (migración 20261023150000) la sesión rebota con 23514;
// con la migración nueva entra, también por registrar_entrenamiento_lote (camino de la cola offline).

const MIGRACION_VIEJA = "20261023150000_motivo_cambio_dia_registro_sesiones.sql";
const MIGRACION_NUEVA = "20261231220000_motivo_orden_entrenador.sql";
const leer = (f: string) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf-8");

const id = (n: number) => `00000000-0000-4000-8000-${(0x1710000 + n).toString(16).padStart(12, "0")}`;
const COACH = id(0xc1);
const A = id(0xa1);
const PLAN = id(0x01);
const DIA_1 = id(0x10);
const DIA_2 = id(0x11);
const EJ_1 = id(0xe1);

let db: PGlite;
let n = 0x30;
const nuevaSesion = () => id(n++);

function comoAlumno<T>(sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: A, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function codigo(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    return (e as { code?: string }).code;
  }
}

const insertar = (sid: string, motivo: string) =>
  comoAlumno(
    `INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, dia_sugerido_id, motivo_cambio_dia)
     VALUES ($1, $2, $3, $4, $5)`,
    [sid, A, DIA_2, DIA_1, motivo],
  );

const motivoDe = async (sid: string) =>
  (
    await db.query<{ motivo_cambio_dia: string | null }>(
      `SELECT motivo_cambio_dia FROM public.registro_sesiones WHERE id = $1`,
      [sid],
    )
  ).rows[0]?.motivo_cambio_dia;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    SET session_replication_role = replica;
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c@t1710'), ('${A}', 'a@t1710');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta)
    VALUES
      ('${COACH}', 'c@t1710', 'Coach 1710', 'ENTRENADOR', NULL, 'ACTIVA', 'ACTIVO'),
      ('${A}', 'a@t1710', 'Alumna 1710', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO')
    ON CONFLICT (id) DO NOTHING;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_1}', 'Sentadilla 1710');
    INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
    VALUES ('${PLAN}', '${COACH}', '${A}', 'Plan 1710', 'ACTIVO', 'DE_ALUMNO');
    INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
      ('${DIA_1}', '${PLAN}', 'Día 1', 1), ('${DIA_2}', '${PLAN}', 'Día 2', 2);
    INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones) VALUES
      ('${id(0x20)}', '${DIA_2}', '${EJ_1}', 1, 3, '10');
    SET session_replication_role = origin;
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("GOZS-1710 · motivo ORDEN_ENTRENADOR en registro_sesiones", () => {
  it("trampa: con el CHECK anterior ORDEN_ENTRENADOR rebota con 23514; con la migración nueva entra", async () => {
    // Estado previo a esta issue: CHECK con los 4 motivos originales.
    await db.exec(
      `ALTER TABLE public.registro_sesiones DROP CONSTRAINT IF EXISTS registro_sesiones_motivo_cambio_dia_check;`,
    );
    await aplicarMigracion(db, leer(MIGRACION_VIEJA));
    const antes = nuevaSesion();
    expect(await codigo(insertar(antes, "ORDEN_ENTRENADOR"))).toBe("23514");
    expect(await motivoDe(antes)).toBeUndefined();

    await aplicarMigracion(db, leer(MIGRACION_NUEVA));
    const despues = nuevaSesion();
    expect(await codigo(insertar(despues, "ORDEN_ENTRENADOR"))).toBeUndefined();
    expect(await motivoDe(despues)).toBe("ORDEN_ENTRENADOR");
  });

  it("la migración es idempotente y conserva los 4 motivos previos y el rechazo de valores inválidos", async () => {
    await aplicarMigracion(db, leer(MIGRACION_NUEVA));
    for (const m of ["CANSANCIO_DEPORTE", "MOLESTIA", "POCO_TIEMPO", "EQUIPO_OCUPADO", "ORDEN_ENTRENADOR"]) {
      const sid = nuevaSesion();
      expect(await codigo(insertar(sid, m))).toBeUndefined();
      expect(await motivoDe(sid)).toBe(m);
    }
    expect(await codigo(insertar(nuevaSesion(), "PEREZA"))).toBe("23514");
    expect(await codigo(insertar(nuevaSesion(), "orden_entrenador"))).toBe("23514");
  });

  it("GIVEN una sesión de la cola offline con ORDEN_ENTRENADOR WHEN se sincroniza por registrar_entrenamiento_lote THEN queda guardada con ese motivo", async () => {
    const sid = nuevaSesion();
    const lote = {
      sesion: {
        id: sid,
        alumno_id: A,
        dia_id: DIA_2,
        dia_sugerido_id: DIA_1,
        motivo_cambio_dia: "ORDEN_ENTRENADOR",
        estado: "COMPLETADA",
        duracion_minutos: 40,
      },
      series: [
        {
          ejercicio_id: EJ_1,
          numero_serie: 1,
          peso_kg: 60,
          reps_hechas: 10,
          rpe_real: 8,
          set_type: "NORMAL",
          pain_reported: false,
          pain_notes: null,
          video_url: null,
        },
      ],
    };
    await comoAlumno(`SELECT public.registrar_entrenamiento_lote($1::jsonb) AS r`, [JSON.stringify(lote)]);
    const r = await db.query<{ motivo_cambio_dia: string; dia_sugerido_id: string; dia_id: string; estado: string }>(
      `SELECT motivo_cambio_dia, dia_sugerido_id, dia_id, estado FROM public.registro_sesiones WHERE id = $1`,
      [sid],
    );
    expect(r.rows[0]).toEqual({
      motivo_cambio_dia: "ORDEN_ENTRENADOR",
      dia_sugerido_id: DIA_1,
      dia_id: DIA_2,
      estado: "COMPLETADA",
    });
  });
});
