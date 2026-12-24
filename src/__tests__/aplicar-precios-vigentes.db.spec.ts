import { beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

/**
 * Un precio con fecha futura quedaba en el historial y no llegaba nunca al plan ni a los alumnos.
 * Regla de Gabriel (24/12/2026): cuando sube, pasa a todos los que tienen el plan, también becas y descuentos.
 */
const ARCHIVO = "20261231242000_aplicar_precios_vigentes.sql";
const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const ADMIN = id("ad");
const COACH = id("c0");
const OTRO = id("c1");
const PLAN = id("f1");
const HOY = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;

/** [clave, estado, arancel, entrenador, debe una cuota] */
const CONTRATOS = [
  ["a1", "VIGENTE", 25000, COACH, false],
  ["a2", "POR_VENCER", 20000, COACH, false], // descuento
  ["a3", "VIGENTE", 0, OTRO, false], // beca, de otro entrenador
  ["a4", "EN_PAUSA", 25000, COACH, false],
  ["a5", "VENCIDA", 25000, COACH, true], // paga tarde
  ["a6", "VENCIDA", 25000, COACH, false], // baja
] as const;

let db: PGlite;
const filas = async <T,>(sql: string, params: unknown[] = []) => (await db.query<T>(sql, params)).rows;
const correr = async (dias: number) =>
  (await filas<{ r: { planes: number; contrataciones: number } }>(`SELECT public.aplicar_precios_vigentes(${HOY} + ${dias}) AS r`))[0]!.r;
const plan = async () => Number((await filas<{ precio: string }>(`SELECT precio FROM public.planes_membresia WHERE id = $1`, [PLAN]))[0]!.precio);
const aranceles = async () =>
  Object.fromEntries((await filas<{ id: string; p: string }>(`SELECT id, precio_pactado AS p FROM public.contrataciones`)).map((c) => [c.id.slice(-2), Number(c.p)]));
const cargar = async (precio: number, dias: number) =>
  (await filas<{ id: string }>(
    `INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde, creado_por) VALUES ($1, $2, ${HOY} + ${dias}, $3) RETURNING id`,
    [PLAN, precio, ADMIN],
  ))[0]!.id;
const como = <T,>(sub: string, sql: string, params: unknown[] = []) =>
  db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });
const ORIGINALES = { a1: 25000, a2: 20000, a3: 0, a4: 25000, a5: 25000, a6: 25000 };

