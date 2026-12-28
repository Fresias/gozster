import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { filasCobrosPorContrato, mapearCobrosDataset, vencimientoVisible } from "@/store/use-cobros-store";
import { computeAnchoredRenewalDate } from "@/lib/contrataciones";
import type { Cobro, Contratacion, Pago } from "@/types/database.types";

/**
 * GOZS-1485: «Vence» de Cobros sale de contrataciones.fecha_fin para una cuota pagada (GOZS-1423).
 * registrar_pago (el «Registrar pago» de Cobros) no corría esa fecha: con varios pagos, «Vence»
 * quedaba en el ciclo ya pagado. Escenario trampa: alta + cuota del ciclo siguiente pagadas →
 * «Vence» es el vencimiento del último ciclo, no el del primer pago ni la fecha de alta.
 */

const MIGRACION = "20261219120000_registrar_pago_corre_vigencia.sql";

const COACH = "00000000-0000-0000-0000-00000000c485";
const ALUMNO = "00000000-0000-0000-0000-00000000a485";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}', 'coach1485@test.local'),
    ('${ALUMNO}', 'alumno1485@test.local');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, acceso_financiero) VALUES
    -- GOZS-1768: asignar suscripción y registrar pagos es del head coach (rol espejo ADMIN).
    ('${COACH}', 'coach1485@test.local', 'Coach 1485', 'ADMIN', NULL, 'ACTIVA', false),
    ('${ALUMNO}', 'alumno1485@test.local', 'Alumno Varios Pagos', 'ALUMNO', '${COACH}', 'ACTIVA', false)
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia, nombre_completo = EXCLUDED.nombre_completo,
    acceso_financiero = EXCLUDED.acceso_financiero;
