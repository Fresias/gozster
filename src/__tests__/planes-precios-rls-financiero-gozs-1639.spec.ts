import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1639: crear un plan y cambiarle el precio siguen la misma regla que puedeVerFinanzas
// (ADMIN, o ENTRENADOR con acceso_financiero). Mismo SQL que actualizarPlanMembresia /
// crearPlanMembresia (planes-membresia-service.ts), sobre la base con todas las migraciones.

const ADMIN = "00000000-0000-0000-0000-0000000016ad";
const FIN = "00000000-0000-0000-0000-00000016c0f1";
const SIN_FIN = "00000000-0000-0000-0000-00000016c0f0";
const ALUMNO = "00000000-0000-0000-0000-0000000016a1";
const PLAN = "20000000-0000-0000-0000-000000001639";

const HOY_AR = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
const MANANA = `(${HOY_AR} + 1)`;
const enDias = (n: number) => `(${HOY_AR} + ${n})`;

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

/** Lo que hace modificarPlan con un precio nuevo: fila en el historial + update del plan. */
async function cambiarPrecio(sub: string, precio: number, dias: number) {
  await como(sub, `INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde) VALUES ($1, $2, ${enDias(dias)})`, [PLAN, precio]);
  await como(sub, `UPDATE public.planes_membresia SET notas = 'precio nuevo' WHERE id = $1`, [PLAN]);
}

/** "Recargar": lo que lee el próximo arranque, sin rol de la sesión que escribió. */
async function precioEn(dias: number): Promise<number> {
  const r = await db.query<{ p: number }>(
    `SELECT public.precio_vigente($1, ${enDias(dias)})::float8 AS p`,
    [PLAN],
  );
  return r.rows[0]!.p;
}

describe("GOZS-1639 · escritura de planes y precios según acceso financiero (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${ADMIN}','adm1639@t'),('${FIN}','fin1639@t'),('${SIN_FIN}','sin1639@t'),('${ALUMNO}','al1639@t');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, acceso_financiero) VALUES
        ('${ADMIN}','adm1639@t','Admin','ADMIN','ACTIVA',false),
        ('${FIN}','fin1639@t','Coach con finanzas','ENTRENADOR','ACTIVA',true),
        ('${SIN_FIN}','sin1639@t','Coach sin finanzas','ENTRENADOR','ACTIVA',false),
        ('${ALUMNO}','al1639@t','Alumno','ALUMNO','ACTIVA',false)
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, acceso_financiero = EXCLUDED.acceso_financiero;
      INSERT INTO public.planes_membresia (id, nombre, cantidad_actividades, duracion_meses, precio)
        VALUES ('${PLAN}','Funcional x2 1639',1,1,20000);
    `);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it("GIVEN un ADMIN WHEN cambia el precio con vigencia futura y recarga THEN queda guardado", async () => {
    await cambiarPrecio(ADMIN, 21000, 1);
    expect(await precioEn(1)).toBe(21000);
  });

  // TRAMPA: sobre develop 4f7172b este INSERT falla con
  // «new row violates row-level security policy for table "planes_membresia_precios"».
  // GOZS-1768: escribir planes y precios es del head coach (rol espejo ADMIN); el ENTRENADOR con acceso
  // financiero solo lee y pasa al bloque de rechazos de abajo.
  it("GIVEN el head coach WHEN cambia el precio con vigencia futura y recarga THEN queda guardado", async () => {
    await cambiarPrecio(ADMIN, 22000, 2);
    expect(await precioEn(2)).toBe(22000);
    expect(await precioEn(1)).toBe(21000);
  });

  it("GIVEN el head coach WHEN crea un plan THEN nace con su precio inicial", async () => {
    const r = await como<{ id: string }>(
      ADMIN,
      `INSERT INTO public.planes_membresia (nombre, cantidad_actividades, duracion_meses, precio) VALUES ('Boxeo x3 1639', 1, 1, 30000) RETURNING id`,
    );
    const id = r.rows[0]!.id;
    const p = await db.query<{ p: number }>(`SELECT public.precio_vigente($1, ${MANANA})::float8 AS p`, [id]);
    expect(p.rows[0]!.p).toBe(30000);
  });

  it("GIVEN el head coach WHEN carga un precio con vigencia hoy THEN la vigencia futura lo sigue rechazando", async () => {
    await expect(
      como(ADMIN, `INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde) VALUES ($1, 1, (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date)`, [PLAN]),
    ).rejects.toThrow(/posterior a hoy/);
  });

  it("GIVEN un ENTRENADOR con acceso financiero WHEN intenta editar o borrar una fila del historial THEN sigue siendo append-only", async () => {
    await expect(
      como(FIN, `UPDATE public.planes_membresia_precios SET precio = 1 WHERE plan_membresia_id = $1`, [PLAN]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      como(FIN, `DELETE FROM public.planes_membresia_precios WHERE plan_membresia_id = $1`, [PLAN]),
    ).rejects.toThrow(/permission denied/);
  });

  for (const [quien, sub] of [
    ["un ENTRENADOR sin acceso financiero", SIN_FIN],
    ["un ENTRENADOR con acceso financiero (solo lectura, GOZS-1768)", FIN],
    ["un ALUMNO", ALUMNO],
  ] as const) {
    it(`GIVEN ${quien} WHEN intenta cargar un precio THEN RLS lo rechaza`, async () => {
      await expect(
        como(sub, `INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde) VALUES ($1, 99999, ${MANANA})`, [PLAN]),
      ).rejects.toThrow(/row-level security policy for table "planes_membresia_precios"/);
    });

    it(`GIVEN ${quien} WHEN intenta crear un plan THEN RLS lo rechaza`, async () => {
      await expect(
        como(sub, `INSERT INTO public.planes_membresia (nombre, cantidad_actividades, duracion_meses, precio) VALUES ('x', 1, 1, 1)`),
      ).rejects.toThrow(/row-level security policy for table "planes_membresia"/);
    });

    it(`GIVEN ${quien} WHEN intenta editar o borrar un plan THEN no cambia nada`, async () => {
      const upd = await como(sub, `UPDATE public.planes_membresia SET nombre = 'hackeado', activo = false WHERE id = $1`, [PLAN]);
      expect(upd.affectedRows ?? 0).toBe(0);
      const del = await como(sub, `DELETE FROM public.planes_membresia WHERE id = $1`, [PLAN]);
      expect(del.affectedRows ?? 0).toBe(0);
      const fila = await db.query<{ nombre: string; activo: boolean }>(
        `SELECT nombre, activo FROM public.planes_membresia WHERE id = $1`,
        [PLAN],
      );
      expect(fila.rows[0]).toEqual({ nombre: "Funcional x2 1639", activo: true });
    });
  }

  it("GIVEN cualquier autenticado WHEN lee planes y precios THEN la lectura no cambió", async () => {
    const r = await como<{ n: number }>(SIN_FIN, `SELECT count(*)::int AS n FROM public.planes_membresia_precios WHERE plan_membresia_id = $1`, [PLAN]);
    expect(r.rows[0]!.n).toBeGreaterThan(0);
  });
});
