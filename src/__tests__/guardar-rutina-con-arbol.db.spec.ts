import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// OPT-07 (GOZS-1655): guardar_rutina_con_arbol y copiar_dia_a_rutina devuelven el plan con su árbol en el
// mismo viaje. El árbol tiene que ser el mismo que el front leería después con fetchArbolRutinas.

const uid = (n: number) => `16551000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH = uid(1);
const COACH_AJENO = uid(2);
const ALUMNO = uid(3);
const EJ_A = uid(11);
const EJ_B = uid(12);

const DIAS_COLS = "id, plan_id, nombre, orden, repetible";
const EER_COLS =
  "er.id, er.dia_id, er.ejercicio_id, er.orden, er.series, er.repeticiones, er.descanso_segundos, er.descanso_max_segundos, er.rpe_objetivo, er.notas, er.es_superserie, er.grupo_superserie, er.tempo, er.force_rpe_required, er.tempo_activo, er.tipo_serie, er.tipo_medicion, er.tiempo_objetivo_segundos, er.es_unilateral";

type Fila = Record<string, unknown>;
type PlanConArbol = { plan: Fila; dias: Fila[]; ejercicios_en_rutina: Fila[] };
type Guardada = PlanConArbol & {
  otros_planes: { id: string; estado: string; fecha_fin: string | null; updated_at: string }[];
  plantilla?: PlanConArbol | null;
  plantilla_error?: { code: string; message: string };
};

let db: PGlite;

async function como<T>(sub: string, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "OK";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

const ej = (o: Record<string, unknown> = {}) => ({
  ejercicio_id: EJ_A, series: 3, repeticiones: "10", descanso_segundos: 90, ...o,
});

const guardar = async (payload: object, plantilla?: object, sub = COACH) =>
  (await como<{ r: Guardada }>(sub, `SELECT public.guardar_rutina_con_arbol($1::jsonb, $2::jsonb) AS r`, [
    JSON.stringify(payload),
    plantilla ? JSON.stringify(plantilla) : null,
  ]))[0]!.r;

const copiar = async (destino: string, dia: object, version: string | null = null, sub = COACH) =>
  (await como<{ r: PlanConArbol }>(sub, `SELECT public.copiar_dia_a_rutina($1, $2::jsonb, $3::timestamptz) AS r`, [
    destino,
    JSON.stringify(dia),
    version,
  ]))[0]!.r;

/** Lo que el front lee hoy por PostgREST (con la RLS del coach) después de guardar: select('*') + árbol. */
async function leidoPorElFront(planId: string): Promise<PlanConArbol> {
  const [plan] = await como<{ p: Fila }>(COACH, `SELECT to_jsonb(p) AS p FROM public.planes_entrenamiento p WHERE id = $1`, [planId]);
  const dias = await como<{ d: Fila }>(
    COACH,
    `SELECT to_jsonb(x) AS d FROM (SELECT ${DIAS_COLS} FROM public.dias_rutina WHERE plan_id = $1 ORDER BY orden) x`,
    [planId],
  );
  const eer = await como<{ e: Fila }>(
    COACH,
    `SELECT to_jsonb(x) AS e FROM (SELECT ${EER_COLS} FROM public.ejercicios_en_rutina er
       JOIN public.dias_rutina d ON d.id = er.dia_id WHERE d.plan_id = $1 ORDER BY d.orden, er.orden) x`,
    [planId],
  );
  return { plan: plan!.p, dias: dias.map((r) => r.d), ejercicios_en_rutina: eer.map((r) => r.e) };
}

const soloArbol = (r: PlanConArbol): PlanConArbol => ({ plan: r.plan, dias: r.dias, ejercicios_en_rutina: r.ejercicios_en_rutina });

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c16551@t'), ('${COACH_AJENO}', 'c26551@t'), ('${ALUMNO}', 'a16551@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
      ('${COACH}', 'c16551@t', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${COACH_AJENO}', 'c26551@t', 'Coach ajeno', 'ENTRENADOR', NULL, 'ACTIVA'),
      ('${ALUMNO}', 'a16551@t', 'Alumno', 'ALUMNO', '${COACH}', 'ACTIVA')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
      estado_membresia = EXCLUDED.estado_membresia;
    INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJ_A}', 'Sentadilla 1655'), ('${EJ_B}', 'Remo 1655');
  `);
}, 120_000);

