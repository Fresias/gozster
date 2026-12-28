import { beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

/**
 * Un precio con fecha futura quedaba en el historial y no llegaba nunca al plan ni a los alumnos.
 * Regla de Gabriel (24/12/2026): quien paga la lista pasa al precio nuevo; quien paga otro monto cambia en la misma
 * proporción (redondeado a $100); una beca de $0 sigue en $0.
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
  ["a2", "POR_VENCER", 16000, COACH, false], // descuento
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
const ORIGINALES = { a1: 25000, a2: 16000, a3: 0, a4: 25000, a5: 25000, a6: 25000 };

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

  it("en la fecha sube el plan y quienes lo tienen, con el descuento en proporción; quien está en pausa o de baja vuelve al precio de ese momento", async () => {
    await cargar(27500, 3);
    expect(await correr(2)).toEqual({ planes: 0, contrataciones: 0 });
    expect([await plan(), await aranceles()]).toEqual([25000, ORIGINALES]);

    expect(await correr(3)).toEqual({ planes: 1, contrataciones: 5 });
    expect(await plan()).toBe(27500);
    expect(await aranceles()).toEqual({ a1: 27500, a2: 17600, a3: 0, a4: 27500, a5: 27500, a6: 27500 });
    // Las cuotas ya generadas no cambian.
    expect(await filas(`SELECT 1 FROM public.cobros WHERE monto <> 25000`)).toEqual([]);
  });

  it("TRAMPA · repetir no pisa un arancel especial puesto después del aumento", async () => {
    await cargar(27500, 3);
    await correr(3);
    await db.query(`UPDATE public.contrataciones SET precio_pactado = 12000 WHERE id = $1`, [id("a1")]);
    expect(await correr(4)).toEqual({ planes: 0, contrataciones: 0 });
    expect((await aranceles()).a1).toBe(12000);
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

  it("TRAMPA · dos aumentos: ni se saltean ni se aplican dos veces, corra o no el proceso todos los días", async () => {
    await cargar(27500, 3);
    await cargar(30000, 6);
    expect((await correr(9)).planes).toBe(2);
    expect(await plan()).toBe(30000);
    const juntos = await aranceles();
    expect(juntos).toMatchObject({ a1: 30000, a2: 19200, a3: 0 }); // 16.000 a 17.600 a 19.200
    expect(await correr(9)).toEqual({ planes: 0, contrataciones: 0 });
    expect(await aranceles()).toEqual(juntos);
  });

  it.each([
    ["primero la fecha lejana y después se adelanta", [6, 3]],
    ["primero la fecha cercana", [3, 6]],
  ] as const)("TRAMPA · el mismo precio cargado en dos fechas sube una sola vez (%s)", async (_caso, dias) => {
    for (const d of dias) await cargar(30000, d);
    expect(await correr(3)).toEqual({ planes: 1, contrataciones: 5 });
    const subidos = await aranceles();
    expect(subidos).toEqual({ a1: 30000, a2: 19200, a3: 0, a4: 30000, a5: 30000, a6: 30000 });

    // La segunda fecha llega con el plan ya en ese precio: no hay nada que subir.
    expect(await correr(6)).toEqual({ planes: 1, contrataciones: 0 });
    expect([await plan(), await aranceles()]).toEqual([30000, subidos]);
  });

  it("cancelar un precio programado: no se aplica, deja registro y la fecha queda libre", async () => {
    const programado = await cargar(30000, 3);
    // GOZS-1768: programar y cancelar precios es del head coach (rol espejo ADMIN).
    await como(ADMIN, `SELECT public.cancelar_precio_programado($1)`, [programado]);

    expect(await filas(`SELECT 1 FROM public.planes_membresia_precios WHERE id = $1`, [programado])).toEqual([]);
    expect(await filas(`SELECT 1 FROM public.planes_precios_aplicacion WHERE precio_id = $1`, [programado])).toEqual([]);
    expect(await correr(3)).toEqual({ planes: 0, contrataciones: 0 });
    expect([await plan(), await aranceles()]).toEqual([25000, ORIGINALES]);
    expect(
      await filas<{ motivo: string; usuario_id: string }>(
        `SELECT motivo, usuario_id FROM public.auditoria_cambios WHERE entidad = 'planes_membresia' AND entidad_id = $1`,
        [PLAN],
      ),
    ).toEqual([{ motivo: expect.stringMatching(/Se canceló el precio de \$30000 programado para el .+ «Funcional prueba»/), usuario_id: ADMIN }]);

    // La misma fecha se puede volver a usar, y ese precio sí se aplica.
    await cargar(27500, 3);
    expect((await correr(3)).planes).toBe(1);
    expect(await plan()).toBe(27500);
  });

  it("TRAMPA · cancelar no abre el historial: sin permiso, ya aplicado o por DELETE directo se rechaza", async () => {
    const programado = await cargar(30000, 3);
    await expect(como(OTRO, `SELECT public.cancelar_precio_programado($1)`, [programado])).rejects.toThrow(/No tenés permiso/);
    // GOZS-1768: el coach con finanzas habilitadas solo lee.
    await expect(como(COACH, `SELECT public.cancelar_precio_programado($1)`, [programado])).rejects.toThrow(/No tenés permiso/);
    await expect(como(id("a1"), `SELECT public.cancelar_precio_programado($1)`, [programado])).rejects.toThrow(/No tenés permiso/);
    await expect(como(COACH, `DELETE FROM public.planes_membresia_precios WHERE id = $1`, [programado])).rejects.toThrow();
    await expect(db.query(`DELETE FROM public.planes_membresia_precios WHERE id = $1`, [programado])).rejects.toThrow(/inmutable/);
    await expect(db.query(`UPDATE public.planes_membresia_precios SET precio = 1 WHERE id = $1`, [programado])).rejects.toThrow(/inmutable/);

    await correr(3);
    await expect(como(ADMIN, `SELECT public.cancelar_precio_programado($1)`, [programado])).rejects.toThrow(/ya se aplicó/);
    await expect(como(ADMIN, `SELECT public.cancelar_precio_programado($1)`, [id("99")])).rejects.toThrow(/ya no está programado/);
    expect(await plan()).toBe(30000);
  });

  it("TRAMPA · un plan con alumnos que pagan no pasa a $0; uno sin alumnos que pagan, sí", async () => {
    await expect(cargar(0, 3)).rejects.toThrow(/quedan todos becados/);
    expect(await filas(`SELECT 1 FROM public.planes_precios_aplicacion`)).toEqual([]);

    // Con todos becados no hay nadie a quien dejar en $0 sin vuelta atrás.
    await db.query(`UPDATE public.contrataciones SET precio_pactado = 0`);
    await cargar(0, 3);
    expect((await correr(3)).planes).toBe(1);
    expect(await plan()).toBe(0);
  });

  it("confirmar tarde un precio viejo no pisa uno posterior ya aplicado", async () => {
    const viejo = await cargar(40000, 1);
    await db.query(`DELETE FROM public.planes_precios_aplicacion`);
    await cargar(27500, 3);
    await correr(3);
    await db.query(`SELECT public.programar_precio_plan($1)`, [viejo]);
    expect(await correr(4)).toEqual({ planes: 0, contrataciones: 0 });
    expect(await plan()).toBe(27500);
  });

  it("si el precio baja, no le sube a nadie; y corregir un aumento devuelve los descuentos", async () => {
    await cargar(50000, 3);
    await correr(3);
    expect(await aranceles()).toMatchObject({ a1: 50000, a2: 32000, a3: 0 });
    await cargar(25000, 4);
    await correr(4);
    expect(await aranceles()).toEqual(ORIGINALES);
  });

  it.each([
    [25000, 25000, 27500, 27500],
    [16000, 20000, 25000, 20000], // el ejemplo de Gabriel
    [16040, 20000, 20010, 16040], // el redondeo daría 16.000: un aumento no le baja a nadie
    [0, 25000, 27500, 0],
    [16000, 0, 27500, null],
    [null, 25000, 27500, null],
  ])("arancel %s con lista de %s a %s: %s", async (arancel, anterior, nuevo, esperado) => {
    const [r] = await filas<{ r: string | null }>(`SELECT private.arancel_nuevo($1::numeric, $2::numeric, $3::numeric) AS r`, [arancel, anterior, nuevo]);
    expect(r!.r === null ? null : Number(r!.r)).toBe(esperado);
  });

  it("un plan que era gratis no cambia aranceles, y la vista previa lo marca", async () => {
    await db.query(`UPDATE public.planes_membresia SET precio = 0 WHERE id = $1`, [PLAN]);
    const [v] = await como<{ r: any }>(ADMIN, `SELECT public.impacto_precio_plan($1, 27500, ${HOY} + 3) AS r`, [PLAN]);
    expect(v!.r.cambian).toBe(0);
    expect(v!.r.especiales.filter((e: any) => !e.calculado).map((e: any) => e.alumno)).toEqual(["Persona a2", "Persona a1", "Persona a5"]);
    await cargar(27500, 3);
    expect(await correr(3)).toEqual({ planes: 1, contrataciones: 0 });
    expect(await aranceles()).toEqual(ORIGINALES);
  });

  it("TRAMPA · la contratación vieja de quien ya cambió de plan no se toca", async () => {
    await db.query(
      `INSERT INTO public.contrataciones (alumno_id, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado, actividad)
       VALUES ($1, 5, ${HOY}, ${HOY} + 30, 'VIGENTE', 18000, 'BOXEO')`,
      [id("a6")],
    );
    await cargar(27500, 3);
    expect((await correr(3)).contrataciones).toBe(4);
    expect((await aranceles()).a6).toBe(25000);
  });

  it("sin arancel pactado se parte de su última cuota", async () => {
    await db.query(`UPDATE public.contrataciones SET precio_pactado = NULL WHERE id = $1`, [id("a1")]);
    await cargar(27500, 3);
    await correr(3);
    expect((await aranceles()).a1).toBe(27500);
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
      ["a2", 16000, 17600, ADMIN],
      ["a4", 25000, 27500, ADMIN],
      ["a5", 25000, 27500, ADMIN],
      ["a6", 25000, 27500, ADMIN],
    ]);
  });

  it.each([["un aumento", []], ["con otro aumento programado antes", [26300]]] as const)(
    "la vista previa da lo mismo que después aplica la base: %s",
    async (_n, previos) => {
      for (const [i, p] of previos.entries()) await cargar(p, 1 + i);
      const [v] = await como<{ r: any }>(ADMIN, `SELECT public.impacto_precio_plan($1, 28100, ${HOY} + 5) AS r`, [PLAN]);
      const antes = await aranceles();
      await cargar(28100, 5);
      await correr(5);
      const despues = await aranceles();
      expect(v!.r.cambian + v!.r.inactivos).toBe(Object.keys(antes).filter((k) => antes[k] !== despues[k]).length);
      expect(v!.r.especiales.length).toBe(2);
      for (const e of v!.r.especiales) {
        const k = e.alumno.slice(-2);
        expect([Number(e.arancel), Number(e.nuevo)]).toEqual([antes[k], despues[k]]);
        // La cuenta que se muestra llega al mismo número, paso por paso; la beca no tiene cuenta.
        expect(e.cuenta).toHaveLength(k === "a3" ? 0 : previos.length + 1);
        if (e.cuenta.length > 0) expect([Number(e.cuenta[0].arancel), Number(e.cuenta.at(-1).queda)]).toEqual([antes[k], despues[k]]);
        for (const c of e.cuenta) expect(Number(c.exacto)).toBeCloseTo((c.arancel * c.lista_despues) / c.lista_antes, 1);
      }
    },
  );

  // GOZS-1768: antes el entrenador con permiso veía la vista previa (ajenos sin nombre). Ahora la vista previa
  // es parte de cambiar el precio, que es del head coach; el coach con finanzas en solo lectura no la ve.
  it("el coach con finanzas en solo lectura no ve la vista previa de un cambio de precio", async () => {
    await expect(como(COACH, `SELECT public.impacto_precio_plan($1, 27500, ${HOY} + 3)`, [PLAN])).rejects.toThrow("No tenés permiso");
  });

  it("permisos: sin acceso financiero no ve aranceles, y nadie desde la app aplica ni confirma precios", async () => {
    await expect(como(OTRO, `SELECT public.impacto_precio_plan($1, 27500, CURRENT_DATE)`, [PLAN])).rejects.toThrow("No tenés permiso");
    await expect(como(ADMIN, `SELECT public.aplicar_precios_vigentes()`)).rejects.toThrow(/permission denied/);
    await expect(como(ADMIN, `SELECT public.programar_precio_plan($1)`, [PLAN])).rejects.toThrow(/permission denied/);
    await expect(como(ADMIN, `DELETE FROM public.planes_precios_aplicacion`)).rejects.toThrow(/permission denied/);
    expect(await como(OTRO, `SELECT 1 FROM public.planes_precios_aplicacion`)).toEqual([]);
  });

  it("el head coach carga un precio y queda programado; el coach con permiso financiero no puede", async () => {
    await expect(
      como(COACH, `INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde) VALUES ($1, 27500, ${HOY} + 3)`, [PLAN]),
    ).rejects.toThrow(/row-level security/);
    await como(ADMIN, `INSERT INTO public.planes_membresia_precios (plan_membresia_id, precio, vigente_desde) VALUES ($1, 27500, ${HOY} + 3)`, [PLAN]);
    expect((await correr(3)).planes).toBe(1);
  });
});
