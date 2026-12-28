import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import {
  aplicarMigracion,
  crearDbMigrada,
  listarMigraciones,
  MIGRATIONS_DIR,
  STUBS,
} from "./helpers/pglite-migrada";

const MIGRACION_CUPO = "20261223120000_cupo_mensual_sin_dias_fijos.sql";

/**
 * GOZS-1494: Funcional/Boxeo sin días fijos → cupo mensual (2x = 8, 4x = 16) por ciclo de cobro,
 * descontado por asistencia (`cupo_clases_alumno`). Pase libre: sin cupo, solo asistencias.
 * Rutinas online: sin cantidad de días. Trampas: las clases no usadas no se acumulan al empezar
 * el ciclo nuevo y una asistencia anulada devuelve la clase.
 */

const COACH = "00000000-0000-0000-0000-00000000c494";
const OTRO_COACH = "00000000-0000-0000-0000-00000000c495";
const ALUMNO = "00000000-0000-0000-0000-00000000a494";
const LIBRE = "00000000-0000-0000-0000-00000000b494";
const OTRO_ALUMNO = "00000000-0000-0000-0000-00000000d494";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}', 'c1494@t'), ('${OTRO_COACH}', 'c1495@t'),
    ('${ALUMNO}', 'a1494@t'), ('${LIBRE}', 'b1494@t'), ('${OTRO_ALUMNO}', 'd1494@t');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, acceso_financiero) VALUES
    -- GOZS-1768: asignar suscripción y registrar pagos es del head coach (rol espejo ADMIN).
    ('${COACH}', 'c1494@t', 'Coach 1494', 'ADMIN', NULL, 'ACTIVA', false),
    ('${OTRO_COACH}', 'c1495@t', 'Otro coach', 'ENTRENADOR', NULL, 'ACTIVA', true),
    ('${ALUMNO}', 'a1494@t', 'Funcional 2x', 'ALUMNO', '${COACH}', 'ACTIVA', false),
    ('${LIBRE}', 'b1494@t', 'Pase libre', 'ALUMNO', '${COACH}', 'ACTIVA', false),
    ('${OTRO_ALUMNO}', 'd1494@t', 'Otro alumno', 'ALUMNO', '${COACH}', 'ACTIVA', false)
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia, acceso_financiero = EXCLUDED.acceso_financiero;
  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre, sin_dias_fijos) VALUES
    ('${ALUMNO}', 'FUNCIONAL', 2, false, true),
    ('${LIBRE}', 'FUNCIONAL', NULL, true, false),
    ('${OTRO_ALUMNO}', 'BOXEO', 2, false, false);
