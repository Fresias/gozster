import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { mensajeDeError } from "@/lib/mensaje-error";
import { registrarPagoReal } from "@/services/cobros-service";
import type { Database } from "@/types/database.types";

/**
 * La «Fecha de cobro» de «Registrar pago» no se guardaba. Escenario trampa: un pago del mes pasado
 * cargado hoy cuenta en el mes pasado, no en este.
 */
const MIGRACION = "20261231237000_registrar_pago_con_fecha.sql";
const COACH = "00000000-0000-0000-0000-00000000cfec";
const OTRO = "00000000-0000-0000-0000-00000000cfed";
const ALUMNO = "00000000-0000-0000-0000-00000000afec";
const TZ = "America/Argentina/Buenos_Aires";

let db: PGlite;
let n = 0;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

/** Día civil de Argentina, corrido `dias` desde hoy. */
async function dia(dias: number): Promise<string> {
  const r = await db.query<{ d: string }>(`SELECT ((now() AT TIME ZONE '${TZ}')::date + $1::int)::text AS d`, [dias]);
  return r.rows[0]!.d;
}

async function cuota(): Promise<string> {
  n += 1;
  const r = await db.query<{ id: string }>(
    `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado, concepto)
     SELECT id, alumno_id, (date_trunc('month', fecha_inicio::timestamp) - make_interval(months => $2))::date, 50000, fecha_inicio, 'PENDIENTE', 'Funcional'
       FROM public.contrataciones WHERE alumno_id = $1 LIMIT 1
     RETURNING id`,
    [ALUMNO, n],
  );
  return r.rows[0]!.id;
}

const pagarConFecha = (sub: string, id: string, fecha: string | null) =>
  como(sub, `SELECT * FROM public.registrar_pago(p_cobro_id => $1::uuid, p_monto => 50000, p_metodo => 'EFECTIVO', p_nota => NULL, p_fecha_pago => $2::date)`, [id, fecha]);

async function pago(cobroId: string) {
  const r = await db.query<{ d: string; hora: string; reciente: boolean }>(
    `SELECT (confirmado_at AT TIME ZONE '${TZ}')::date::text AS d, to_char(confirmado_at AT TIME ZONE '${TZ}', 'HH24:MI') AS hora,
            abs(extract(epoch FROM now() - confirmado_at)) < 300 AS reciente
       FROM public.pagos WHERE cobro_id = $1`,
    [cobroId],
  );
  return r.rows;
}