`;

let db: PGlite;
let contratacionId: string;
let cuotaAltaId: string;
let hoy: string;
let vigenciaAlta: string;
let diaVencimiento: number;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function fechaFin(): Promise<string> {
  const r = await db.query<{ fecha_fin: string }>(
    `SELECT fecha_fin::text AS fecha_fin FROM public.contrataciones WHERE id = $1`,
    [contratacionId],
  );
  return r.rows[0]!.fecha_fin;
}

/** La cuota del ciclo siguiente, tal como la crea job_diario_contrataciones (vence en fecha_fin). */
async function generarCuotaDelCiclo(): Promise<string> {
  const r = await db.query<{ id: string }>(
    `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado, concepto)
     SELECT c.id, c.alumno_id, date_trunc('month', c.fecha_fin::timestamp)::date, 50000, c.fecha_fin, 'PENDIENTE', 'Funcional'
       FROM public.contrataciones c WHERE c.id = $1
     RETURNING id`,
    [contratacionId],
  );
  return r.rows[0]!.id;
}

async function pagar(cobroId: string) {
  await como(COACH, `SELECT * FROM public.registrar_pago($1::uuid, 50000, 'TRANSFERENCIA', NULL)`, [cobroId]);
}

async function filaVisibleEnCobros() {
  const [cobros, contrataciones, pagos] = await Promise.all([
    db.query<Cobro>(`SELECT *, fecha_vencimiento::text AS fecha_vencimiento, periodo::text AS periodo FROM public.cobros WHERE alumno_id = $1`, [ALUMNO]),
    db.query<Contratacion>(
      `SELECT *, fecha_inicio::text AS fecha_inicio, fecha_fin::text AS fecha_fin FROM public.contrataciones WHERE alumno_id = $1`,
      [ALUMNO],
    ),
    db.query<Pago>(`SELECT * FROM public.pagos WHERE alumno_id = $1`, [ALUMNO]),
  ]);
  const { cobros: items } = mapearCobrosDataset({
    cobros: cobros.rows,
    contrataciones: contrataciones.rows,
    pagos: pagos.rows.map((p) => ({ ...p, confirmado_at: String(p.confirmado_at), created_at: String(p.created_at) })),
    planesMembresia: [],
    alumnoActividades: [],
  });
  const filas = filasCobrosPorContrato(items);
  expect(filas).toHaveLength(1);
  return filas[0]!;
}

describe("GOZS-1485: registrar_pago corre la vigencia del contrato", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
    const fechas = await db.query<{ hoy: string }>(
      `SELECT ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)::text AS hoy`,
    );
    hoy = fechas.rows[0]!.hoy;

    // Alta sin pagar: la cuota del alta vence el día del alta y la vigencia es alta + 1 mes.
    const alta = await como<{ contratacion_id: string; cobro_id: string }>(
      COACH,
      `SELECT * FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => '${ALUMNO}'::uuid,
        p_actividad => 'FUNCIONAL',
        p_monto => 50000,
        p_pagado => false,
        p_es_adicional => false
      )`,
    );
    contratacionId = alta.rows[0]!.contratacion_id;
    cuotaAltaId = alta.rows[0]!.cobro_id;
    vigenciaAlta = await fechaFin();
    const dia = await db.query<{ dia: number }>(
      `SELECT dia_vencimiento AS dia FROM public.contrataciones WHERE id = $1`,
      [contratacionId],
    );
    diaVencimiento = dia.rows[0]!.dia;
  }, 60_000);

  it("pagar la cuota del alta no mueve la vigencia (ya la cubre el alta)", async () => {
    await pagar(cuotaAltaId);
    expect(await fechaFin()).toBe(vigenciaAlta);
    expect(vencimientoVisible(await filaVisibleEnCobros())).toBe(vigenciaAlta);
  });

  it("TRAMPA: GIVEN varios pagos registrados WHEN abro Cobros THEN «Vence» es el vencimiento del último ciclo, no el del primer pago ni la fecha de alta", async () => {
    const cuotaCiclo = await generarCuotaDelCiclo();
    await pagar(cuotaCiclo);

    const esperado = computeAnchoredRenewalDate(vigenciaAlta, diaVencimiento);
    expect(await fechaFin()).toBe(esperado);

    const fila = await filaVisibleEnCobros();
    expect(fila.estado).toBe("PAGADO");
    expect(vencimientoVisible(fila)).toBe(esperado);
    expect(vencimientoVisible(fila)).not.toBe(vigenciaAlta);
    expect(vencimientoVisible(fila)).not.toBe(hoy);
  });

  it("backfill: una cuota del ciclo pagada antes del cambio corre la vigencia una sola vez", async () => {
    // Estado previo a la migración: la vigencia quedó en el vencimiento de la cuota pagada.
    const vigenciaCorrecta = await fechaFin();
    await db.exec(`UPDATE public.contrataciones SET fecha_fin = '${vigenciaAlta}' WHERE id = '${contratacionId}'`);

    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await aplicarMigracion(db, sql);
    expect(await fechaFin()).toBe(vigenciaCorrecta);

    // Reaplicarla no corre otro mes ni duplica el bloque en la RPC
    await aplicarMigracion(db, sql);
    expect(await fechaFin()).toBe(vigenciaCorrecta);
    const def = await db.query<{ def: string }>(
      `SELECT pg_get_functiondef('public.registrar_pago(uuid,numeric,text,text)'::regprocedure) AS def`,
    );
    expect(def.rows[0]!.def.split("GOZS-1485").length - 1).toBe(1);
  });

  it("una contratación EN_PAUSA no se reactiva ni se corre al pagar una cuota vieja", async () => {
    const cuota = await generarCuotaDelCiclo();
    await db.exec(`UPDATE public.contrataciones SET estado = 'EN_PAUSA' WHERE id = '${contratacionId}'`);
    const antes = await fechaFin();
    await pagar(cuota);
    const r = await db.query<{ estado: string; fecha_fin: string }>(
      `SELECT estado, fecha_fin::text AS fecha_fin FROM public.contrataciones WHERE id = $1`,
      [contratacionId],
    );
    expect(r.rows[0]).toEqual({ estado: "EN_PAUSA", fecha_fin: antes });
  });
});