`;

interface FilaCupo {
  actividad: string;
  pase_libre: boolean;
  cupo_mensual: number | null;
  clases_usadas: number;
  clases_restantes: number | null;
  ciclo_inicio: string;
  ciclo_fin: string;
}

let db: PGlite;
let contratacionId: string;

/**
 * GOZS-1662: reloj fijo. `now()` de PGlite lee `Date` de JS, así que el reloj falso de vitest
 * decide el "hoy" de la función. Sin esto el ciclo dependía del día en que corría el gate.
 * El 10-dic no hay recorte de fin de mes en `venceEnDias(10)` (vence el 20) ni al sumarle meses.
 */
const RELOJ_BASE = "2026-12-10T13:00:00Z";

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function cupo(alumno: string, quien = COACH): Promise<FilaCupo[]> {
  const r = await como<FilaCupo>(
    quien,
    `SELECT actividad, pase_libre, cupo_mensual, clases_usadas, clases_restantes,
            ciclo_inicio::text AS ciclo_inicio, ciclo_fin::text AS ciclo_fin
       FROM public.cupo_clases_alumno($1::uuid)`,
    [alumno],
  );
  return r.rows;
}

/** Asistencia = reserva ANOTADO en una clase PROGRAMADA ya iniciada, `dias` atrás. */
async function asistencia(alumno: string, dias: number, actividad = "FUNCIONAL"): Promise<string> {
  const clase = await db.query<{ id: string }>(
    `INSERT INTO public.clases (actividad, inicio, duracion_minutos)
     VALUES ($1, now() - make_interval(days => $2::int, hours => 1), 60) RETURNING id`,
    [actividad, dias],
  );
  const r = await db.query<{ id: string }>(
    `INSERT INTO public.reservas (clase_id, alumno_id, estado) VALUES ($1, $2, 'ANOTADO') RETURNING id`,
    [clase.rows[0]!.id, alumno],
  );
  return r.rows[0]!.id;
}

/** Fija la fecha que vence la cuota: el ciclo vigente es [vence - 1 mes, vence). */
async function venceEnDias(dias: number) {
  await db.query(
    `UPDATE public.contrataciones
        SET fecha_fin = ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + $2::int)
      WHERE id = $1`,
    [contratacionId, dias],
  );
}

describe("GOZS-1494: cupo mensual por asistencias (sin días fijos)", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(RELOJ_BASE));
    db = await crearDbMigrada();
    await db.exec(SEED);
    const alta = await como<{ contratacion_id: string }>(
      COACH,
      `SELECT * FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => '${ALUMNO}'::uuid, p_actividad => 'FUNCIONAL', p_monto => 40000,
        p_pagado => true, p_es_adicional => false, p_veces_por_semana => 2)`,
    );
    contratacionId = alta.rows[0]!.contratacion_id;
  }, 60_000);

  beforeEach(async () => {
    vi.setSystemTime(new Date(RELOJ_BASE));
    await db.exec(`DELETE FROM public.reservas; DELETE FROM public.clases;`);
    await venceEnDias(10);
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it("GIVEN funcional 2x sin días fijos WHEN registro 3 asistencias en el ciclo THEN le quedan 5", async () => {
    for (const d of [1, 2, 3]) await asistencia(ALUMNO, d);
    const [fila] = await cupo(ALUMNO);
    expect(fila).toMatchObject({ actividad: "FUNCIONAL", cupo_mensual: 8, clases_usadas: 3, clases_restantes: 5 });
  });

  it("GIVEN le quedan 0 WHEN registro otra asistencia THEN se registra (sin bloqueo) y el cupo queda agotado", async () => {
    for (let d = 1; d <= 8; d++) await asistencia(ALUMNO, d);
    expect((await cupo(ALUMNO))[0]!.clases_restantes).toBe(0);
    await asistencia(ALUMNO, 9);
    const [fila] = await cupo(ALUMNO);
    expect(fila!.clases_usadas).toBe(9);
    expect(fila!.clases_restantes).toBe(-1);
  });

  it("otra actividad, clases futuras y canceladas no descuentan del cupo", async () => {
    await asistencia(ALUMNO, 1, "BOXEO");
    const futura = await db.query<{ id: string }>(
      `INSERT INTO public.clases (actividad, inicio, duracion_minutos) VALUES ('FUNCIONAL', now() + interval '1 day', 60) RETURNING id`,
    );
    await db.query(`INSERT INTO public.reservas (clase_id, alumno_id) VALUES ($1, $2)`, [futura.rows[0]!.id, ALUMNO]);
    const cancelada = await asistencia(ALUMNO, 2);
    await db.query(
      `UPDATE public.clases SET estado = 'CANCELADA' WHERE id = (SELECT clase_id FROM public.reservas WHERE id = $1)`,
      [cancelada],
    );
    expect((await cupo(ALUMNO))[0]).toMatchObject({ clases_usadas: 0, clases_restantes: 8 });
  });

  it("TRAMPA: GIVEN 2x que usó 3 clases WHEN empieza el ciclo nuevo THEN tiene 8 (no 13 ni 5)", async () => {
    for (const d of [5, 6, 7]) await asistencia(ALUMNO, d);
    expect((await cupo(ALUMNO))[0]!.clases_restantes).toBe(5);

    // Pagó y empezó el ciclo nuevo ayer: la cuota vence dentro de un mes desde ayer.
    await db.query(
      `UPDATE public.contrataciones
          SET fecha_fin = ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date - 1 + INTERVAL '1 month')::date
        WHERE id = $1`,
      [contratacionId],
    );
    const [fila] = await cupo(ALUMNO);
    expect(fila).toMatchObject({ cupo_mensual: 8, clases_usadas: 0, clases_restantes: 8 });
  });

  // GOZS-1662: 03:10 UTC es 00:10 ART (la hora en que falló el gate) y 13:00 UTC es 10:00 ART.
  it.each(["2026-12-10T03:10:00Z", "2026-12-10T13:00:00Z"])(
    "el ciclo sigue siendo el que contiene hoy aunque la cuota se pague por adelantado (reloj %s)",
    async (instante) => {
      vi.setSystemTime(new Date(instante));
      await venceEnDias(10);
      await asistencia(ALUMNO, 1);
      const antes = (await cupo(ALUMNO))[0]!;
      expect(antes).toMatchObject({ ciclo_inicio: "2026-11-20", ciclo_fin: "2026-12-20" });
      await db.query(
        `UPDATE public.contrataciones SET fecha_fin = (fecha_fin + INTERVAL '2 month')::date WHERE id = $1`,
        [contratacionId],
      );
      const despues = (await cupo(ALUMNO))[0]!;
      expect(despues).toMatchObject({ ciclo_inicio: "2026-11-20", ciclo_fin: "2026-12-20", clases_restantes: 7 });
    },
  );

  // TRAMPA GOZS-1662: entre las 21:00 y las 24:00 ART la fecha UTC ya es la del día siguiente.
  // Con la cuota que vence el 10-dic, a las 23:00 ART del 9-dic el ciclo vigente todavía es el que
  // termina el 10; si "hoy" se tomara en UTC (10-dic) el ciclo saltaría al que termina el 10-ene.
  it.each([
    ["2026-12-10T02:00:00Z", "2026-11-10", "2026-12-10"],
    ["2026-12-10T03:10:00Z", "2026-12-10", "2027-01-10"],
    ["2026-12-10T13:00:00Z", "2026-12-10", "2027-01-10"],
  ])("el ciclo que contiene hoy es el de la fecha en Argentina (reloj %s)", async (instante, inicio, fin) => {
    vi.setSystemTime(new Date(instante));
    await db.query(`UPDATE public.contrataciones SET fecha_fin = '2026-12-10' WHERE id = $1`, [contratacionId]);
    const [fila] = await cupo(ALUMNO);
    expect(fila).toMatchObject({ ciclo_inicio: inicio, ciclo_fin: fin });
  });

  it("TRAMPA: GIVEN una asistencia registrada y luego anulada WHEN miro el cupo THEN la clase vuelve a estar disponible", async () => {
    const reserva = await asistencia(ALUMNO, 1);
    expect((await cupo(ALUMNO))[0]!.clases_restantes).toBe(7);
    await db.query(`UPDATE public.reservas SET estado = 'AUSENTE' WHERE id = $1`, [reserva]);
    expect((await cupo(ALUMNO))[0]!.clases_restantes).toBe(8);
    await db.query(`UPDATE public.reservas SET estado = 'CANCELADO' WHERE id = $1`, [reserva]);
    expect((await cupo(ALUMNO))[0]!.clases_restantes).toBe(8);
  });

  it("GIVEN pase libre THEN no hay cupo: solo cuenta asistencias", async () => {
    for (const d of [1, 2]) await asistencia(LIBRE, d);
    const [fila] = await cupo(LIBRE);
    expect(fila).toMatchObject({ pase_libre: true, cupo_mensual: null, clases_restantes: null, clases_usadas: 2 });
  });

  it("un alumno con días fijos no tiene cupo mensual", async () => {
    expect(await cupo(OTRO_ALUMNO)).toEqual([]);
  });

  it("RLS: el alumno ve su cupo; otro alumno u otro entrenador no lo ven", async () => {
    await asistencia(ALUMNO, 1);
    expect((await cupo(ALUMNO, ALUMNO))[0]!.clases_restantes).toBe(7);
    expect(await cupo(ALUMNO, OTRO_ALUMNO)).toEqual([]);
    expect(await cupo(ALUMNO, OTRO_COACH)).toEqual([]);
  });

  it("GIVEN alta de rutinas online THEN la actividad queda sin cantidad de días (también vía asignar_suscripcion_y_cobro)", async () => {
    await db.query(
      `INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES ($1, 'RUTINAS', NULL, false)`,
      [OTRO_ALUMNO],
    );
    // La RPC de suscripción manda pase libre por defecto: la fila de rutinas queda igual sin frecuencia.
    await como(
      COACH,
      `SELECT * FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => '${OTRO_ALUMNO}'::uuid, p_actividad => 'RUTINAS', p_monto => 20000,
        p_pagado => false, p_es_adicional => true, p_veces_por_semana => 3)`,
    );
    const r = await db.query<{ veces_por_semana: number | null; pase_libre: boolean }>(
      `SELECT veces_por_semana, pase_libre FROM public.alumno_actividades WHERE alumno_id = $1 AND actividad = 'RUTINAS'`,
      [OTRO_ALUMNO],
    );
    expect(r.rows).toEqual([{ veces_por_semana: null, pase_libre: false }]);
  });

  it("funcional/boxeo con frecuencia semanal siguen pidiendo veces o pase libre", async () => {
    await expect(
      db.query(`UPDATE public.alumno_actividades SET veces_por_semana = NULL WHERE alumno_id = $1 AND actividad = 'BOXEO'`, [
        OTRO_ALUMNO,
      ]),
    ).rejects.toThrow(/chk_alumno_actividades_frecuencia/);
  });
});

describe("GOZS-1548: migración 20261223120000 con filas RUTINAS preexistentes", () => {
  it(
    "TRAMPA: GIVEN filas previas de RUTINAS (veces_por_semana=3 y pase_libre=true) WHEN corre 20261223120000 THEN normaliza sin error 23514 y deja activo chk_alumno_actividades_frecuencia",
    async () => {
      const RUTINA_VECES = "00000000-0000-0000-0000-0000001548a1";
      const RUTINA_PASE_LIBRE = "00000000-0000-0000-0000-0000001548a2";
      const dbPre = await PGlite.create({ extensions: { pgcrypto } });

      try {
        await dbPre.exec(STUBS);
        for (const archivo of listarMigraciones().filter((f) => f < MIGRACION_CUPO)) {
          await aplicarMigracion(dbPre, fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
        }

        await dbPre.exec(`
          INSERT INTO auth.users (id, email) VALUES
            ('${COACH}', 'c1548@t'),
            ('${RUTINA_VECES}', 'r1-1548@t'),
            ('${RUTINA_PASE_LIBRE}', 'r2-1548@t');
          INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
            ('${COACH}', 'c1548@t', 'Coach 1548', 'ENTRENADOR', NULL, 'ACTIVA'),
            ('${RUTINA_VECES}', 'r1-1548@t', 'Rutinas Veces', 'ALUMNO', '${COACH}', 'ACTIVA'),
            ('${RUTINA_PASE_LIBRE}', 'r2-1548@t', 'Rutinas Pase Libre', 'ALUMNO', '${COACH}', 'ACTIVA')
          ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
            estado_membresia = EXCLUDED.estado_membresia;
          INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
            ('${RUTINA_VECES}', 'RUTINAS', 3, false),
            ('${RUTINA_PASE_LIBRE}', 'RUTINAS', NULL, true);
        `);

        const sqlCupo = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION_CUPO), "utf-8");
        await aplicarMigracion(dbPre, sqlCupo);

        const normalizadas = await dbPre.query<{
          alumno_id: string;
          actividad: string;
          veces_por_semana: number | null;
          pase_libre: boolean;
          sin_dias_fijos: boolean;
        }>(
          `SELECT alumno_id::text, actividad, veces_por_semana, pase_libre, sin_dias_fijos
             FROM public.alumno_actividades
            WHERE alumno_id IN ($1::uuid, $2::uuid)
            ORDER BY alumno_id`,
          [RUTINA_VECES, RUTINA_PASE_LIBRE],
        );

        expect(normalizadas.rows).toEqual([
          {
            alumno_id: RUTINA_VECES,
            actividad: "RUTINAS",
            veces_por_semana: null,
            pase_libre: false,
            sin_dias_fijos: false,
          },
          {
            alumno_id: RUTINA_PASE_LIBRE,
            actividad: "RUTINAS",
            veces_por_semana: null,
            pase_libre: false,
            sin_dias_fijos: false,
          },
        ]);

        // Verificar que chk_alumno_actividades_frecuencia quedó activo y rechaza combinaciones inválidas.
        await expect(
          dbPre.query(
            `INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre)
             VALUES ($1::uuid, 'FUNCIONAL', NULL, false)`,
            [RUTINA_VECES],
          ),
        ).rejects.toThrow(/chk_alumno_actividades_frecuencia/);

        await expect(
          dbPre.query(
            `INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre)
             VALUES ($1::uuid, 'BOXEO', 3, true)`,
            [RUTINA_PASE_LIBRE],
          ),
        ).rejects.toThrow(/chk_alumno_actividades_frecuencia/);
      } finally {
        await dbPre.close();
      }
    },
    180_000,
  );
});
