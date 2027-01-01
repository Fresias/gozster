import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1374: baja administrativa reversible sobre la base migrada (PGlite).
// Trampa: un entrenador que no está vinculado al alumno no puede darlo de baja por la API.

const ADMIN = "00000000-0000-0000-0000-00000001374a";
const COACH_A = "00000000-0000-0000-0000-0000000137a1";
const COACH_B = "00000000-0000-0000-0000-0000000137b1";
const ALUMNO_A = "00000000-0000-0000-0000-0000000137a9";

const EJERCICIO = "13740000-0000-4000-8000-000000000001";
const PLAN = "13740000-0000-4000-8000-000000000010";
const DIA = "13740000-0000-4000-8000-000000000020";
const ER = "13740000-0000-4000-8000-000000000030";

const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;

const SEED = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${ADMIN}', 'admin@t1374', '{"rol":"ADMIN"}'),
    ('${COACH_A}', 'a@t1374', '{"rol":"ENTRENADOR"}'),
    ('${COACH_B}', 'b@t1374', '{"rol":"ENTRENADOR"}'),
    ('${ALUMNO_A}', 'alumno@t1374', '{"rol":"ALUMNO"}');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${ADMIN}', 'admin@t1374', 'Admin', 'ADMIN', 'ACTIVA', NULL),
    ('${COACH_A}', 'a@t1374', 'Coach A', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${COACH_B}', 'b@t1374', 'Coach B', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${ALUMNO_A}', 'alumno@t1374', 'Juan Pérez', 'ALUMNO', 'ACTIVA', '${COACH_A}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJERCICIO}', 'Sentadilla 1374');
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre) VALUES ('${PLAN}', '${COACH_A}', '${ALUMNO_A}', 'Plan Juan');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${DIA}', '${PLAN}', 'Día 1', 1);
  INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones)
    VALUES ('${ER}', '${DIA}', '${EJERCICIO}', 1, 3, '10');
