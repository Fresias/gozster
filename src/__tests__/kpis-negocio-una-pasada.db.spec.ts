import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import {
  MIGRATIONS_DIR,
  STUBS,
  aplicarMigracion,
  crearDbMigrada,
  listarMigraciones,
} from "./helpers/pglite-migrada";

// GOZS-1644 (OPT-14): `obtener_kpis_negocio` lee `pagos` en una sola pasada y compara
// `confirmado_at` contra límites ya convertidos a instante (sin transformar la columna).
// Oráculo doble: (a) la definición anterior, cargada con otro nombre desde una base con las
// migraciones previas a OPT-14, debe dar la misma fila (16 columnas) en 12 rangos, 3 zonas de sesión
// y 4 roles; (b) los montos esperados se calculan acá, por día civil de Buenos Aires.
// Escenario trampa: un pago del último día del mes a las 23:30 AR es el día 1 a las 02:30 UTC.
// Una reescritura que compare contra medianoche UTC lo cambia de mes sin dar error.

const MIGRACION_OPT14 = "20261230170000_opt14_kpis_negocio_una_pasada.sql";

const uid = (n: number) => `16440000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ADMIN = uid(1);
const STAFF_FIN = uid(2); // entrenador con acceso financiero
const STAFF_SIN = uid(3); // entrenador sin acceso financiero
const ALUMNO = uid(4);
const C_PRESENCIAL = uid(10);
const C_ONLINE = uid(11);
const PLAN = uid(20);

type Pago = { ts: string; monto: number; online: boolean };

const pad = (n: number) => String(n).padStart(2, "0");
// Día civil de Buenos Aires (UTC-3 fijo) de un instante ISO en UTC.
const diaAR = (ts: string) => new Date(Date.parse(ts) - 3 * 3600_000).toISOString().slice(0, 10);
const mesDe = (dia: string) => dia.slice(0, 7);
const sumarMeses = (mes: string, n: number) => {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};

// Pagos CONFIRMADO en los instantes límite: cada cambio de mes de 2025-10 a 2027-02 y cada día 15,
// a las 02:59:59.999999Z (todavía el día anterior en AR), 03:00:00Z (ya el día nuevo) y, en los
// cambios de mes, 02:30:00Z (la trampa: 23:30 AR del último día del mes anterior).
const PAGOS: Pago[] = [];
{
  let i = 0;
  for (let mes = "2025-10"; mes <= "2027-02"; mes = sumarMeses(mes, 1)) {
    for (const [dia, horas] of [
      ["01", ["02:30:00", "02:59:59.999999", "03:00:00"]],
      ["15", ["02:59:59.999999", "03:00:00"]],
    ] as const) {
      for (const h of horas) {
        PAGOS.push({ ts: `${mes}-${dia}T${h}Z`, monto: 100 + i * 7, online: i % 3 === 0 });
        i++;
      }
    }
  }
}

const sql = (s: string) => `'${s}'`;
const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}','admin1644@t'),('${STAFF_FIN}','fin1644@t'),('${STAFF_SIN}','sin1644@t'),('${ALUMNO}','al1644@t');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, created_at, acceso_financiero) VALUES
    ('${ADMIN}','admin1644@t','Admin 1644','ADMIN','ACTIVA','2025-01-01T00:00:00Z',false),
    ('${STAFF_FIN}','fin1644@t','Coach fin 1644','ENTRENADOR','ACTIVA','2025-01-01T00:00:00Z',true),
    ('${STAFF_SIN}','sin1644@t','Coach sin 1644','ENTRENADOR','ACTIVA','2025-01-01T00:00:00Z',false),
    ('${ALUMNO}','al1644@t','Alumno 1644','ALUMNO','ACTIVA','2025-01-01T00:00:00Z',false)
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
    estado_membresia = EXCLUDED.estado_membresia, created_at = EXCLUDED.created_at,
    acceso_financiero = EXCLUDED.acceso_financiero;
  -- GOZS-1768: el coach cuenta solo a sus asignados. El único alumno del negocio es titular de STAFF_FIN y
  -- apoyo de STAFF_SIN, así los dos siguen viendo lo mismo que antes y el oráculo compara las 16 columnas.
  UPDATE public.perfiles SET profesor_asignado_id = '${STAFF_FIN}', profesor_apoyo_id = '${STAFF_SIN}' WHERE id = '${ALUMNO}';
  INSERT INTO public.planes_membresia (id, nombre, cantidad_actividades, duracion_meses, precio)
    VALUES ('${PLAN}','Mensual 1644',1,1,10000);
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, actividad) VALUES
    ('${C_PRESENCIAL}','${ALUMNO}','PRESENCIAL',1,'2025-09-01','2027-12-31','VIGENTE','${PLAN}','FUNCIONAL'),
    ('${C_ONLINE}','${ALUMNO}','ASESORIA_ONLINE',1,'2025-09-01','2027-12-31','VIGENTE',NULL,NULL);
  INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, confirmado_at) VALUES
    ${PAGOS.map(
      (p, i) =>
        `('${p.online ? C_ONLINE : C_PRESENCIAL}','${ALUMNO}',${p.monto},'TRANSFERENCIA','CONFIRMADO','k1644-${i}',${sql(p.ts)})`,
    ).join(",\n    ")},
    -- Confirmado sin fecha y rechazado dentro del rango: no suman en ninguna versión.
    ('${C_PRESENCIAL}','${ALUMNO}',77777,'EFECTIVO','CONFIRMADO','k1644-nulo',NULL),
    ('${C_PRESENCIAL}','${ALUMNO}',55555,'EFECTIVO','RECHAZADO','k1644-rech','2026-11-10T15:00:00Z');
`;

