import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import {
  calcularKpiAnualIngresos,
  gruposIngresoComoPagos,
  type IngresosMensuales,
  type PagoMensualInput,
} from "@/lib/kpi-anual";

// OPT-12 (GOZS-1657): `kpi_ingresos_mensuales` agrega en el servidor lo que Cobros calculaba bajando
// todas las páginas de `vista_pagos`. Mismas reglas que el cliente y la RLS de `pagos` (SECURITY INVOKER).

const MIGRACION = "20261231101200_opt12_kpi_ingresos_mensuales.sql";

const ADMIN = "00000000-0000-0000-0000-0000001657ad";
const STAFF1 = "00000000-0000-0000-0000-0000001657e1"; // con acceso financiero
const STAFF2 = "00000000-0000-0000-0000-0000001657e2"; // sin acceso financiero
const ALU1 = "00000000-0000-0000-0000-0000001657a1"; // de STAFF1
const ALU2 = "00000000-0000-0000-0000-0000001657a2"; // de STAFF2
const ALU3 = "00000000-0000-0000-0000-0000001657a3"; // de ADMIN

const PLAN_BOX = "16570000-0000-4000-8000-0000000000b1";
const PLAN_FUN = "16570000-0000-4000-8000-0000000000f1";
const C_BOX = "16570000-0000-4000-8000-000000000c01"; // actividad FUNCIONAL pero plan con BOX en el nombre: gana BOXEO
const C_FUN = "16570000-0000-4000-8000-000000000c02"; // actividad FUNCIONAL
const C_ONLINE = "16570000-0000-4000-8000-000000000c03"; // ASESORIA_ONLINE → RUTINAS
const C_ALU2 = "16570000-0000-4000-8000-000000000c04";
const C_ALU3 = "16570000-0000-4000-8000-000000000c05";

const P_FIN_NOV = "16570000-0000-4000-8000-0000000000a1";
const P_INI_DIC = "16570000-0000-4000-8000-0000000000a2";

