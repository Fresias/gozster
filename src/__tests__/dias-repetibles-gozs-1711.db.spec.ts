import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { exportarSnapshot, restaurarSnapshot, verificarRestauracion } from "../../scripts/backup-restore-gozs.mjs";

// GOZS-1711: dias_rutina.repetible sobrevive a cada función que lista las columnas del día una por una.
const uid = (n: number) => `17110000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH = uid(1);
const ALUMNO = uid(2);
const EJ = uid(11);

type Dia = { id: string; nombre: string; repetible: boolean };
type Arbol = { plan: { id: string; updated_at: string }; dias: Dia[]; plantilla?: Arbol };

let db: PGlite;

const como = <T>(sub: string, sql: string, params: unknown[] = []) =>
  db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });

const ejercicios = [{ ejercicio_id: EJ, series: 3, repeticiones: "10" }];
const guardar = async (payload: object, plantilla: object | null = null) =>
  (await como<{ r: Arbol }>(COACH, `SELECT public.guardar_rutina_con_arbol($1::jsonb, $2::jsonb) AS r`, [
    JSON.stringify(payload), plantilla && JSON.stringify(plantilla),
  ]))[0]!.r;
const marcas = async (planId: string) =>
  (await db.query<Dia>(`SELECT id, nombre, repetible FROM public.dias_rutina WHERE plan_id = $1 ORDER BY orden`, [planId])).rows
    .map((d) => [d.nombre, d.repetible]);
const nueva = () =>
  guardar({
    alumno_id: ALUMNO,
    nombre: `Rutina ${Math.random()}`,
    dias: [
      { nombre: "Día 1", repetible: false, ejercicios },
      { nombre: "Core", repetible: true, ejercicios },
    ],
  });
const ESPERADO = [["Día 1", false], ["Core", true]];

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c1711@t'), ('${ALUMNO}', 'a1711@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'c1711@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'a1711@t', 'Alumno', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ}', 'Plancha 1711');
  `);
}, 120_000);

describe("GOZS-1711 · migración", () => {
  it("es idempotente y los días existentes quedan en false", async () => {
    const r = await guardar({ alumno_id: ALUMNO, nombre: "Sin campo", dias: [{ nombre: "A", ejercicios }] });
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, "20261231255000_dias_repetibles.sql"), "utf-8"));
    expect(await marcas(r.plan.id)).toEqual([["A", false]]);
  });
});