describe("OPT-07 · guardar_rutina_con_arbol (PGlite)", () => {
  it("GIVEN un guardado WHEN vuelve la respuesta THEN el plan y el árbol son, fila por fila, los que el front leería después", async () => {
    const r = await guardar({
      alumno_id: ALUMNO,
      nombre: "Fuerza 1655",
      dias: [
        { nombre: "Día 1", ejercicios: [ej(), ej({ ejercicio_id: EJ_B, es_superserie: true, grupo_superserie: 1 }), ej({ es_superserie: true, grupo_superserie: 1 })] },
        { nombre: "Día 2", ejercicios: [ej({ ejercicio_id: EJ_B, rpe_objetivo: 8 })] },
      ],
    });
    const planId = r.plan.id as string;
    expect(soloArbol(r)).toEqual(await leidoPorElFront(planId));
    expect(r.dias).toHaveLength(2);
    expect(r.ejercicios_en_rutina).toHaveLength(4);
    expect(r.otros_planes).toEqual([]);
    expect(r).not.toHaveProperty("plantilla");

    // Guardado en sitio con la versión devuelta: misma forma, sin otros planes tocados.
    const enSitio = await guardar({
      plan_id: planId,
      version: r.plan.updated_at,
      nombre: "Fuerza 1655 v2",
      dias: [{ id: r.dias[0]!.id, nombre: "Día 1", ejercicios: [ej()] }],
    });
    expect(enSitio.plan.nombre).toBe("Fuerza 1655 v2");
    expect(enSitio.dias.map((d) => d.id)).toEqual([r.dias[0]!.id]);
    expect(soloArbol(enSitio)).toEqual(await leidoPorElFront(planId));
    expect(enSitio.otros_planes).toEqual([]);
  });

  it("una versión nueva de un plan ACTIVO trae en otros_planes la anterior archivada", async () => {
    const base = await guardar({ alumno_id: ALUMNO, nombre: "Base 1655", dias: [{ nombre: "D1", ejercicios: [ej()] }] });
    await db.query(`UPDATE public.planes_entrenamiento SET estado = 'INACTIVO' WHERE alumno_id = $1 AND id <> $2`, [ALUMNO, base.plan.id]);
    await db.query(`UPDATE public.planes_entrenamiento SET estado = 'ACTIVO', fecha_fin = NULL WHERE id = $1`, [base.plan.id]);
    const r = await guardar({
      plan_id: base.plan.id,
      como_nueva: true,
      alumno_id: ALUMNO,
      nombre: "Base 1655 v2",
      dias: [{ nombre: "D1", ejercicios: [ej()] }],
    });
    expect(r.plan.id).not.toBe(base.plan.id);
    expect(r.plan.estado).toBe("ACTIVO");
    expect(r.otros_planes).toHaveLength(1);
    expect(r.otros_planes[0]).toMatchObject({ id: base.plan.id, estado: "INACTIVO" });
    expect(r.otros_planes[0]!.fecha_fin).not.toBeNull();
  });

  it("con p_plantilla devuelve además la plantilla clonada del plan recién guardado", async () => {
    const r = await guardar(
      { alumno_id: ALUMNO, nombre: "Con plantilla 1655", dias: [{ nombre: "D1", ejercicios: [ej()] }, { nombre: "D2", ejercicios: [ej()] }] },
      { nombre: "Plantilla 1655", estado: "ACTIVO" },
    );
    expect(r.plantilla_error).toBeUndefined();
    expect(r.plantilla!.plan).toMatchObject({ nombre: "Plantilla 1655", tipo: "PLANTILLA", alumno_id: null });
    expect(r.plantilla!.dias).toHaveLength(2);
    expect(soloArbol(r.plantilla!)).toEqual(await leidoPorElFront(r.plantilla!.plan.id as string));
  });

  it("GIVEN «también plantilla» WHEN la plantilla falla con GZ010 THEN la rutina del alumno queda guardada y vuelve plantilla_error", async () => {
    const r = await guardar(
      { alumno_id: ALUMNO, nombre: "Plantilla falla 1655", dias: [{ nombre: "D1", ejercicios: [ej()] }] },
      { nombre: "   " },
    );
    expect(r.plantilla).toBeNull();
    expect(r.plantilla_error?.code).toBe("GZ010");
    const guardado = await db.query(`SELECT 1 FROM public.planes_entrenamiento WHERE id = $1`, [r.plan.id]);
    expect(guardado.rows).toHaveLength(1);
  });

  it("los errores de guardar_rutina no cambian: versión vieja = GZ011, alumno ajeno = GZ010", async () => {
    const r = await guardar({ alumno_id: ALUMNO, nombre: "Errores 1655", dias: [{ nombre: "D1", ejercicios: [ej()] }] });
    await guardar({ plan_id: r.plan.id, version: r.plan.updated_at, nombre: "Errores 1655 b", dias: [{ nombre: "D1", ejercicios: [ej()] }] });
    expect(
      await codigo(guardar({ plan_id: r.plan.id, version: r.plan.updated_at, nombre: "x", dias: [{ nombre: "D1", ejercicios: [ej()] }] })),
    ).toBe("GZ011");
    expect(
      await codigo(guardar({ alumno_id: ALUMNO, nombre: "Ajeno", dias: [{ nombre: "D1", ejercicios: [ej()] }] }, undefined, COACH_AJENO)),
    ).toBe("GZ010");
  });

  it("anon no tiene EXECUTE y private.plan_con_arbol no es ejecutable por authenticated", async () => {
    const r = await db.query<{ a: boolean; b: boolean; c: boolean }>(`SELECT
      has_function_privilege('anon', 'public.guardar_rutina_con_arbol(jsonb, jsonb)', 'EXECUTE') AS a,
      has_function_privilege('anon', 'public.copiar_dia_a_rutina(uuid, jsonb, timestamptz)', 'EXECUTE') AS b,
      has_function_privilege('authenticated', 'private.plan_con_arbol(uuid)', 'EXECUTE') AS c`);
    expect(r.rows[0]).toEqual({ a: false, b: false, c: false });
  });
});