// 2 años de pagos mensuales en 3 contrataciones de ALU1 (uno por mes y contratación), más los bordes.
const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${ADMIN}', 'admin@t1657', '{"rol":"ADMIN"}'),
    ('${STAFF1}', 'staff1@t1657', '{"rol":"ENTRENADOR"}'),
    ('${STAFF2}', 'staff2@t1657', '{"rol":"ENTRENADOR"}'),
    ('${ALU1}', 'alu1@t1657', '{"rol":"ALUMNO"}'),
    ('${ALU2}', 'alu2@t1657', '{"rol":"ALUMNO"}'),
    ('${ALU3}', 'alu3@t1657', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id, acceso_financiero) VALUES
    ('${ADMIN}', 'admin@t1657', 'Admin', 'ADMIN', 'ACTIVA', NULL, true),
    ('${STAFF1}', 'staff1@t1657', 'Staff uno', 'ENTRENADOR', 'ACTIVA', NULL, true),
    ('${STAFF2}', 'staff2@t1657', 'Staff dos', 'ENTRENADOR', 'ACTIVA', NULL, false),
    ('${ALU1}', 'alu1@t1657', 'Alumno uno', 'ALUMNO', 'ACTIVA', '${STAFF1}', false),
    ('${ALU2}', 'alu2@t1657', 'Alumno dos', 'ALUMNO', 'ACTIVA', '${STAFF2}', false),
    ('${ALU3}', 'alu3@t1657', 'Alumno tres', 'ALUMNO', 'ACTIVA', '${ADMIN}', false)
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    acceso_financiero = EXCLUDED.acceso_financiero;

  INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio) VALUES
    ('${PLAN_BOX}', 'Kick Box 3x', 3, 1, 1, 30000),
    ('${PLAN_FUN}', 'Pase 2x', 2, 1, 1, 20000);

  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, actividad) VALUES
    ('${C_BOX}', '${ALU1}', 'PRESENCIAL', 5, '2025-01-01', '2027-12-31', 'VIGENTE', '${PLAN_BOX}', 'FUNCIONAL'),
    ('${C_FUN}', '${ALU1}', 'PRESENCIAL', 5, '2025-01-01', '2027-12-31', 'VIGENTE', '${PLAN_FUN}', 'FUNCIONAL'),
    ('${C_ONLINE}', '${ALU1}', 'ASESORIA_ONLINE', 5, '2025-01-01', '2027-12-31', 'VIGENTE', NULL, NULL),
    ('${C_ALU2}', '${ALU2}', 'PRESENCIAL', 5, '2025-01-01', '2027-12-31', 'VIGENTE', NULL, 'FUNCIONAL'),
    ('${C_ALU3}', '${ALU3}', 'PRESENCIAL', 5, '2025-01-01', '2027-12-31', 'VIGENTE', NULL, 'BOXEO');

  INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at, confirmado_at)
  SELECT c.id, c.alu, c.monto + g, 'EFECTIVO', 'CONFIRMADO', 'm-' || c.k || '-' || g,
         '2025-01-10T15:00:00Z'::timestamptz + (g || ' months')::interval,
         '2025-01-10T15:00:00Z'::timestamptz + (g || ' months')::interval
  FROM generate_series(0, 22) g
  CROSS JOIN (VALUES
    ('${C_BOX}'::uuid, '${ALU1}'::uuid, 30000, 'box'),
    ('${C_FUN}'::uuid, '${ALU1}'::uuid, 20000, 'fun'),
    ('${C_ONLINE}'::uuid, '${ALU1}'::uuid, 15000, 'onl'),
    ('${C_ALU2}'::uuid, '${ALU2}'::uuid, 11111, 'alu2'),
    ('${C_ALU3}'::uuid, '${ALU3}'::uuid, 22222, 'alu3')
  ) AS c(id, alu, monto, k);

  INSERT INTO public.pagos (id, contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, created_at, confirmado_at) VALUES
    -- 30/11 23:59:59 AR = 01/12 02:59:59 UTC; 01/12 00:00:00 AR = 01/12 03:00:00 UTC.
    ('${P_FIN_NOV}', '${C_FUN}', '${ALU1}', 777, 'EFECTIVO', 'CONFIRMADO', 'borde-nov', '2026-12-01T02:59:59Z', '2026-12-01T02:59:59Z'),
    ('${P_INI_DIC}', '${C_FUN}', '${ALU1}', 888, 'EFECTIVO', 'CONFIRMADO', 'borde-dic', '2026-12-01T03:00:00Z', '2026-12-01T03:00:00Z'),
    -- CONFIRMADO sin confirmado_at: usa created_at.
    ('16570000-0000-4000-8000-0000000000a3', '${C_FUN}', '${ALU1}', 333, 'EFECTIVO', 'CONFIRMADO', 'sin-conf', '2026-12-14T15:00:00Z', NULL),
    -- RECHAZADO: no cuenta.
    ('16570000-0000-4000-8000-0000000000a4', '${C_FUN}', '${ALU1}', 99999, 'EFECTIVO', 'RECHAZADO', 'rechazado', '2026-12-14T16:00:00Z', NULL),
    -- Monto 0 (beca): cuenta en cantidad, no en cantidad_positivos.
    ('16570000-0000-4000-8000-0000000000a5', '${C_BOX}', '${ALU1}', 0, 'EFECTIVO', 'CONFIRMADO', 'beca', '2026-12-15T15:00:00Z', '2026-12-15T15:00:00Z'),
    -- Fuera del período (antes y después).
    ('16570000-0000-4000-8000-0000000000a6', '${C_FUN}', '${ALU1}', 5555, 'EFECTIVO', 'CONFIRMADO', 'antes', '2024-12-31T12:00:00Z', '2024-12-31T12:00:00Z'),
    ('16570000-0000-4000-8000-0000000000a7', '${C_FUN}', '${ALU1}', 6666, 'EFECTIVO', 'CONFIRMADO', 'despues', '2027-01-01T12:00:00Z', '2027-01-01T12:00:00Z');