describe("GOZS-1711 · guardar_rutina_con_arbol (trampa)", () => {
  it("guarda la marca y la devuelve", async () => {
    const r = await nueva();
    expect(r.dias.map((d) => [d.nombre, d.repetible])).toEqual(ESPERADO);
    expect(await marcas(r.plan.id)).toEqual(ESPERADO);
  });

  it("GIVEN una app vieja que no manda `repetible` WHEN guarda en sitio THEN se conserva la marca", async () => {
    const r = await nueva();
    const g = await guardar({
      plan_id: r.plan.id,
      nombre: "Desde la app vieja",
      dias: [{ id: r.dias[1]!.id, nombre: "Core bis", ejercicios }, { id: r.dias[0]!.id, nombre: "Día 1", ejercicios }],
    });
    expect(g.dias.map((d) => [d.nombre, d.repetible])).toEqual([["Core bis", true], ["Día 1", false]]);
  });

  it("un valor que no es booleano se trata como ausente; `false` sí desmarca", async () => {
    const r = await nueva();
    const dias = (repetible: unknown) => [{ id: r.dias[1]!.id, nombre: "Core", repetible, ejercicios }];
    expect((await guardar({ plan_id: r.plan.id, nombre: "n", dias: dias(null) })).dias[0]!.repetible).toBe(true);
    expect((await guardar({ plan_id: r.plan.id, nombre: "n", dias: dias("si") })).dias[0]!.repetible).toBe(true);
    expect((await guardar({ plan_id: r.plan.id, nombre: "n", dias: dias(false) })).dias[0]!.repetible).toBe(false);
  });

  it("cambiar la marca sube updated_at del día y del plan, y al alumno le llega por delta de sync_alumno", async () => {
    const r = await nueva();
    await db.query(`UPDATE public.planes_entrenamiento SET estado = 'INACTIVO' WHERE alumno_id = $1 AND id <> $2`, [ALUMNO, r.plan.id]);
    await db.query(`UPDATE public.planes_entrenamiento SET estado = 'ACTIVO' WHERE id = $1`, [r.plan.id]);
    type Sync = { plan: { version: string; sinCambios?: boolean; dias?: Dia[] } };
    const sync = async (version: string | null) =>
      (await como<{ r: Sync }>(ALUMNO, `SELECT public.sync_alumno($1::jsonb) AS r`, [JSON.stringify({ plan: version })]))[0]!.r.plan;
    const tiempos = async () =>
      (await db.query<{ d: string; p: string }>(
        `SELECT d.updated_at::text AS d, p.updated_at::text AS p FROM public.dias_rutina d
         JOIN public.planes_entrenamiento p ON p.id = d.plan_id WHERE d.id = $1`, [r.dias[0]!.id])).rows[0]!;

    const antes = await sync(null);
    expect((await sync(antes.version)).sinCambios).toBe(true);
    const t0 = await tiempos();
    await guardar({
      plan_id: r.plan.id, nombre: "n",
      dias: r.dias.map((d) => ({ id: d.id, nombre: d.nombre, repetible: true, ejercicios })),
    });
    const t1 = await tiempos();
    expect(t1.d > t0.d).toBe(true);
    expect(t1.p > t0.p).toBe(true);
    const despues = await sync(antes.version);
    expect(despues.sinCambios).toBeUndefined();
    expect(despues.dias!.map((d) => d.repetible)).toEqual([true, true]);
  });

  it("la plantilla que copia los días de origen (sin `dias` en el payload) la conserva", async () => {
    const r = await guardar(
      { alumno_id: ALUMNO, nombre: "Con plantilla", dias: [{ nombre: "Día 1", ejercicios }, { nombre: "Core", repetible: true, ejercicios }] },
      { nombre: "Plantilla 1711" },
    );
    expect(r.plantilla!.dias.map((d) => [d.nombre, d.repetible])).toEqual(ESPERADO);
  });
});

describe("GOZS-1711 · clonar, asignar, copiar día y ficha (trampa)", () => {
  it("clonar_plan_entrenamiento y asignar_rutina_a_alumno conservan la marca", async () => {
    const r = await nueva();
    const [c] = await como<{ id: string }>(COACH, `SELECT public.clonar_plan_entrenamiento($1, 'Clon') AS id`, [r.plan.id]);
    expect(await marcas(c!.id)).toEqual(ESPERADO);
    await como(COACH, `SELECT public.asignar_rutina_a_alumno($1, $2, 'Asignada 1711')`, [r.plan.id, ALUMNO]);
    const asignada = await db.query<{ id: string }>(`SELECT id FROM public.planes_entrenamiento WHERE nombre = 'Asignada 1711'`);
    expect(await marcas(asignada.rows[0]!.id)).toEqual(ESPERADO);
  });

  // GOZS-1906: el nombre es opcional; NULL, vacío o solo espacios toman el nombre de la rutina origen.
  it.each([[null], [""], ["   "]])("asignar_rutina_a_alumno con nombre %j usa el nombre de la rutina origen", async (nombre) => {
    const r = await nueva();
    const plan = (id: string) => db.query<{ nombre: string; alumno_id: string }>(
      `SELECT nombre, alumno_id FROM public.planes_entrenamiento WHERE id = $1`, [id]).then((q) => q.rows[0]!);
    const origen = await plan(r.plan.id);
    const [a] = await como<{ id: string }>(COACH, `SELECT public.asignar_rutina_a_alumno($1, $2, $3) AS id`, [r.plan.id, ALUMNO, nombre]);
    expect(origen.nombre).toMatch(/^Rutina /);
    expect(await plan(a!.id)).toEqual({ nombre: origen.nombre, alumno_id: ALUMNO });
  });

  it("copiar_dia_a_rutina no borra la marca de los otros días y lleva la del copiado", async () => {
    const r = await nueva();
    const copiar = async (dia: object) =>
      (await como<{ r: Arbol }>(COACH, `SELECT public.copiar_dia_a_rutina($1, $2::jsonb) AS r`, [r.plan.id, JSON.stringify(dia)]))[0]!.r;
    await copiar({ nombre: "Movilidad", repetible: true, ejercicios });
    const final = await copiar({ nombre: "Día 2", ejercicios });
    const esperado = [...ESPERADO, ["Movilidad", true], ["Día 2", false]];
    expect(final.dias.map((d) => [d.nombre, d.repetible])).toEqual(esperado);
    expect(await marcas(r.plan.id)).toEqual(esperado);
  });

  it("ficha_alumno la devuelve", async () => {
    const r = await nueva();
    const [f] = await como<{ r: { rutinas: { dias: (Dia & { plan_id: string })[] } } }>(COACH, `SELECT public.ficha_alumno($1) AS r`, [ALUMNO]);
    expect(f!.r.rutinas.dias.filter((d) => d.plan_id === r.plan.id).map((d) => d.repetible)).toEqual([false, true]);
  });
});