describe("registrar_pago guarda la fecha de cobro", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH}', 'coachfec@test.local'), ('${OTRO}', 'otrofec@test.local'), ('${ALUMNO}', 'alumnofec@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, acceso_financiero) VALUES
        -- GOZS-1768: asignar suscripción y registrar pagos es del head coach (rol espejo ADMIN).
        ('${COACH}', 'coachfec@test.local', 'Coach Fecha', 'ADMIN', NULL, 'ACTIVA', false),
        ('${OTRO}', 'otrofec@test.local', 'Otro Coach', 'ENTRENADOR', NULL, 'ACTIVA', true),
        ('${ALUMNO}', 'alumnofec@test.local', 'Alumno Fecha', 'ALUMNO', '${COACH}', 'ACTIVA', false)
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
        acceso_financiero = EXCLUDED.acceso_financiero;
    `);
    await como(COACH, `SELECT * FROM public.asignar_suscripcion_y_cobro(
      p_alumno_id => '${ALUMNO}'::uuid, p_actividad => 'FUNCIONAL', p_monto => 50000, p_pagado => false, p_es_adicional => false)`);
  }, 60_000);

  it("TRAMPA: un pago del mes pasado queda en su día, al mediodía de Argentina", async () => {
    const id = await cuota();
    const fecha = await dia(-35);
    await pagarConFecha(COACH, id, fecha);
    expect(await pago(id)).toEqual([{ d: fecha, hora: "12:00", reciente: false }]);
  });

  it("con la fecha de hoy, sin fecha o con la firma anterior queda el momento de la carga", async () => {
    const hoy = await dia(0);
    const [conHoy, conNull, anterior] = [await cuota(), await cuota(), await cuota()];
    await pagarConFecha(COACH, conHoy, hoy);
    await pagarConFecha(COACH, conNull, null);
    await como(COACH, `SELECT * FROM public.registrar_pago($1::uuid, 50000, 'EFECTIVO', NULL)`, [anterior]);
    for (const id of [conHoy, conNull, anterior]) expect(await pago(id)).toMatchObject([{ d: hoy, reciente: true }]);
  });

  it("rechaza una fecha futura y no registra nada", async () => {
    const id = await cuota();
    await expect(pagarConFecha(COACH, id, await dia(1))).rejects.toThrow(/no puede ser futura/);
    expect(await pago(id)).toEqual([]);
  });

  it("TRAMPA: rechaza una fecha de hace más de un año (un año mal tipeado) y no registra nada", async () => {
    const id = await cuota();
    await expect(pagarConFecha(COACH, id, "0026-12-20")).rejects.toThrow(/hace más de un año/);
    await expect(pagarConFecha(COACH, id, await dia(-400))).rejects.toThrow(/hace más de un año/);
    expect(await pago(id)).toEqual([]);
    // Dentro del año sigue entrando.
    const fecha = await dia(-300);
    await pagarConFecha(COACH, id, fecha);
    expect(await pago(id)).toMatchObject([{ d: fecha, hora: "12:00" }]);
  });

  it("la variante con fecha no abre permisos: otro entrenador y anon siguen afuera", async () => {
    const id = await cuota();
    await expect(pagarConFecha(OTRO, id, await dia(-1))).rejects.toThrow(/No autorizado/);
    expect(await pago(id)).toEqual([]);
    for (const firma of ["uuid,numeric,text,text", "uuid,numeric,text,text,date"]) {
      const r = await db.query<{ anon: boolean; authenticated: boolean; service_role: boolean }>(
        `SELECT has_function_privilege('anon', f, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', f, 'EXECUTE') AS authenticated,
                has_function_privilege('service_role', f, 'EXECUTE') AS service_role
           FROM (SELECT $1::text AS f) q`,
        [`public.registrar_pago(${firma})`],
      );
      expect(r.rows[0]).toEqual({ anon: false, authenticated: true, service_role: true });
    }
  });

  it("la fecha de un pago no se filtra al siguiente de la misma transacción", async () => {
    const [a, b] = [await cuota(), await cuota()];
    const ayer = await dia(-1);
    await db.transaction(async (tx) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: COACH, role: "authenticated" })]);
      await tx.query(`SET LOCAL ROLE authenticated`);
      await tx.query(`SELECT public.registrar_pago($1::uuid, 50000, 'EFECTIVO', NULL, $2::date)`, [a, ayer]);
      await tx.query(`SELECT public.registrar_pago($1::uuid, 50000, 'EFECTIVO', NULL)`, [b]);
    });
    expect((await pago(a))[0]!.d).toBe(ayer);
    expect((await pago(b))[0]!.d).toBe(await dia(0));
  });

  it("la migración se puede aplicar dos veces", async () => {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf8"));
    const id = await cuota();
    const fecha = await dia(-2);
    await pagarConFecha(COACH, id, fecha);
    expect((await pago(id))[0]!.d).toBe(fecha);
  });
});

describe("cobros-service · registrar_pago", () => {
  it("manda p_fecha_pago solo si hay fecha", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: { id: "c1" }, error: null });
    const cliente = { rpc } as unknown as SupabaseClient<Database>;
    await registrarPagoReal({ cobroId: "c1", monto: 10, metodo: "EFECTIVO", fechaPago: "2026-12-01" }, cliente);
    await registrarPagoReal({ cobroId: "c1", monto: 10, metodo: "EFECTIVO" }, cliente);
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_fecha_pago: "2026-12-01" });
    expect(rpc.mock.calls[1]![1]).not.toHaveProperty("p_fecha_pago");
  });

  it("sin la migración aplicada, otra fecha dice el motivo y no culpa a la conexión", async () => {
    const error = { code: "PGRST202", message: "Could not find the function public.registrar_pago in the schema cache" };
    const cliente = { rpc: vi.fn().mockResolvedValue({ data: null, error }) } as unknown as SupabaseClient<Database>;
    const e = await registrarPagoReal({ cobroId: "c1", monto: 10, metodo: "EFECTIVO", fechaPago: "2026-12-01" }, cliente).catch((x: unknown) => x);
    expect(mensajeDeError(e, "Revisá tu conexión", "prueba")).toMatch(/otra fecha\. No se guardó nada/);
  });
});
