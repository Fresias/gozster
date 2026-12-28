import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { filasCobrosPorContrato, mapearCobrosDataset, vencimientoVisible } from "@/store/use-cobros-store";
import type { Cobro, Contratacion, Pago } from "@/types/database.types";

/**
 * GOZS-1493, sobre las RPC reales en PGlite:
 * - el alta carga la fecha de PAGO (pasada, nunca futura) y el vencimiento sale de esa fecha;
 * - cada pago corre el vencimiento desde la fecha que vencía + el período del plan, no desde el día del pago.
 */

const MIGRACION = "20261220120000_alta_fecha_pago_y_periodo_plan.sql";
const COACH = "00000000-0000-0000-0000-00000000c493";
const PLAN_TRIMESTRAL = "00000000-0000-0000-0000-0000000f1493";
const alumno = (n: number) => `00000000-0000-0000-0000-0000000a${String(n).padStart(4, "0")}`;
const ALUMNOS = [1, 2, 3, 4, 5, 6, 7, 8].map(alumno);

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}', 'coach1493@test.local')
    ${ALUMNOS.map((a, i) => `, ('${a}', 'alumno1493-${i}@test.local')`).join("")};
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, acceso_financiero) VALUES
    -- GOZS-1768: asignar suscripción, registrar y renovar pagos es del head coach (rol espejo ADMIN).
    ('${COACH}', 'coach1493@test.local', 'Coach 1493', 'ADMIN', NULL, 'ACTIVA', false)
    ${ALUMNOS.map((a, i) => `, ('${a}', 'alumno1493-${i}@test.local', 'Alumno ${i}', 'ALUMNO', '${COACH}', 'ACTIVA', false)`).join("")}
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia, acceso_financiero = EXCLUDED.acceso_financiero;
  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio)
  VALUES ('${PLAN_TRIMESTRAL}', 'Funcional trimestral', 2, 1, 3, 120000);
