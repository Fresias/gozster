import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import { elegirPagoFicha } from "@/lib/cuota-a-pagar";
import { mapearCobrosDataset } from "@/store/use-cobros-store";
import type { Cobro, Contratacion } from "@/types/database.types";

/**
 * «Registrar pago» de la ficha contra las RPC reales. Alta sin pagar: la cuota del alta vence ese día y la
 * vigencia termina un mes después. `renovar_contratacion` cobra ese segundo mes; la ficha tiene que pagar la
 * cuota del alta por su id y recién después renovar.
 */
const COACH = "00000000-0000-0000-0000-00000000c001";
const ALUMNO = "00000000-0000-0000-0000-00000000a001";

let db: PGlite;

const como = <T>(sql: string, params: unknown[] = []) =>
  db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: COACH, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });

async function estado() {
  const cobros = await como<Cobro>(
    `SELECT *, fecha_vencimiento::text AS fecha_vencimiento, periodo::text AS periodo FROM public.cobros WHERE alumno_id = $1`,
    [ALUMNO],
  );
  const contrataciones = await como<Contratacion>(
    `SELECT *, fecha_inicio::text AS fecha_inicio, fecha_fin::text AS fecha_fin FROM public.contrataciones WHERE alumno_id = $1`,
    [ALUMNO],
  );
  const { cobros: items } = mapearCobrosDataset({
    cobros: cobros.rows,
    contrataciones: contrataciones.rows,
    pagos: [],
    planesMembresia: [],
    alumnoActividades: [],
  });
  return { items, contrataciones: contrataciones.rows, pago: elegirPagoFicha(items, contrataciones.rows, []) };
}

describe("la ficha paga la cuota impaga y después renueva", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'coach@test.local'), ('${ALUMNO}', 'alumno@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, acceso_financiero) VALUES
        -- GOZS-1768: asignar suscripción y registrar pagos es del head coach (rol espejo ADMIN).
        ('${COACH}', 'coach@test.local', 'Coach', 'ADMIN', NULL, 'ACTIVA', false),
        ('${ALUMNO}', 'alumno@test.local', 'Alumno', 'ALUMNO', '${COACH}', 'ACTIVA', false)
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
        estado_membresia = EXCLUDED.estado_membresia, acceso_financiero = EXCLUDED.acceso_financiero;`);
    await como(
      `SELECT * FROM public.asignar_suscripcion_y_cobro(
        p_alumno_id => $1::uuid, p_actividad => 'FUNCIONAL', p_monto => 50000, p_pagado => false, p_es_adicional => false)`,
      [ALUMNO],
    );
  }, 60_000);

  it("alta sin pagar: paga la cuota del alta y la vigencia no se mueve", async () => {
    const { pago, contrataciones } = await estado();
    expect(pago).toMatchObject({ tipo: "CUOTA", monto: 50000 });
    if (pago?.tipo !== "CUOTA") return;
    expect(pago.vence < contrataciones[0]!.fecha_fin).toBe(true);

    await como(`SELECT * FROM public.registrar_pago($1::uuid, 50000, 'EFECTIVO', NULL)`, [pago.cuota.id]);

    const despues = await estado();
    expect(despues.items.filter((c) => c.estado !== "PAGADO")).toEqual([]);
    expect(despues.contrataciones[0]!.fecha_fin).toBe(contrataciones[0]!.fecha_fin);
  });

  it("pagar otra vez la misma cuota se rechaza con su motivo y no duplica el pago", async () => {
    const { items } = await estado();
    await expect(
      como(`SELECT * FROM public.registrar_pago($1::uuid, 50000, 'EFECTIVO', NULL)`, [items[0]!.id]),
    ).rejects.toThrow("El cobro ya está pagado");
    expect((await db.query(`SELECT 1 FROM public.pagos WHERE alumno_id = $1`, [ALUMNO])).rows).toHaveLength(1);
  });

  it("sin deuda: renueva el período que vence en fecha_fin, el que mostró la ficha", async () => {
    const { pago } = await estado();
    expect(pago).toMatchObject({ tipo: "RENOVACION", monto: 50000 });
    if (pago?.tipo !== "RENOVACION") return;
    await como(`SELECT * FROM public.renovar_contratacion($1::uuid, 50000, 'EFECTIVO', 'renov-1')`, [pago.contratacion.id]);
    const despues = await estado();
    expect(despues.items.map((c) => c.fechaVencimiento)).toContain(pago.vence);
    expect(despues.items.every((c) => c.estado === "PAGADO")).toBe(true);
  });
});
