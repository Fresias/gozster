import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { asignarSuscripcionYCobro } from "@/services/cobros-service";

const NEW_MIGRATION = "20261209130000_asignar_suscripcion_multiactividad_sin_plan.sql";

const COACH_A = "00000000-0000-0000-0000-00000000c1a1";
const COACH_B = "00000000-0000-0000-0000-00000000c1b1";
const ALU_MULTI = "00000000-0000-0000-0000-00000000c1a2";
const ALU_ONLINE = "00000000-0000-0000-0000-00000000c1a3";
const ALU_SIN_ACT = "00000000-0000-0000-0000-00000000c1a4";

type Rol = "anon" | "authenticated" | "service_role";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH_A}', 'c1094a@test.local'),
    ('${COACH_B}', 'c1094b@test.local'),
    ('${ALU_MULTI}', 'a1094m@test.local'),
    ('${ALU_ONLINE}', 'a1094o@test.local'),
    ('${ALU_SIN_ACT}', 'a1094s@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH_A}', 'c1094a@test.local', 'Coach A', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${COACH_B}', 'c1094b@test.local', 'Coach B', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALU_MULTI}', 'a1094m@test.local', 'Alumno Multi', 'ALUMNO', '${COACH_A}', 'ACTIVA'),
    ('${ALU_ONLINE}', 'a1094o@test.local', 'Alumno Online', 'ALUMNO', '${COACH_A}', 'ACTIVA'),
    ('${ALU_SIN_ACT}', 'a1094s@test.local', 'Alumno Sin Act', 'ALUMNO', '${COACH_A}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;

  -- Paso 2 del alta: las actividades se guardan antes de la RPC de cobro.
  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
    ('${ALU_MULTI}', 'FUNCIONAL', NULL, true),
    ('${ALU_MULTI}', 'RUTINAS', NULL, true),
    ('${ALU_ONLINE}', 'RUTINAS', NULL, true);
`;

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

/** Cliente mínimo que ejecuta `client.rpc` contra PGlite como el coach indicado. */
function clientePglite(sub: string) {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      const keys = Object.keys(args);
      const sql = `SELECT * FROM public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
      try {
        const res = await como("authenticated", sub, sql, keys.map((k) => args[k]));
        return { data: res.rows, error: null };
      } catch (e) {
        const err = e as { message: string; code?: string };
        return { data: null, error: { message: err.message, code: err.code } };
      }
    },
  } as any;
}

/** Parámetros que envía el modal Alta de alumno con 2 actividades y sin plan. */
const paramsAltaMultiactividad = (alumnoId: string, concepto: string) => ({
  alumnoId,
  planId: null,
  actividad: null,
  monto: 50000,
  pagado: false,
  medioPago: "TRANSFERENCIA" as const,
  esAdicional: false,
  concepto,
  nota: null,
  vecesPorSemana: null,
  paseLibre: true,
});

describe("GOZS-1094 A1: asignar_suscripcion_y_cobro con varias actividades y sin plan", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: reaplicar no duplica ni falla.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
    await db.exec(SEED);
  }, 60_000);

  it("GIVEN Funcional + Rutinas Online, $50.000 Pendiente y sin plan WHEN el alta invoca la RPC THEN responde OK y persiste contratación y cobro inicial", async () => {
    const res = await asignarSuscripcionYCobro(
      paramsAltaMultiactividad(ALU_MULTI, "Funcional + Rutinas Online"),
      clientePglite(COACH_A),
    );

    expect(res.estado_cobro).toBe("PENDIENTE");
    expect(Number(res.monto)).toBe(50000);
    expect(res.concepto).toBe("Funcional + Rutinas Online");
    expect(res.pago_id).toBeNull();

    const contr = await db.query<{ estado: string; tipo_servicio: string; actividad: string | null; plan_membresia_id: string | null; precio_pactado: string }>(
      `SELECT estado, tipo_servicio, actividad, plan_membresia_id, precio_pactado
       FROM public.contrataciones WHERE id = $1`,
      [res.contratacion_id],
    );
    expect(contr.rows).toHaveLength(1);
    expect(contr.rows[0]).toMatchObject({
      estado: "VIGENTE",
      tipo_servicio: "PRESENCIAL",
      actividad: null,
      plan_membresia_id: null,
    });
    expect(Number(contr.rows[0]!.precio_pactado)).toBe(50000);

    const cobro = await db.query<{ alumno_id: string; contratacion_id: string; estado: string; monto: string }>(
      `SELECT alumno_id, contratacion_id, estado, monto FROM public.cobros WHERE id = $1`,
      [res.cobro_id],
    );
    expect(cobro.rows).toHaveLength(1);
    expect(cobro.rows[0]).toMatchObject({
      alumno_id: ALU_MULTI,
      contratacion_id: res.contratacion_id,
      estado: "PENDIENTE",
    });
    expect(Number(cobro.rows[0]!.monto)).toBe(50000);

    // No pisa las actividades guardadas en el alta.
    const acts = await db.query<{ actividad: string }>(
      `SELECT actividad FROM public.alumno_actividades WHERE alumno_id = $1 ORDER BY actividad`,
      [ALU_MULTI],
    );
    expect(acts.rows.map((r) => r.actividad)).toEqual(["FUNCIONAL", "RUTINAS"]);
  });

  it("usa ASESORIA_ONLINE cuando todas las actividades guardadas son online", async () => {
    const res = await asignarSuscripcionYCobro(
      paramsAltaMultiactividad(ALU_ONLINE, "Rutinas Online"),
      clientePglite(COACH_A),
    );
    const contr = await db.query<{ tipo_servicio: string }>(
      `SELECT tipo_servicio FROM public.contrataciones WHERE id = $1`,
      [res.contratacion_id],
    );
    expect(contr.rows[0]!.tipo_servicio).toBe("ASESORIA_ONLINE");
  });

  it("sigue rechazando (22023) sin plan, sin actividad y sin actividades guardadas", async () => {
    await expect(
      como(
        "authenticated",
        COACH_A,
        `SELECT * FROM public.asignar_suscripcion_y_cobro(
          p_alumno_id => '${ALU_SIN_ACT}'::uuid,
          p_monto => 50000
        )`,
      ),
    ).rejects.toMatchObject({ code: "22023" });

    const cobros = await db.query(`SELECT 1 FROM public.cobros WHERE alumno_id = $1`, [ALU_SIN_ACT]);
    expect(cobros.rows).toHaveLength(0);
  });

  it("sigue exigiendo monto cuando no hay plan (22023)", async () => {
    await expect(
      como(
        "authenticated",
        COACH_A,
        `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => '${ALU_ONLINE}'::uuid)`,
      ),
    ).rejects.toMatchObject({ code: "22023" });
  });

  it("conserva la autorización: coach ajeno y anon no pueden (42501)", async () => {
    await expect(
      asignarSuscripcionYCobro(paramsAltaMultiactividad(ALU_MULTI, "x"), clientePglite(COACH_B)),
    ).rejects.toThrow(/No autorizado/);

    await expect(
      como(
        "anon",
        null,
        `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => '${ALU_MULTI}'::uuid, p_monto => 1)`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