`;

let db: PGlite;
let hoy: string;

function como<T>(sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: COACH, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

/** Alta mensual (o con plan) tal como la llama el modal de alta. */
async function alta(alumnoId: string, fechaPago: string | null, planId: string | null = null) {
  const r = await como<{ contratacion_id: string; cobro_id: string }>(
    `SELECT * FROM public.asignar_suscripcion_y_cobro(
      p_alumno_id => $1::uuid,
      p_plan_id => $2::uuid,
      p_actividad => 'FUNCIONAL',
      p_monto => 50000,
      p_pagado => true,
      p_es_adicional => false,
      p_fecha_pago => $3::date
    )`,
    [alumnoId, planId, fechaPago],
  );
  return r.rows[0]!;
}

async function contratacion(id: string) {
  const r = await db.query<{ fecha_inicio: string; fecha_fin: string; dia_vencimiento: number; estado: string }>(
    `SELECT fecha_inicio::text AS fecha_inicio, fecha_fin::text AS fecha_fin, dia_vencimiento, estado
       FROM public.contrataciones WHERE id = $1`,
    [id],
  );
  return r.rows[0]!;
}

/** La cuota del ciclo que genera job_diario_contrataciones: vence en fecha_fin. */
async function cuotaDelCiclo(contratacionId: string): Promise<string> {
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
  await como(`SELECT * FROM public.registrar_pago($1::uuid, 50000, 'TRANSFERENCIA', NULL)`, [cobroId]);
}

async function venceEnCobros(alumnoId: string) {
  const [cobros, contrataciones, pagos] = await Promise.all([
    db.query<Cobro>(
      `SELECT *, fecha_vencimiento::text AS fecha_vencimiento, periodo::text AS periodo FROM public.cobros WHERE alumno_id = $1`,
      [alumnoId],
    ),
    db.query<Contratacion>(
      `SELECT *, fecha_inicio::text AS fecha_inicio, fecha_fin::text AS fecha_fin FROM public.contrataciones WHERE alumno_id = $1`,
      [alumnoId],
    ),
    db.query<Pago>(`SELECT * FROM public.pagos WHERE alumno_id = $1`, [alumnoId]),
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
  return vencimientoVisible(filas[0]!);
}

describe("GOZS-1493: fecha de pago en el alta y vencimiento desde la fecha que vencía", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
    const r = await db.query<{ hoy: string }>(
      `SELECT ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)::text AS hoy`,
    );
    hoy = r.rows[0]!.hoy;
  }, 60_000);

  it("GIVEN alta mensual con fecha de pago 2026-11-20 WHEN guardo THEN vence 2026-12-20 (y Cobros lo muestra)", async () => {
    const { contratacion_id, cobro_id } = await alta(ALUMNOS[0]!, "2026-11-20");
    expect(await contratacion(contratacion_id)).toMatchObject({
      fecha_inicio: "2026-11-20",
      fecha_fin: "2026-12-20",
      dia_vencimiento: 20,
    });
    const cobro = await db.query<{ periodo: string; fecha_vencimiento: string; estado: string }>(
      `SELECT periodo::text AS periodo, fecha_vencimiento::text AS fecha_vencimiento, estado FROM public.cobros WHERE id = $1`,
      [cobro_id],
    );
    expect(cobro.rows[0]).toEqual({ periodo: "2026-11-01", fecha_vencimiento: "2026-11-20", estado: "PAGADO" });
    expect(await venceEnCobros(ALUMNOS[0]!)).toBe("2026-12-20");
  });

  it("GIVEN una fecha de pago futura WHEN guardo THEN la RPC la rechaza (22023) y no crea nada", async () => {
    const manana = await db.query<{ d: string }>(`SELECT ($1::date + 1)::text AS d`, [hoy]);
    await expect(alta(ALUMNOS[1]!, manana.rows[0]!.d)).rejects.toThrow(/no puede ser futura/);
    const n = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.contrataciones WHERE alumno_id = $1`,
      [ALUMNOS[1]!],
    );
    expect(n.rows[0]!.n).toBe(0);
  });

  it("sin fecha de pago el alta sigue arrancando hoy (llamadas existentes)", async () => {
    const { contratacion_id } = await alta(ALUMNOS[1]!, null);
    expect((await contratacion(contratacion_id)).fecha_inicio).toBe(hoy);
  });

  it("GIVEN la cuota vencía el 2026-12-05 WHEN paga el 2026-12-12 THEN el nuevo vencimiento es 2027-01-05", async () => {
    const { contratacion_id } = await alta(ALUMNOS[2]!, "2026-11-05");
    expect((await contratacion(contratacion_id)).fecha_fin).toBe("2026-12-05");
    await pagar(await cuotaDelCiclo(contratacion_id));
    expect((await contratacion(contratacion_id)).fecha_fin).toBe("2027-01-05");
  });

  it("TRAMPA: GIVEN dos meses adeudados (vencía 2026-10-05) WHEN registro un solo pago THEN vence 2026-11-05 y sigue vencido", async () => {
    const { contratacion_id } = await alta(ALUMNOS[3]!, "2026-09-05");
    expect(await contratacion(contratacion_id)).toMatchObject({ fecha_fin: "2026-10-05", estado: "VENCIDA" });
    await pagar(await cuotaDelCiclo(contratacion_id));
    const c = await contratacion(contratacion_id);
    expect(c.fecha_fin).toBe("2026-11-05");
    expect(c.estado).toBe("VENCIDA");
    expect(await venceEnCobros(ALUMNOS[3]!)).toBe("2026-11-05");
  });

  it("TRAMPA: GIVEN fecha de pago 2026-01-31 en plan mensual THEN vence 2026-02-28 y el ciclo siguiente vuelve al 31", async () => {
    const { contratacion_id } = await alta(ALUMNOS[4]!, "2026-01-31");
    expect(await contratacion(contratacion_id)).toMatchObject({ fecha_fin: "2026-02-28", dia_vencimiento: 31 });
    await pagar(await cuotaDelCiclo(contratacion_id));
    expect((await contratacion(contratacion_id)).fecha_fin).toBe("2026-03-31");
  });

  it("plan trimestral: el pago corre el vencimiento 3 meses desde la fecha que vencía (registrar_pago y renovar_contratacion)", async () => {
    const { contratacion_id } = await alta(ALUMNOS[5]!, "2026-11-20", PLAN_TRIMESTRAL);
    expect((await contratacion(contratacion_id)).fecha_fin).toBe("2027-02-20");
    await pagar(await cuotaDelCiclo(contratacion_id));
    expect((await contratacion(contratacion_id)).fecha_fin).toBe("2027-05-20");

    const otra = await alta(ALUMNOS[6]!, "2026-10-31", PLAN_TRIMESTRAL);
    expect((await contratacion(otra.contratacion_id)).fecha_fin).toBe("2027-01-31");
    await como(`SELECT * FROM public.renovar_contratacion($1::uuid, 120000, 'EFECTIVO', 'gozs-1493-renovar')`, [
      otra.contratacion_id,
    ]);
    expect((await contratacion(otra.contratacion_id)).fecha_fin).toBe("2027-04-30");
  });

  it("la fecha de pago no se filtra a la siguiente llamada sin fecha de la misma transacción", async () => {
    const r = await db.transaction(async (tx: Transaction) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: COACH, role: "authenticated" }),
      ]);
      await tx.query(`SET LOCAL ROLE authenticated`);
      await tx.query(
        `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => $1::uuid, p_actividad => 'FUNCIONAL',
           p_monto => 1, p_es_adicional => false, p_fecha_pago => '2026-11-01'::date)`,
        [alumno(8)],
      );
      return tx.query<{ contratacion_id: string }>(
        `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => $1::uuid, p_actividad => 'BOXEO',
           p_monto => 1, p_es_adicional => true)`,
        [alumno(8)],
      );
    });
    expect((await contratacion(r.rows[0]!.contratacion_id)).fecha_inicio).toBe(hoy);
  });

  it("ninguna sobrecarga queda ejecutable por anon y reaplicar la migración no cambia nada", async () => {
    const priv = await db.query<{ anon: boolean; auth: boolean }>(
      `SELECT has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
         FROM pg_proc p WHERE p.proname = 'asignar_suscripcion_y_cobro'`,
    );
    expect(priv.rows).toEqual([
      { anon: false, auth: true },
      { anon: false, auth: true },
    ]);

    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    for (const firma of [
      "public.registrar_pago(uuid,numeric,text,text)",
      "public.renovar_contratacion(uuid,numeric,text,text)",
      "public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)",
    ]) {
      const def = await db.query<{ def: string }>(`SELECT pg_get_functiondef($1::regprocedure) AS def`, [firma]);
      expect(def.rows[0]!.def.split("GOZS-1493").length - 1).toBe(1);
    }
  });
});
