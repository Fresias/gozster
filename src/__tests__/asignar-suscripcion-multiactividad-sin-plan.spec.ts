import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { asignarSuscripcionYCobro } from "@/services/cobros-service";

const MIGRACION = "20261209040000_asignar_suscripcion_multiactividad_sin_plan.sql";

const COACH = "00000000-0000-0000-0000-00000000c0a1";
const COACH_AJENO = "00000000-0000-0000-0000-00000000c0b1";
const ALUMNO = "00000000-0000-0000-0000-00000000a1a1";
const ALUMNO_SIN_MONTO = "00000000-0000-0000-0000-00000000a1a2";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}', 'coach-multi@test.local'),
    ('${COACH_AJENO}', 'coach-ajeno-multi@test.local'),
    ('${ALUMNO}', 'alumno-multi@test.local'),
    ('${ALUMNO_SIN_MONTO}', 'alumno-sin-monto@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH}', 'coach-multi@test.local', 'Coach Multi', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${COACH_AJENO}', 'coach-ajeno-multi@test.local', 'Coach Ajeno', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALUMNO}', 'alumno-multi@test.local', 'Alumno Multi', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALUMNO_SIN_MONTO}', 'alumno-sin-monto@test.local', 'Alumno Sin Monto', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo,
    rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia;

  -- Paso 2 del alta: el modal ya guardó las actividades antes de la RPC.
  INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
    ('${ALUMNO}', 'FUNCIONAL', 2, false),
    ('${ALUMNO}', 'RUTINAS', NULL, true);
`;

let db: PGlite;

/** Cliente mínimo cuya `rpc` ejecuta la función en PGlite como el usuario dado. */
function clienteComo(sub: string) {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      const nombres = Object.keys(args);
      const sql = `SELECT * FROM public.${fn}(${nombres
        .map((n, i) => `${n} => $${i + 1}`)
        .join(", ")})`;
      try {
        const res = await db.transaction(async (tx: Transaction) => {
          await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
            JSON.stringify({ sub, role: "authenticated" }),
          ]);
          await tx.query("SET LOCAL ROLE authenticated");
          return tx.query(sql, Object.values(args));
        });
        return { data: res.rows, error: null };
      } catch (e) {
        const err = e as { message: string; code?: string };
        return { data: null, error: { message: err.message, code: err.code } };
      }
    },
  } as any;
}

describe("Alta multiactividad sin plan: asignar_suscripcion_y_cobro persiste contratación y cobro inicial", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: reaplicar la migración no cambia nada ni falla.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    await db.exec(SEED);
  }, 60_000);

  it("GIVEN Funcional + Rutinas Online sin plan, $50.000 Pendiente WHEN el coach da de alta THEN la RPC responde y persiste contratación y cobro PENDIENTE", async () => {
    const res = await asignarSuscripcionYCobro(
      {
        alumnoId: ALUMNO,
        planId: null,
        actividad: null,
        monto: 50000,
        pagado: false,
        medioPago: "TRANSFERENCIA",
        esAdicional: false,
        concepto: "Funcional + Rutinas Online",
        nota: null,
        vecesPorSemana: 2,
        paseLibre: true,
      },
      clienteComo(COACH),
    );

    expect(res.estado_cobro).toBe("PENDIENTE");
    expect(Number(res.monto)).toBe(50000);
    expect(res.concepto).toBe("Funcional + Rutinas Online");
    expect(res.pago_id).toBeNull();

    const cobro = await db.query<{ estado: string; monto: string; contratacion_id: string; alumno_id: string }>(
      "SELECT estado, monto, contratacion_id, alumno_id FROM public.cobros WHERE id = $1",
      [res.cobro_id],
    );
    expect(cobro.rows).toHaveLength(1);
    expect(cobro.rows[0]!.estado).toBe("PENDIENTE");
    expect(Number(cobro.rows[0]!.monto)).toBe(50000);
    expect(cobro.rows[0]!.alumno_id).toBe(ALUMNO);
    expect(cobro.rows[0]!.contratacion_id).toBe(res.contratacion_id);

    const contratacion = await db.query<{
      estado: string;
      tipo_servicio: string;
      actividad: string | null;
      plan_membresia_id: string | null;
      precio_pactado: string;
    }>(
      "SELECT estado, tipo_servicio, actividad, plan_membresia_id, precio_pactado FROM public.contrataciones WHERE id = $1",
      [res.contratacion_id],
    );
    expect(contratacion.rows[0]).toMatchObject({
      estado: "VIGENTE",
      tipo_servicio: "PRESENCIAL",
      actividad: null,
      plan_membresia_id: null,
    });
    expect(Number(contratacion.rows[0]!.precio_pactado)).toBe(50000);

    // Las actividades que guardó el modal quedan intactas.
    const actividades = await db.query<{ actividad: string; veces_por_semana: number | null; pase_libre: boolean }>(
      "SELECT actividad, veces_por_semana, pase_libre FROM public.alumno_actividades WHERE alumno_id = $1 ORDER BY actividad",
      [ALUMNO],
    );
    expect(actividades.rows).toEqual([
      { actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false },
      { actividad: "RUTINAS", veces_por_semana: null, pase_libre: true },
    ]);
  });

  it("sin plan, actividad ni monto sigue rechazando con 22023 y no deja contratación", async () => {
    await expect(
      asignarSuscripcionYCobro(
        { alumnoId: ALUMNO_SIN_MONTO, planId: null, actividad: null, monto: null, esAdicional: false },
        clienteComo(COACH),
      ),
    ).rejects.toThrow(/Indicá un plan o una actividad/);

    const contrataciones = await db.query("SELECT 1 FROM public.contrataciones WHERE alumno_id = $1", [
      ALUMNO_SIN_MONTO,
    ]);
    expect(contrataciones.rows).toHaveLength(0);
  });

  it("un coach ajeno no puede usar el camino sin plan (42501)", async () => {
    await expect(
      asignarSuscripcionYCobro(
        { alumnoId: ALUMNO, planId: null, actividad: null, monto: 50000, esAdicional: false },
        clienteComo(COACH_AJENO),
      ),
    ).rejects.toThrow(/No autorizado/);
  });
});