describe("OPT-07 · copiar_dia_a_rutina (PGlite)", () => {
  const destinoNuevo = () =>
    guardar({
      alumno_id: ALUMNO,
      nombre: `Destino ${Math.random()}`,
      dias: [
        { nombre: "A", ejercicios: [ej({ es_superserie: true, grupo_superserie: 1 }), ej({ ejercicio_id: EJ_B, es_superserie: true, grupo_superserie: 1 })] },
        { nombre: "B", ejercicios: [ej()] },
      ],
    });
  const dia = {
    id: uid(999),
    nombre: "Copiado",
    ejercicios: [
      ej({ id: uid(998), es_superserie: true, grupo_superserie: 1 }),
      ej({ ejercicio_id: EJ_B, es_superserie: true, grupo_superserie: 1 }),
      ej({ ejercicio_id: EJ_B, notas: "suelto" }),
    ],
  };

  it("agrega el día al final, conserva los ids de los días previos y devuelve el árbol que leería el front", async () => {
    const destino = await destinoNuevo();
    const r = await copiar(destino.plan.id as string, dia, destino.plan.updated_at as string);
    expect(r.dias.map((d) => d.nombre)).toEqual(["A", "B", "Copiado"]);
    expect(r.dias.slice(0, 2).map((d) => d.id)).toEqual(destino.dias.map((d) => d.id));
    expect(r.dias[2]!.id).not.toBe(dia.id);
    expect(r.ejercicios_en_rutina).toHaveLength(6);
    expect(r.plan.updated_at).not.toBe(destino.plan.updated_at);
    expect(r).toEqual(await leidoPorElFront(destino.plan.id as string));
  });

  it("la superserie copiada pasa a un grupo que no usa ningún día del destino", async () => {
    const destino = await destinoNuevo();
    const r = await copiar(destino.plan.id as string, dia);
    const nuevoDia = r.dias[2]!.id;
    const gruposNuevo = r.ejercicios_en_rutina.filter((e) => e.dia_id === nuevoDia).map((e) => e.grupo_superserie);
    expect(gruposNuevo).toEqual([2, 2, null]);
  });

  it("GIVEN dos pestañas WHEN una copia con una p_version vieja THEN GZ011 y no escribe nada", async () => {
    const destino = await destinoNuevo();
    await copiar(destino.plan.id as string, dia, destino.plan.updated_at as string);
    const antes = await leidoPorElFront(destino.plan.id as string);
    expect(await codigo(copiar(destino.plan.id as string, dia, destino.plan.updated_at as string))).toBe("GZ011");
    expect(await leidoPorElFront(destino.plan.id as string)).toEqual(antes);
  });

  it("un coach sin el alumno asignado recibe GZ010 y no escribe", async () => {
    const destino = await destinoNuevo();
    const antes = await leidoPorElFront(destino.plan.id as string);
    expect(await codigo(copiar(destino.plan.id as string, dia, null, COACH_AJENO))).toBe("GZ010");
    expect(await leidoPorElFront(destino.plan.id as string)).toEqual(antes);
  });
});