`;

const DESDE = "2025-01-01";
const HASTA = "2026-12-31";

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function agregado(sub: string, detalle: string | null = null): Promise<IngresosMensuales> {
  const r = await como<{ v: IngresosMensuales }>(
    sub,
    `SELECT public.kpi_ingresos_mensuales($1::date, $2::date, $3::date) AS v`,
    [DESDE, HASTA, detalle],
  );
  return r.rows[0]!.v;
}

function grupo(a: IngresosMensuales, mes: string, categoria: string) {
  return a.meses.find((m) => m.mes === mes && m.categoria === categoria);
}

/**
 * Lo que hacía el cliente: bajar los pagos visibles por RLS y mapearlos como `mapearCobrosDataset`
 * (actividad de la contratación o RUTINAS si es online; nombre del plan o "Membresía").
 */
async function pagosComoCliente(sub: string): Promise<PagoMensualInput[]> {
  const r = await como<{
    id: string;
    monto: string;
    monto_cobrado: string | null;
    confirmado_at: string | null;
    created_at: string;
    actividad: string | null;
    tipo_servicio: string | null;
    plan: string | null;
  }>(
    sub,
    `SELECT p.id, p.monto::text, p.monto_cobrado::text, p.confirmado_at::text, p.created_at::text,
            c.actividad::text, c.tipo_servicio::text, pm.nombre AS plan
     FROM public.pagos p
     LEFT JOIN public.contrataciones c ON c.id = p.contratacion_id
     LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
     WHERE p.estado = 'CONFIRMADO'
     ORDER BY p.created_at DESC, p.id DESC`,
  );
  return r.rows.map((p) => ({
    id: p.id,
    monto: Number(p.monto),
    montoCobrado: Number(p.monto_cobrado ?? p.monto),
    fechaPago: new Date(p.confirmado_at ?? p.created_at).toISOString(),
    actividad: p.actividad ?? (p.tipo_servicio === "ASESORIA_ONLINE" ? "RUTINAS" : null),
    servicioNombre: p.plan ?? "Membresía",
    tipoServicio: p.tipo_servicio ?? "PRESENCIAL",
  }));
}

describe("OPT-12 · kpi_ingresos_mensuales (agregado de ingresos con RLS)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 60_000);

  it("la migración es idempotente y la función es SECURITY INVOKER, STABLE, search_path vacío y sin anon", async () => {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    const r = await db.query<{ prosecdef: boolean; provolatile: string; proconfig: string[] | null }>(
      `SELECT prosecdef, provolatile, proconfig FROM pg_proc
       WHERE oid = 'public.kpi_ingresos_mensuales(date, date, date)'::regprocedure`,
    );
    expect(r.rows[0]).toEqual({ prosecdef: false, provolatile: "s", proconfig: ['search_path=""'] });
    await expect(
      db.transaction(async (tx) => {
        await tx.query(`SET LOCAL ROLE anon`);
        return tx.query(`SELECT public.kpi_ingresos_mensuales('${DESDE}', '${HASTA}')`);
      }),
    ).rejects.toThrow(/permission denied/);
  });

  it("un pago del 30/11 23:59:59 AR cae en noviembre y uno del 01/12 00:00:00 AR en diciembre", async () => {
    const a = await agregado(STAFF1);
    // Noviembre 2026 FUNCIONAL: el mensual (g = 22, 2026-11-10) + el borde de las 23:59:59.
    expect(grupo(a, "2026-11-01", "FUNCIONAL")).toMatchObject({ total: 20022 + 777, cantidad: 2 });
    // Diciembre FUNCIONAL: el borde de las 00:00:00 + el CONFIRMADO sin confirmado_at; el RECHAZADO no.
    expect(grupo(a, "2026-12-01", "FUNCIONAL")).toMatchObject({ total: 888 + 333, cantidad: 2 });
  });

  it("el monto 0 cuenta en `cantidad` y no en `cantidad_positivos`; fuera del período no entra nada", async () => {
    const a = await agregado(ADMIN);
    expect(grupo(a, "2026-12-01", "BOXEO")).toMatchObject({ total: 0, cantidad: 1, cantidad_positivos: 0 });
    expect(a.meses.some((m) => m.mes < DESDE || m.mes > HASTA)).toBe(false);
  });

  it("categoriza como el cliente: plan con BOX → BOXEO, actividad FUNCIONAL, online → RUTINAS", async () => {
    const a = await agregado(STAFF1);
    expect(grupo(a, "2025-01-01", "BOXEO")?.total).toBe(30000);
    expect(grupo(a, "2025-01-01", "FUNCIONAL")?.total).toBe(20000);
    expect(grupo(a, "2025-01-01", "RUTINAS")?.total).toBe(15000);
  });

  it("aplica la RLS: el entrenador con acceso ve solo sus alumnos; sin acceso financiero, nada", async () => {
    const s1 = await agregado(STAFF1);
    const totalS1 = s1.meses.reduce((t, m) => t + m.total, 0);
    const esperado = await db.query<{ t: string }>(
      `SELECT sum(monto)::text AS t FROM public.pagos
       WHERE alumno_id = '${ALU1}' AND estado = 'CONFIRMADO' AND created_at >= '2025-01-01T03:00:00Z'
         AND created_at < '2027-01-01T03:00:00Z'`,
    );
    expect(totalS1).toBe(Number(esperado.rows[0]!.t));

    const s2 = await agregado(STAFF2, "2026-12-14");
    expect(s2).toMatchObject({ meses: [], dias: [], anio_ultimo_pago: null });

    const admin = await agregado(ADMIN);
    expect(admin.meses.reduce((t, m) => t + m.total, 0)).toBeGreaterThan(totalS1);
  });

  it("detalle por día desde el lunes pedido; sin parámetro no hay días", async () => {
    const sinDetalle = await agregado(STAFF1);
    expect(sinDetalle.dias).toEqual([]);
    const conDetalle = await agregado(STAFF1, "2026-12-14");
    expect(conDetalle.dias).toEqual([
      { dia: "2026-12-14", total: 333, cantidad: 1 },
      { dia: "2026-12-15", total: 0, cantidad: 1 },
    ]);
  });

  it("equivalencia: el gráfico desde los grupos coincide al centavo con calcularKpiAnualIngresos sobre todos los pagos", async () => {
    for (const sub of [STAFF1, ADMIN]) {
      const a = await agregado(sub);
      const pagos = (await pagosComoCliente(sub)).filter((p) => {
        const d = new Date(p.fechaPago);
        return d >= new Date("2025-01-01T03:00:00Z") && d < new Date("2027-01-01T03:00:00Z");
      });
      for (const anio of [2025, 2026]) {
        for (const filtro of ["TODAS", "FUNCIONAL", "BOXEO", "RUTINAS"] as const) {
          const esperado = calcularKpiAnualIngresos(pagos, anio, filtro);
          const obtenido = calcularKpiAnualIngresos(gruposIngresoComoPagos(a.meses), anio, filtro);
          expect(obtenido.totalAnual).toBe(esperado.totalAnual);
          expect(obtenido.desagregadoAnual).toEqual(esperado.desagregadoAnual);
          expect(obtenido.meses.map((m) => [m.ingresos, m.cantidadPagos, m.desagregado])).toEqual(
            esperado.meses.map((m) => [m.ingresos, m.cantidadPagos, m.desagregado]),
          );
        }
      }
      // Año del gráfico: el del pago creado más recientemente.
      expect(a.anio_ultimo_pago).toBe(calcularKpiAnualIngresos(pagos).anio);
    }
  });
});
