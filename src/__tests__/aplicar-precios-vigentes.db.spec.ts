import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

/**
 * Un precio cargado con fecha futura quedaba en el historial y no llegaba nunca a `planes_membresia.precio`,
 * que es el que se ofrece al contratar. `aplicar_precios_vigentes` lo copia cuando llega su fecha.
 */
const ARCHIVO = "20261231242000_aplicar_precios_vigentes.sql";
const CON_CAMBIO = "00000000-0000-4000-8000-0000000000c1";
const SIN_CAMBIO = "00000000-0000-4000-8000-0000000000c2";
const ALUMNO = "00000000-0000-4000-8000-0000000000a1";
const CONTRATO = "00000000-0000-4000-8000-0000000000d1";

let db: PGlite;
const uno = async <T,>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows[0]!;
const precio = async (id: string) => Number((await uno<{ precio: string }>(`SELECT precio FROM public.planes_membresia WHERE id = $1`, [id])).precio);
const correr = async (dias: number) =>
  (await uno<{ n: number }>(
    `SELECT public.aplicar_precios_vigentes((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + $1::int) AS n`,
    [dias],
  )).n;

describe("aplicar_precios_vigentes", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, ARCHIVO), "utf-8")); // idempotente
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ('${ALUMNO}', 'a@test.local');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia) VALUES ('${ALUMNO}', 'a@test.local', 'Alumno', 'ALUMNO', 'ACTIVA')
        ON CONFLICT (id) DO NOTHING;
      INSERT INTO public.planes_membresia (id, nombre, precio, duracion_meses, cantidad_actividades) VALUES
        ('${CON_CAMBIO}', 'Funcional prueba', 25000, 1, 1), ('${SIN_CAMBIO}', 'Boxeo prueba', 18000, 1, 1);
      INSERT INTO public.contrataciones (id, alumno_id, plan_membresia_id, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado, actividad)
        VALUES ('${CONTRATO}', '${ALUMNO}', '${CON_CAMBIO}', 5, CURRENT_DATE, CURRENT_DATE + 30, 'VIGENTE', 25000, 'FUNCIONAL');
      INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde) VALUES
        ('${CON_CAMBIO}', 27500, (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + 3),
        ('${CON_CAMBIO}', 30000, (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + 10);`);
  }, 60_000);

  it("antes de la fecha no cambia nada", async () => {
    expect(await correr(2)).toBe(0);
    expect(await precio(CON_CAMBIO)).toBe(25000);
  });

  it("en la fecha copia el precio al plan, y repetir no hace nada", async () => {
    expect(await correr(3)).toBe(1);
    expect(await precio(CON_CAMBIO)).toBe(27500);
    expect(await correr(3)).toBe(0);
  });

  it("si el proceso no corrió unos días, toma el vigente y no uno intermedio", async () => {
    expect(await correr(15)).toBe(1);
    expect(await precio(CON_CAMBIO)).toBe(30000);
  });

  it("TRAMPA · no cambia el arancel de quien ya tiene el plan", async () => {
    const c = await uno<{ precio_pactado: string }>(`SELECT precio_pactado FROM public.contrataciones WHERE id = $1`, [CONTRATO]);
    expect(Number(c.precio_pactado)).toBe(25000);
  });

  it("TRAMPA · un plan sin cambios programados conserva su precio aunque difiera del historial inicial", async () => {
    await db.query(`UPDATE public.planes_membresia SET precio = 19000 WHERE id = $1`, [SIN_CAMBIO]);
    expect(await correr(15)).toBe(0);
    expect(await precio(SIN_CAMBIO)).toBe(19000);
  });

  it("solo la corre el proceso programado: un usuario de la app no puede", async () => {
    const r = await uno<{ auth: boolean; anon: boolean; srv: boolean }>(
      `SELECT has_function_privilege('authenticated', f, 'EXECUTE') AS auth, has_function_privilege('anon', f, 'EXECUTE') AS anon,
              has_function_privilege('service_role', f, 'EXECUTE') AS srv
         FROM (SELECT 'public.aplicar_precios_vigentes(date)'::regprocedure::oid AS f) x`,
    );
    expect(r).toEqual({ auth: false, anon: false, srv: true });
  });
});
