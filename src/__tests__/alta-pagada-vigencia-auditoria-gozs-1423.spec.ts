import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { esCobroVencido, mapearCobrosDataset, vencimientoVisible } from "@/store/use-cobros-store";
import type { Cobro, Contratacion, Pago } from "@/types/database.types";

/**
 * GOZS-1423 (dogfood GOZS-1420 B3 y B4), sobre asignar_suscripcion_y_cobro en PGlite.
 *
 * Escenario trampa (B3): sumar 30 días en el cliente arregla la pantalla, pero no el dato.
 * Acá se lee la contratación persistida: su vencimiento (fecha_fin) es D + 1 mes, con la misma
 * aritmética de Postgres que una cuota mensual, y lo que muestra Cobros sale de ese dato.
 * B4: la contratación creada en el alta queda en auditoria_cambios («Alta») y la ve su coach.
 */

const MIGRACION = "20261212150000_asignar_suscripcion_auditada.sql";

const COACH = "00000000-0000-0000-0000-00000000c001";
const COACH_AJENO = "00000000-0000-0000-0000-00000000c002";
const ALUMNO = "00000000-0000-0000-0000-00000000a001";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}', 'coach1423@test.local'),
    ('${COACH_AJENO}', 'ajeno1423@test.local'),
    ('${ALUMNO}', 'alumno1423@test.local');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    -- GOZS-1768: asignar suscripción y registrar pagos es del head coach (rol espejo ADMIN).
    ('${COACH}', 'coach1423@test.local', 'Coach 1423', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH_AJENO}', 'ajeno1423@test.local', 'Coach Ajeno', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALUMNO}', 'alumno1423@test.local', 'Alumno Alta Pagada', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia, nombre_completo = EXCLUDED.nombre_completo;
`;

let db: PGlite;
let contratacionId: string;
let hoy: string;
let hoyMasUnMes: string;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

describe("GOZS-1423: alta con arancel mensual pagado (vigencia y auditoría)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotente: reaplicarla no duplica el bloque de auditoría
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    await db.exec(SEED);
    // GOZS-1412: el ADMIN habilitó el permiso financiero a los entrenadores de este escenario.
    await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE rol = 'ENTRENADOR'`);

    const fechas = await db.query<{ hoy: string; mas_un_mes: string }>(
      `SELECT ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)::text AS hoy,
              (((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + INTERVAL '1 month')::date)::text AS mas_un_mes`,
    );
    hoy = fechas.rows[0]!.hoy;
    hoyMasUnMes = fechas.rows[0]!.mas_un_mes;

    const alta = await como<{ contratacion_id: string; estado_cobro: string }>(
      COACH,
      `SELECT * FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => '${ALUMNO}'::uuid,
        p_actividad => 'FUNCIONAL',
        p_monto => 50000,
        p_pagado => true,
        p_medio_pago => 'TRANSFERENCIA',
        p_es_adicional => false
      )`,
    );
    expect(alta.rows[0]!.estado_cobro).toBe("PAGADO");
    contratacionId = alta.rows[0]!.contratacion_id;
  }, 60_000);

  it("la migración se reaplica sin duplicar el registro de auditoría en la RPC", async () => {
    const def = await db.query<{ def: string }>(
      `SELECT pg_get_functiondef('public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)'::regprocedure) AS def`,
    );
    expect(def.rows[0]!.def.split("GOZS-1423").length - 1).toBe(1);
  });

  it("TRAMPA: GIVEN un alta con suscripción mensual pagada WHEN se consulta la contratación en la base THEN el vencimiento persistido es D + 1 mes, no D", async () => {
    const r = await db.query<{ fecha_inicio: string; fecha_fin: string }>(
      `SELECT fecha_inicio::text, fecha_fin::text FROM public.contrataciones WHERE id = $1`,
      [contratacionId],
    );
    expect(r.rows[0]!.fecha_inicio).toBe(hoy);
    expect(r.rows[0]!.fecha_fin).toBe(hoyMasUnMes);
    expect(r.rows[0]!.fecha_fin).not.toBe(hoy);
  });

  it("GIVEN el alta pagada WHEN Cobros lee los datos de la base THEN muestra vence D + 1 mes y la cuota no está vencida", async () => {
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
    expect(items).toHaveLength(1);
    expect(items[0]!.estado).toBe("PAGADO");
    expect(vencimientoVisible(items[0]!)).toBe(hoyMasUnMes);
    expect(esCobroVencido(items[0]!, hoy)).toBe(false);
  });

  it("GIVEN el alta pagada WHEN pasa un día THEN el alumno sigue al día (no pasa a mora)", async () => {
    const antes = await como<{ estado: string; al_dia: boolean; fecha_vencimiento: string }>(
      COACH,
      `SELECT estado, al_dia, fecha_vencimiento::text FROM public.v_estado_alumno WHERE alumno_id = $1`,
      [ALUMNO],
    );
    expect(antes.rows[0]).toMatchObject({ estado: "AL_DIA", al_dia: true, fecha_vencimiento: hoyMasUnMes });

    // Simula «al día siguiente»: corre el alta un día hacia atrás (rol de servicio, sin el trigger de período).
    await db.exec(`
      UPDATE public.contrataciones SET fecha_inicio = fecha_inicio - 1, fecha_fin = fecha_fin - 1 WHERE alumno_id = '${ALUMNO}';
      UPDATE public.cobros SET fecha_vencimiento = fecha_vencimiento - 1 WHERE alumno_id = '${ALUMNO}';
    `);
    const despues = await como<{ estado: string; al_dia: boolean; cobros_vencidos: number }>(
      COACH,
      `SELECT estado, al_dia, cobros_vencidos FROM public.v_estado_alumno WHERE alumno_id = $1`,
      [ALUMNO],
    );
    expect(despues.rows[0]).toMatchObject({ estado: "AL_DIA", al_dia: true, cobros_vencidos: 0 });
  });

  it("GIVEN un alta con contratación WHEN se filtra Historial de cambios por Contratación THEN aparece el registro del alta", async () => {
    const r = await como<{ accion: string; autorizado_por: string; usuario_id: string; fecha_fin: string }>(
      COACH,
      `SELECT accion, autorizado_por, usuario_id, valores_nuevos->>'fecha_fin' AS fecha_fin
         FROM public.auditoria_cambios
        WHERE entidad = 'contrataciones' AND entidad_id = $1`,
      [contratacionId],
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ accion: "INSERT", autorizado_por: COACH, usuario_id: COACH });
    // Se audita la fila de la vigencia persistida (antes del corrimiento del test anterior)
    expect(r.rows[0]!.fecha_fin).toBe(hoyMasUnMes);
  });

  it("el registro del alta no se le muestra a un coach ajeno (RLS de auditoria_cambios)", async () => {
    const r = await como<{ n: number }>(
      COACH_AJENO,
      `SELECT count(*)::int AS n FROM public.auditoria_cambios WHERE entidad = 'contrataciones' AND entidad_id = $1`,
      [contratacionId],
    );
    expect(r.rows[0]!.n).toBe(0);
  });
});