// 12 rangos: mes completo, medio mes, un día, primer y último día, cruce de mes, cruce de año,
// año completo, mes futuro, el mes en curso de la base de prueba y dos meses sueltos.
const RANGOS: [string, string][] = [
  ["2026-11-01", "2026-11-30"],
  ["2026-11-01", "2026-11-16"],
  ["2026-11-15", "2026-11-15"],
  ["2026-11-01", "2026-11-01"],
  ["2026-10-31", "2026-10-31"],
  ["2026-10-20", "2026-11-10"],
  ["2025-12-15", "2026-01-15"],
  ["2026-01-01", "2026-12-31"],
  ["2027-01-01", "2027-01-31"],
  ["2026-12-01", "2026-12-19"],
  ["2026-03-01", "2026-03-31"],
  ["2026-06-14", "2026-07-15"],
];
const ZONAS = ["UTC", "America/Argentina/Buenos_Aires", "Asia/Tokyo"];

type Fila = Record<string, unknown> & {
  ingresos: string | null;
  ingresos_6m: string[] | null;
  ingresos_periodo_anterior: string | null;
  ingresos_presencial: string | null;
  ingresos_online: string | null;
  cobranza_esperada: string | null;
};

let db: PGlite;

async function como<T>(
  sub: string,
  consulta: string,
  zona = "UTC",
  base: PGlite = db,
): Promise<T[]> {
  return base.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SELECT set_config('TimeZone', $1, true)`, [zona]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(consulta)).rows;
  });
}

const kpis = (fn: string, [d, h]: [string, string]) => `SELECT * FROM public.${fn}('${d}'::date, '${h}'::date)`;

/** Definición de `obtener_kpis_negocio` vigente justo antes de OPT-14, renombrada. */
async function definicionAnterior(): Promise<string> {
  const ref = await PGlite.create({ extensions: { pgcrypto } });
  await ref.exec(STUBS);
  for (const archivo of listarMigraciones().filter((f) => f < MIGRACION_OPT14)) {
    await aplicarMigracion(ref, fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
  }
  const def = (
    await ref.query<{ d: string }>(
      `SELECT pg_get_functiondef('public.obtener_kpis_negocio(date,date)'::regprocedure) AS d`,
    )
  ).rows[0]!.d;
  await ref.close();
  return def.replace(
    "CREATE OR REPLACE FUNCTION public.obtener_kpis_negocio(",
    "CREATE OR REPLACE FUNCTION public.obtener_kpis_negocio_pre_opt14(",
  );
}

async function instalarAnterior(base: PGlite, def: string) {
  await base.exec(def);
  await base.exec(`GRANT EXECUTE ON FUNCTION public.obtener_kpis_negocio_pre_opt14(date, date) TO authenticated`);
}

/** Lecturas de `public.pagos` (seq + idx) que hace una llamada. */
async function lecturasDePagos(sub: string, consulta: string, base: PGlite = db) {
  const leer = async () => {
    await base.query(`SELECT pg_stat_force_next_flush()`);
    await base.query(`SELECT pg_stat_clear_snapshot()`);
    const r = await base.query<{ n: string }>(
      `SELECT (coalesce(seq_scan, 0) + coalesce(idx_scan, 0))::text AS n FROM pg_stat_user_tables WHERE relid = 'public.pagos'::regclass`,
    );
    return Number(r.rows[0]!.n);
  };
  const antes = await leer();
  await como(sub, consulta, "UTC", base);
  return (await leer()) - antes;
}

let defAnterior: string;

beforeAll(async () => {
  [db, defAnterior] = await Promise.all([crearDbMigrada(), definicionAnterior()]);
  await db.exec(SEED);
  await instalarAnterior(db, defAnterior);
}, 300_000);

describe("GOZS-1644 · OPT-14 · obtener_kpis_negocio en una pasada (PGlite)", () => {
  it("la migración OPT-14 existe", () => {
    expect(listarMigraciones()).toContain(MIGRACION_OPT14);
  });

  it("GIVEN pagos en los instantes límite de mes AR WHEN se pide cada uno de los 12 rangos THEN ingresos, desglose, período anterior y serie de 6 meses suman por día civil de Buenos Aires", async () => {
    for (const rango of RANGOS) {
      const [d, h] = rango;
      const enRango = PAGOS.filter((p) => diaAR(p.ts) >= d && diaAR(p.ts) <= h);
      const suma = (ps: Pago[]) => ps.reduce((s, p) => s + p.monto, 0);
      const mesAnt = sumarMeses(mesDe(d), -1);
      const serie = [5, 4, 3, 2, 1, 0].map((n) => {
        const mes = sumarMeses(mesDe(h), -n);
        return suma(PAGOS.filter((p) => mesDe(diaAR(p.ts)) === mes));
      });
      const [k] = await como<Fila>(ADMIN, kpis("obtener_kpis_negocio", rango));
      const ctx = `rango ${d}..${h}`;
      expect(Number(k!.ingresos), ctx).toBe(suma(enRango));
      expect(Number(k!.ingresos_presencial), ctx).toBe(suma(enRango.filter((p) => !p.online)));
      expect(Number(k!.ingresos_online), ctx).toBe(suma(enRango.filter((p) => p.online)));
      expect(Number(k!.ingresos_periodo_anterior), ctx).toBe(suma(PAGOS.filter((p) => mesDe(diaAR(p.ts)) === mesAnt)));
      expect(k!.ingresos_6m!.map(Number), ctx).toEqual(serie);
    }
  });

  it("TRAMPA: el pago del 31/10 a las 23:30 AR (01/11 02:30 UTC) cuenta en octubre, no en noviembre", async () => {
    const trampa = PAGOS.find((p) => p.ts === "2026-11-01T02:30:00Z")!;
    const [oct] = await como<Fila>(ADMIN, kpis("obtener_kpis_negocio", ["2026-10-31", "2026-10-31"]));
    const [nov1] = await como<Fila>(ADMIN, kpis("obtener_kpis_negocio", ["2026-11-01", "2026-11-01"]));
    const ultimoDeOctubre = PAGOS.filter((p) => diaAR(p.ts) === "2026-10-31");
    expect(ultimoDeOctubre).toContain(trampa);
    expect(Number(oct!.ingresos)).toBe(ultimoDeOctubre.reduce((s, p) => s + p.monto, 0));
    expect(Number(nov1!.ingresos)).toBe(PAGOS.filter((p) => p.ts === "2026-11-01T03:00:00Z")[0]!.monto);
  });

  it("GIVEN un pago CONFIRMADO sin confirmado_at y uno RECHAZADO dentro del rango WHEN se calculan los KPIs THEN ninguno suma en ingresos", async () => {
    const [k] = await como<Fila>(ADMIN, kpis("obtener_kpis_negocio", ["2026-01-01", "2026-12-31"]));
    const confirmados = PAGOS.filter((p) => diaAR(p.ts) >= "2026-01-01" && diaAR(p.ts) <= "2026-12-31");
    expect(Number(k!.ingresos)).toBe(confirmados.reduce((s, p) => s + p.monto, 0));
  });

  it("GIVEN la definición anterior WHEN se comparan las 16 columnas en 12 rangos, 3 zonas de sesión y como admin, entrenador con y sin acceso financiero THEN coinciden fila por fila", async () => {
    let comparadas = 0;
    for (const sub of [ADMIN, STAFF_FIN, STAFF_SIN]) {
      for (const zona of ZONAS) {
        for (const rango of RANGOS) {
          const [nueva] = await como<Fila>(sub, kpis("obtener_kpis_negocio", rango), zona);
          const [vieja] = await como<Fila>(sub, kpis("obtener_kpis_negocio_pre_opt14", rango), zona);
          expect(Object.keys(nueva!)).toHaveLength(16);
          expect(nueva, `${sub} ${zona} ${rango.join("..")}`).toEqual(vieja);
          comparadas++;
        }
      }
    }
    expect(comparadas).toBe(3 * ZONAS.length * RANGOS.length);
  });

  it("GIVEN un entrenador sin acceso financiero WHEN llama THEN las columnas monetarias vuelven nulas; un alumno recibe 42501 en las dos versiones", async () => {
    const [k] = await como<Fila>(STAFF_SIN, kpis("obtener_kpis_negocio", RANGOS[0]!));
    expect(k!.ingresos).toBeNull();
    expect(k!.ingresos_6m).toBeNull();
    expect(k!.ingresos_periodo_anterior).toBeNull();
    expect(k!.ingresos_presencial).toBeNull();
    expect(k!.ingresos_online).toBeNull();
    expect(k!.cobranza_esperada).toBeNull();
    const [fin] = await como<Fila>(STAFF_FIN, kpis("obtener_kpis_negocio", RANGOS[0]!));
    expect(Number(fin!.ingresos)).toBeGreaterThan(0);

    for (const fn of ["obtener_kpis_negocio", "obtener_kpis_negocio_pre_opt14"]) {
      await expect(como(ALUMNO, kpis(fn, RANGOS[0]!))).rejects.toMatchObject({ code: "42501" });
    }
  });

  it("GIVEN una llamada como admin WHEN se cuentan las lecturas de public.pagos THEN hay 1 sola (antes eran varias)", async () => {
    expect(await lecturasDePagos(ADMIN, kpis("obtener_kpis_negocio", RANGOS[0]!))).toBe(1);
    expect(await lecturasDePagos(ADMIN, kpis("obtener_kpis_negocio_pre_opt14", RANGOS[0]!))).toBeGreaterThan(1);
  });
});

describe("GOZS-1644 · OPT-14 · índice por confirmado_at con volumen (PGlite)", () => {
  it("GIVEN 35.000 pagos de 10 años WHEN se pide un mes THEN la lectura de pagos usa idx_pagos_confirmado_at y da lo mismo que antes", async () => {
    const grande = await crearDbMigrada();
    try {
      await grande.exec(SEED);
      await instalarAnterior(grande, defAnterior);
      await grande.exec(`
        INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, estado, idempotency_key, confirmado_at)
        SELECT CASE WHEN g % 4 = 0 THEN '${C_ONLINE}'::uuid ELSE '${C_PRESENCIAL}'::uuid END, '${ALUMNO}', 100 + g % 900,
               'TRANSFERENCIA', CASE WHEN g % 10 = 0 THEN 'RECHAZADO' ELSE 'CONFIRMADO' END, 'v1644-' || g,
               timestamptz '2017-01-01 03:00:00Z' + (g * interval '9000 seconds')
        FROM generate_series(1, 35000) AS g;
        ANALYZE public.pagos;
      `);
      const usosIndice = async () => {
        await grande.query(`SELECT pg_stat_force_next_flush()`);
        await grande.query(`SELECT pg_stat_clear_snapshot()`);
        const r = await grande.query<{ n: string }>(
          `SELECT coalesce(idx_scan, 0)::text AS n FROM pg_stat_user_indexes WHERE indexrelname = 'idx_pagos_confirmado_at'`,
        );
        return Number(r.rows[0]!.n);
      };
      const rango: [string, string] = ["2026-11-01", "2026-11-30"];
      const antes = await usosIndice();
      const [nueva] = await como<Fila>(ADMIN, kpis("obtener_kpis_negocio", rango), "UTC", grande);
      expect(await usosIndice()).toBeGreaterThan(antes);
      const [vieja] = await como<Fila>(ADMIN, kpis("obtener_kpis_negocio_pre_opt14", rango), "UTC", grande);
      expect(nueva).toEqual(vieja);
    } finally {
      await grande.close();
    }
  }, 300_000);
});