`;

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

async function perfilAlumno() {
  const r = await db.query<{ estado_cuenta: string; estado_membresia: string; fecha_baja: string | null }>(
    `SELECT estado_cuenta, estado_membresia::text AS estado_membresia, fecha_baja FROM public.perfiles WHERE id = $1`,
    [ALUMNO_A],
  );
  return r.rows[0]!;
}

async function claimAlumno() {
  const r = await db.query<{ estado: string | null }>(
    `SELECT raw_app_meta_data ->> 'estado_cuenta' AS estado FROM auth.users WHERE id = $1`,
    [ALUMNO_A],
  );
  return r.rows[0]!.estado;
}

async function ejerciciosVisiblesParaAlumno() {
  const r = await como<{ id: string }>(ALUMNO_A, `SELECT id FROM public.ejercicios_en_rutina WHERE id = $1`, [ER]);
  return r.rows.length;
}

async function bajasDelMes() {
  const r = await como<{ bajas: string }>(
    ADMIN,
    // El mes del estudio (Buenos Aires), igual que la RPC: con la sesión en UTC, de 21 a 24 h ART del último día
    // date_trunc('month', now()) ya es el mes siguiente y la baja no entra en el rango (GOZS-1873).
    `SELECT bajas FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY_AR})::date, (date_trunc('month', ${HOY_AR}) + interval '1 month - 1 day')::date)`,
  );
  return Number(r.rows[0]!.bajas);
}

describe("GOZS-1374: baja administrativa reversible (RLS, KPI y acceso a la app)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  });

  it("trampa: otro entrenador no puede dar de baja al alumno por la API (RLS no toca la fila)", async () => {
    const r = await como<{ id: string }>(
      COACH_B,
      `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1 RETURNING id`,
      [ALUMNO_A],
    );
    expect(r.rows).toHaveLength(0);
    expect((await perfilAlumno()).estado_cuenta).toBe("ACTIVO");
  });

  it("trampa: el propio alumno tampoco puede reactivarse ni darse de baja (guard de campos)", async () => {
    await expect(
      como(ALUMNO_A, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [ALUMNO_A]),
    ).rejects.toThrow(/Solo el entrenador asignado/);
  });

  it("GOZS-1766 espejo: su coach asignado NO lo da de baja (ADR-008 §2.6, solo el head coach)", async () => {
    await expect(
      como(COACH_A, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [ALUMNO_A]),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await perfilAlumno()).toMatchObject({ estado_cuenta: "ACTIVO", fecha_baja: null });
    expect(await claimAlumno()).not.toBe("BAJA_ADMINISTRATIVA");
  });

  it("el head coach lo da de baja: sella fecha_baja, membresía BAJA, claim en el JWT y no borra el historial", async () => {
    expect(await ejerciciosVisiblesParaAlumno()).toBe(1);
    const bajasAntes = await bajasDelMes();

    const r = await como<{ id: string }>(
      ADMIN,
      `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1 RETURNING id`,
      [ALUMNO_A],
    );
    expect(r.rows).toHaveLength(1);

    const p = await perfilAlumno();
    expect(p.estado_cuenta).toBe("BAJA_ADMINISTRATIVA");
    expect(p.estado_membresia).toBe("BAJA");
    expect(p.fecha_baja).not.toBeNull();
    expect(await claimAlumno()).toBe("BAJA_ADMINISTRATIVA");

    // KPI de clientes perdidos del mes: la refleja sin cambios en la RPC.
    expect(await bajasDelMes()).toBe(bajasAntes + 1);

    // Sin acceso al plan desde la app; el historial sigue entero para el entrenador.
    expect(await ejerciciosVisiblesParaAlumno()).toBe(0);
    const delCoach = await como<{ id: string }>(COACH_A, `SELECT id FROM public.ejercicios_en_rutina WHERE id = $1`, [ER]);
    expect(delCoach.rows).toHaveLength(1);
    const planes = await db.query(`SELECT 1 FROM public.planes_entrenamiento WHERE id = $1`, [PLAN]);
    expect(planes.rows).toHaveLength(1);
  });

  it("GOZS-1766 espejo: su coach asignado NO lo reactiva", async () => {
    await expect(
      como(COACH_A, `UPDATE public.perfiles SET estado_cuenta = 'ACTIVO' WHERE id = $1`, [ALUMNO_A]),
    ).rejects.toMatchObject({ code: "42501" });
    expect((await perfilAlumno()).estado_cuenta).toBe("BAJA_ADMINISTRATIVA");
  });

  it("reactivar (head coach) vuelve a ACTIVO, limpia fecha_baja y devuelve el acceso al plan", async () => {
    const r = await como<{ id: string }>(
      ADMIN,
      `UPDATE public.perfiles SET estado_cuenta = 'ACTIVO' WHERE id = $1 RETURNING id`,
      [ALUMNO_A],
    );
    expect(r.rows).toHaveLength(1);

    const p = await perfilAlumno();
    expect(p.estado_cuenta).toBe("ACTIVO");
    expect(p.estado_membresia).toBe("ACTIVA");
    expect(p.fecha_baja).toBeNull();
    expect(await claimAlumno()).toBe("ACTIVO");
    expect(await ejerciciosVisiblesParaAlumno()).toBe(1);
  });

  it("un alumno INACTIVA que se da de baja y se reactiva sigue INACTIVA (el trigger no lo pisa)", async () => {
    await db.query(`UPDATE public.perfiles SET estado_membresia = 'INACTIVA' WHERE id = $1`, [ALUMNO_A]);
    await como(ADMIN, `UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA' WHERE id = $1`, [ALUMNO_A]);
    expect(await perfilAlumno()).toMatchObject({ estado_cuenta: "BAJA_ADMINISTRATIVA", estado_membresia: "INACTIVA" });
    await como(ADMIN, `UPDATE public.perfiles SET estado_cuenta = 'ACTIVO' WHERE id = $1`, [ALUMNO_A]);
    expect(await perfilAlumno()).toMatchObject({ estado_cuenta: "ACTIVO", estado_membresia: "INACTIVA", fecha_baja: null });
    await db.query(`UPDATE public.perfiles SET estado_membresia = 'ACTIVA' WHERE id = $1`, [ALUMNO_A]);
  });

  it("GOZS-1766 espejo: el coach asignado NO cambia el teléfono de su alumno", async () => {
    await expect(
      como(COACH_A, `UPDATE public.perfiles SET telefono = '111' WHERE id = $1`, [ALUMNO_A]),
    ).rejects.toMatchObject({ code: "42501" });
    const t = await db.query<{ telefono: string | null }>(`SELECT telefono FROM public.perfiles WHERE id = $1`, [ALUMNO_A]);
    expect(t.rows[0]!.telefono).not.toBe("111");
  });

  it("editar perfil: el head coach cambia el teléfono; un entrenador ajeno no", async () => {
    const ok = await como<{ id: string }>(
      ADMIN,
      `UPDATE public.perfiles SET telefono = '+54 9 11 5555-0000' WHERE id = $1 RETURNING id`,
      [ALUMNO_A],
    );
    expect(ok.rows).toHaveLength(1);
    const ajeno = await como<{ id: string }>(
      COACH_B,
      `UPDATE public.perfiles SET telefono = '000' WHERE id = $1 RETURNING id`,
      [ALUMNO_A],
    );
    expect(ajeno.rows).toHaveLength(0);
    const t = await db.query<{ telefono: string }>(`SELECT telefono FROM public.perfiles WHERE id = $1`, [ALUMNO_A]);
    expect(t.rows[0]!.telefono).toBe("+54 9 11 5555-0000");
  });
});