describe("GOZS-1711 · respaldo", () => {
  it("un respaldo anterior a la columna se restaura con repetible = false; uno nuevo conserva la marca", async () => {
    const r = await nueva();
    const filas = (await db.query<{ f: Record<string, unknown> }>(
      `SELECT to_jsonb(d) AS f FROM public.dias_rutina d WHERE plan_id = $1 ORDER BY orden`, [r.plan.id])).rows.map((x) => x.f);
    const { repetible: _r, ...viejo } = filas[1]!;
    const delRespaldo = [{ ...viejo, id: uid(101), orden: 101 }, { ...filas[1]!, id: uid(102), orden: 102 }];
    // Multi-org: el respaldo valida que la org de cada fila esté en el mismo snapshot.
    const orgs = (await db.query<{ f: Record<string, unknown> }>(
      `SELECT to_jsonb(o) AS f FROM public.organizaciones o WHERE id = $1`, [filas[1]!.organizacion_id])).rows.map((x) => x.f);
    const snapshot = await exportarSnapshot({
      leerTabla: async (t: string) =>
        (t === "dias_rutina"
          ? delRespaldo
          : t === "planes_entrenamiento"
            ? [{ id: r.plan.id }]
            : t === "organizaciones"
              ? orgs
              : []) as never,
    });
    await restaurarSnapshot(
      {
        restaurarFilas: async (tabla: string, lote: unknown[]) => {
          if (tabla !== "dias_rutina") return 0;
          return db.transaction(async (tx) => {
            await tx.query(`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true)`);
            return (await tx.query<{ n: number }>(`SELECT public.restaurar_filas_respaldo($1, $2::jsonb) AS n`, [tabla, JSON.stringify(lote)])).rows[0]!.n;
          });
        },
      },
      snapshot,
    );
    const restauradas = await db.query<{ repetible: boolean }>(`SELECT repetible FROM public.dias_rutina WHERE id IN ($1, $2) ORDER BY orden`, [uid(101), uid(102)]);
    expect(restauradas.rows.map((x) => x.repetible)).toEqual([false, true]);

    // La verificación posterior tampoco marca diferencia por la columna que el respaldo no conocía.
    const soloDias = { ...snapshot, tablas: { dias_rutina: snapshot.tablas.dias_rutina } } as typeof snapshot;
    const leido = await verificarRestauracion(
      {
        leerTabla: async () =>
          (await db.query<{ f: never }>(`SELECT to_jsonb(d) AS f FROM public.dias_rutina d`)).rows.map((x) => x.f),
      },
      soloDias,
    );
    expect(leido.errores).toEqual([]);
  });
});