describe("aplicar_precios_vigentes", () => {
  beforeEach(async () => {
    db = await crearDbMigrada();
    const perfil = (uid: string, rol: string, prof: string | null, fin: boolean) =>
      `INSERT INTO auth.users (id, email) VALUES ('${uid}', '${uid}@t');
       INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id, acceso_financiero)
       VALUES ('${uid}', '${uid}@t', 'Persona ${uid.slice(-2)}', '${rol}', 'ACTIVA', ${prof ? `'${prof}'` : "NULL"}, ${fin})
       ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
         profesor_asignado_id = EXCLUDED.profesor_asignado_id, acceso_financiero = EXCLUDED.acceso_financiero;`;
    await db.exec(
      perfil(ADMIN, "ADMIN", null, false) + perfil(COACH, "ENTRENADOR", null, true) + perfil(OTRO, "ENTRENADOR", null, false) +
        `INSERT INTO public.planes_membresia (id, nombre, precio, duracion_meses, cantidad_actividades) VALUES ('${PLAN}', 'Funcional prueba', 25000, 1, 1);`,
    );
    for (const [k, estado, arancel, prof, debe] of CONTRATOS) {
      await db.exec(perfil(id(k), "ALUMNO", prof, false));
      await db.query(
        `INSERT INTO public.contrataciones (id, alumno_id, plan_membresia_id, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado, actividad)
         VALUES ($1, $1, $2, 5, ${HOY} - 20, ${HOY} + 10, $3, $4, 'FUNCIONAL')`,
        [id(k), PLAN, estado, arancel],
      );
      await db.query(
        `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento, estado)
         VALUES ($1, $1, date_trunc('month', ${HOY} - 20)::date, 25000, ${HOY} - 20, $2)`,
        [id(k), debe ? "PENDIENTE" : "PAGADO"],
      );
    }
  }, 60_000);

  it("en la fecha sube el plan y a todos los que lo tienen, becas y descuentos incluidos; pausas y bajas no", async () => {
    await cargar(27500, 3);
    expect(await correr(2)).toEqual({ planes: 0, contrataciones: 0 });
    expect([await plan(), await aranceles()]).toEqual([25000, ORIGINALES]);

    expect(await correr(3)).toEqual({ planes: 1, contrataciones: 4 });
    expect(await plan()).toBe(27500);
    expect(await aranceles()).toEqual({ a1: 27500, a2: 27500, a3: 27500, a4: 25000, a5: 27500, a6: 25000 });
    // Las cuotas ya generadas no cambian.
    expect(await filas(`SELECT 1 FROM public.cobros WHERE monto <> 25000`)).toEqual([]);
  });

  it("TRAMPA · repetir no pisa un arancel especial puesto después del aumento", async () => {
    await cargar(27500, 3);
    await correr(3);
    await db.query(`UPDATE public.contrataciones SET precio_pactado = 0 WHERE id = $1`, [id("a3")]);
    expect(await correr(4)).toEqual({ planes: 0, contrataciones: 0 });
    expect((await aranceles()).a3).toBe(0);
  });

  it("TRAMPA · un precio anterior a la migración no se aplica hasta que se confirma", async () => {
    const viejo = await cargar(40000, 1);
    await db.query(`DELETE FROM public.planes_precios_aplicacion`); // Como si se hubiera cargado antes.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, ARCHIVO), "utf-8")); // idempotente
    expect(await correr(30)).toEqual({ planes: 0, contrataciones: 0 });
    expect([await plan(), await aranceles()]).toEqual([25000, ORIGINALES]);

    await db.query(`SELECT public.programar_precio_plan($1)`, [viejo]);
    expect((await correr(30)).planes).toBe(1);
    await expect(db.query(`SELECT public.programar_precio_plan($1)`, [viejo])).rejects.toThrow("ya estaba programado");
  });

  it("si el proceso no corrió unos días, aplica el último y omite el intermedio", async () => {
    await cargar(27500, 3);
    await cargar(30000, 6);
    expect((await correr(9)).planes).toBe(1);
    expect(await plan()).toBe(30000);
    expect((await filas<{ estado: string }>(`SELECT estado FROM public.planes_precios_aplicacion ORDER BY estado`)).map((x) => x.estado)).toEqual(["APLICADO", "OMITIDO"]);
  });

  it("TRAMPA · si el precio baja, no le sube a quien pagaba menos", async () => {
    await cargar(22000, 3);
    await correr(3);
    expect(await aranceles()).toEqual({ a1: 22000, a2: 20000, a3: 0, a4: 25000, a5: 22000, a6: 25000 });
  });

  it("deja registro por alumno del arancel anterior y el nuevo", async () => {
    const precioId = await cargar(27500, 3);
    await correr(3);
    const registro = await filas<{ k: string; antes: string; despues: string; quien: string }>(
      `SELECT right(entidad_id::text, 2) AS k, valores_anteriores->>'precio_pactado' AS antes, valores_nuevos->>'precio_pactado' AS despues, autorizado_por AS quien
         FROM public.auditoria_cambios WHERE valores_nuevos->>'precio_id' = $1 ORDER BY 1`,
      [precioId],
    );
    expect(registro.map((r) => [r.k, Number(r.antes), Number(r.despues), r.quien])).toEqual([
      ["a1", 25000, 27500, ADMIN],
      ["a2", 20000, 27500, ADMIN],
      ["a3", 0, 27500, ADMIN],
      ["a5", 25000, 27500, ADMIN],
    ]);
  });

  it("la vista previa dice lo mismo que después pasa, y nombra solo a los alumnos propios", async () => {
    const [admin] = await como<{ r: any }>(ADMIN, `SELECT public.impacto_precio_plan($1, 27500) AS r`, [PLAN]);
    expect(admin!.r).toMatchObject({ cambian: 4, de_otros: 0, en_pausa: 1 });
    expect(admin!.r.especiales).toEqual([{ alumno: "Persona a3", arancel: 0 }, { alumno: "Persona a2", arancel: 20000 }]);
    const [coach] = await como<{ r: any }>(COACH, `SELECT public.impacto_precio_plan($1, 27500) AS r`, [PLAN]);
    expect(coach!.r).toMatchObject({ cambian: 4, de_otros: 1, especiales_de_otros: 1 });
    expect(JSON.stringify(coach!.r)).not.toContain("Persona a3");
  });

  it("permisos: sin acceso financiero no ve aranceles, y nadie desde la app aplica ni confirma precios", async () => {
    await expect(como(OTRO, `SELECT public.impacto_precio_plan($1, 27500)`, [PLAN])).rejects.toThrow("No tenés permiso");
    await expect(como(ADMIN, `SELECT public.aplicar_precios_vigentes()`)).rejects.toThrow(/permission denied/);
    await expect(como(ADMIN, `SELECT public.programar_precio_plan($1)`, [PLAN])).rejects.toThrow(/permission denied/);
    await expect(como(ADMIN, `DELETE FROM public.planes_precios_aplicacion`)).rejects.toThrow(/permission denied/);
    expect(await como(OTRO, `SELECT 1 FROM public.planes_precios_aplicacion`)).toEqual([]);
  });

  it("un entrenador con permiso financiero carga un precio y queda programado", async () => {
    await como(COACH, `INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde) VALUES ($1, 27500, ${HOY} + 3)`, [PLAN]);
    expect((await correr(3)).planes).toBe(1);
  });
});
