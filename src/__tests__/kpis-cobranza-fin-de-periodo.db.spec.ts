import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// 20261231241000: «por cobrar» y lo facturado llegan hasta el fin del período pedido; altas, bajas, activos y
// alumnos al día, hasta hoy. Los rangos son relativos a hoy: no dependen del día del mes en que corre.

const id = (n: number) => `24100000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1);
const COACH = id(2);
const AL_DIA = id(10); // con rutina
const FUTURA = id(11); // debe una cuota que vence en 10 días
const ALTA_FUTURA = id(12); // su primera contratación empieza en 5 días
const BAJA_FUTURA = id(13); // baja con fecha dentro de 5 días
const DEUDOR = id(14); // vencida hace 3 días
const ALUMNOS = [AL_DIA, FUTURA, ALTA_FUTURA, BAJA_FUTURA, DEUDOR];
const HOY = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const contrato = (alumno: string) => alumno.replace("24100000", "24100001");

const SEED = `
  INSERT INTO auth.users (id, email) VALUES ${[ADMIN, COACH, ...ALUMNOS].map((u, i) => `('${u}','u${i}@241.test')`).join(",")};
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, fecha_baja, created_at, ultimo_entreno_at, profesor_asignado_id) VALUES
    ('${ADMIN}','u0@241.test','Admin','ADMIN','ACTIVA',NULL, now() - interval '90 days', NULL, NULL),
    ('${COACH}','u1@241.test','Coach','ENTRENADOR','ACTIVA',NULL, now() - interval '90 days', NULL, NULL),
    ${ALUMNOS.map(
      (u, i) =>
        `('${u}','u${i + 2}@241.test','Alumno ${i}','ALUMNO',${
          u === BAJA_FUTURA ? `'INACTIVA', now() + interval '5 days'` : `'ACTIVA', NULL`
        }, now() - interval '60 days', now(), '${COACH}')`,
    ).join(",\n    ")}
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, estado_membresia = EXCLUDED.estado_membresia, fecha_baja = EXCLUDED.fecha_baja,
    created_at = EXCLUDED.created_at, ultimo_entreno_at = EXCLUDED.ultimo_entreno_at, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, actividad) VALUES
    ${ALUMNOS.filter((u) => u !== BAJA_FUTURA)
      .map(
        (u) =>
          `('${contrato(u)}','${u}','PRESENCIAL',10,${HOY} ${u === ALTA_FUTURA ? "+ 5" : "- 50"},${HOY} + 60,'VIGENTE','FUNCIONAL')`,
      )
      .join(",\n    ")};
  DELETE FROM public.cobros WHERE alumno_id IN (${ALUMNOS.map((u) => `'${u}'`).join(",")});
  INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado) VALUES
    ('${contrato(FUTURA)}','${FUTURA}','2026-01-01',40000,${HOY} + 10,'PENDIENTE'),
    ('${contrato(FUTURA)}','${FUTURA}','2026-02-01',90000,${HOY} + 40,'PENDIENTE'),
    ('${contrato(DEUDOR)}','${DEUDOR}','2026-01-01',7000,${HOY} - 3,'PENDIENTE'),
    ('${contrato(AL_DIA)}','${AL_DIA}','2026-01-01',5000,${HOY} - 3,'PAGADO'),
    ('${contrato(ALTA_FUTURA)}','${ALTA_FUTURA}','2026-01-01',5000,${HOY} - 3,'PAGADO');
  INSERT INTO public.planes_entrenamiento (id, alumno_id, nombre, estado, tipo, profesor_id)
    VALUES ('${id(50)}','${AL_DIA}','Fuerza','ACTIVO','DE_ALUMNO','${COACH}');
`;

let db: PGlite;

async function como<T>(sub: string, sql: string): Promise<T> {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql)).rows[0]!;
  });
}
const kpis = async (dias: number) => {
  const fila = await como<Record<string, unknown>>(
    ADMIN,
    `SELECT * FROM public.obtener_kpis_negocio(${HOY} - 5, ${HOY} + ${dias})`,
  );
  return Object.fromEntries(Object.entries(fila).filter(([, v]) => !Array.isArray(v)).map(([k, v]) => [k, Number(v)])) as Record<string, number>;
};

describe("obtener_kpis_negocio: cobranza hasta el fin del período, personas hasta hoy", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 60_000);

  it("con el período hasta hoy, la cuota que vence en 10 días no cuenta", async () => {
    const k = await kpis(0);
    expect(k.cobranza_por_vencer_monto).toBe(0);
    expect(k.cobranza_vencida_monto).toBe(7000);
  });

  it("con el período hasta dentro de 20 días cuenta en por cobrar y en lo esperado; la de 40 días, no", async () => {
    const k = await kpis(20);
    expect(k.cobranza_por_vencer_monto).toBe(40000);
    expect(k.cobranza_vencida_monto).toBe(7000);
    expect(k.cobranza_pendiente_monto).toBe(47000);
    expect(k.cobranza_esperada).toBe(47000);
  });

  it("ESCENARIO TRAMPA: estirar el período no adelanta altas ni bajas, ni saca a nadie de los activos", async () => {
    const [hoy, estirado] = [await kpis(0), await kpis(20)];
    for (const clave of ["altas", "bajas", "activos_fin", "alumnos_al_dia", "alumnos_morosos", "cobranza_vencidas_cant"]) {
      expect(estirado[clave], clave).toBe(hoy[clave]);
    }
    expect(estirado.altas).toBe(0);
    expect(estirado.bajas).toBe(0);
    expect(estirado.activos_fin).toBe(5);
  });

  it("contar_alumnos informa cuántos activos no tienen rutina, también sin permiso de montos", async () => {
    const fila = await como<{ c: Record<string, number> }>(COACH, `SELECT public.contar_alumnos('{"pestana":"activos"}'::jsonb) AS c`);
    expect(fila.c.todos).toBe(5);
    expect(fila.c.sin_rutina).toBe(3);
    expect(fila.c.al_dia).toBe(0);
  });

  // Quien está PENDIENTE o VENCIDA sigue en el gimnasio: su deuda se cobra. INACTIVA y BAJA van aparte.
  it.each([
    ["ACTIVA", 1],
    ["PENDIENTE", 1],
    ["VENCIDA", 1],
    ["INACTIVA", 0],
    ["BAJA", 0],
  ])("la deuda de una membresía %s cuenta %i vez en montos, cuotas y morosos", async (estado, veces) => {
    const poner = (e: string) =>
      db.exec(`UPDATE public.perfiles SET estado_membresia = '${e}' WHERE id IN ('${DEUDOR}', '${FUTURA}')`);
    await poner(estado);
    try {
      const k = await kpis(20);
      expect(k.cobranza_vencida_monto).toBe(7000 * veces);
      expect(k.cobranza_por_vencer_monto).toBe(40000 * veces);
      expect(k.cobranza_esperada).toBe(47000 * veces);
      expect(k.cobranza_vencidas_cant).toBe(veces);
      expect(k.alumnos_morosos).toBe(veces);
    } finally {
      await poner("ACTIVA");
    }
  });
});
