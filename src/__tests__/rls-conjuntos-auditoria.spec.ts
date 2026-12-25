import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { aplicarMigracion } from "./helpers/pglite-migrada";
import { como, crearDbPrevia, definirSuiteConjuntos, F, sqlMigracion, U, USUARIOS } from "./helpers/rls-conjuntos";

/**
 * GOZS-1673: `auditoria_cambios_select_staff` por conjuntos. Los EXISTS viejos corrían como quien
 * consulta, así que también aplicaban la RLS de la tabla mirada; los helpers son SECURITY DEFINER y
 * tienen que repetir ese recorte. Trampa: una plantilla ajena sin compartir NO se ve.
 */
const MIGRACION = "20261231234000_rls_conjuntos_auditoria.sql";

const fila = (n: number) => `16730000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
/** Plantilla de COACH_A que no comparte con nadie, y plan de COACH_A para un alumno que no es suyo. */
const PLANTILLA_A = fila(0x201);
const DIA_PLANTILLA_A = fila(0x301);
const ER_PLANTILLA_A = fila(0x401);
const PLAN_AJENO = fila(0x202);
const DIA_AJENO = fila(0x302);
const ER_AJENO = fila(0x402);
const BORRADA = fila(0xdead);

const auditar = (entidad: string, id: string, usuario: string = U.ADMIN, autoriza: string | null = null) =>
  `('${entidad}', '${id}', 'UPDATE', '${usuario}', ${autoriza ? `'${autoriza}'` : "NULL"})`;

const SEMILLA = `
  SET session_replication_role = replica;
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
    ('${PLANTILLA_A}', '${U.COACH_A}', NULL, 'Plantilla sin compartir', 'BORRADOR', 'PLANTILLA'),
    ('${PLAN_AJENO}', '${U.COACH_A}', '${U.ALUMNO_B}', 'Plan de un alumno que ya no es suyo', 'BORRADOR', 'DE_ALUMNO');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
    ('${DIA_PLANTILLA_A}', '${PLANTILLA_A}', 'Día', 1), ('${DIA_AJENO}', '${PLAN_AJENO}', 'Día', 1);
  INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones) VALUES
    ('${ER_PLANTILLA_A}', '${DIA_PLANTILLA_A}', '${F.EJ_1}', 1, 3, '8-10'), ('${ER_AJENO}', '${DIA_AJENO}', '${F.EJ_1}', 1, 3, '8-10');
  -- Un ALUMNO listado en planes_compartidos no ve la plantilla.
  INSERT INTO public.planes_compartidos (plan_id, profesor_id, compartido_por) VALUES ('${F.PLANTILLA}', '${U.ALUMNO_A}', '${U.COACH_B}');
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, usuario_id, autorizado_por) VALUES
    ${[
      auditar("dias_rutina", F.DIA_PLANTILLA),
      auditar("ejercicios_en_rutina", F.ER_PLANTILLA),
      auditar("planes_entrenamiento", PLANTILLA_A),
      auditar("dias_rutina", DIA_PLANTILLA_A),
      auditar("ejercicios_en_rutina", ER_PLANTILLA_A),
      auditar("planes_entrenamiento", PLAN_AJENO),
      auditar("dias_rutina", DIA_AJENO),
      auditar("ejercicios_en_rutina", ER_AJENO),
      // Entidades borradas: solo las ven el ADMIN, el autor y quien autorizó.
      ...["contrataciones", "conversaciones", "planes_entrenamiento", "dias_rutina", "ejercicios_en_rutina"].flatMap((e) => [
        auditar(e, BORRADA),
        auditar(e, BORRADA, U.COACH_A),
        auditar(e, BORRADA, U.ADMIN, U.COACH_B),
      ]),
      // El id existe, pero en otra tabla: la entidad manda.
      auditar("dias_rutina", F.plan(0)),
      auditar("planes_entrenamiento", F.contr(0)),
      auditar("perfiles", U.ALUMNO_A, U.AUX_SIN),
      auditar("perfiles", U.ALUMNO_A, U.ALUMNO_A, U.ALUMNO_A), // un alumno no ve ni lo que él mismo hizo
    ].join(",\n    ")};
  SET session_replication_role = origin;
`;

const NOMBRE = Object.fromEntries(Object.entries(U).map(([k, v]) => [v, k])) as Record<string, string>;

/** Ids visibles de cada rol, con la entidad delante para leer la diferencia si falla. */
async function visibles(db: PGlite): Promise<Record<string, string[]>> {
  const res: Record<string, string[]> = {};
  for (const uid of USUARIOS) {
    res[NOMBRE[uid]!] = await como(db, uid, async () =>
      (
        await db.query<{ f: string }>(
          `SELECT concat_ws(' ', entidad, entidad_id, id) AS f FROM public.auditoria_cambios ORDER BY 1`,
        )
      ).rows.map((r) => r.f),
    );
  }
  return res;
}

const conteo = (v: Record<string, string[]>) => Object.fromEntries(Object.entries(v).map(([k, f]) => [k, f.length]));

definirSuiteConjuntos(
  {
    migracion: MIGRACION,
    tablas: ["auditoria_cambios", "planes_entrenamiento", "dias_rutina", "ejercicios_en_rutina", "conversaciones", "contrataciones"],
    politicas: ["auditoria_cambios.auditoria_cambios_select_staff"],
    consultasPlan: [`SELECT * FROM public.auditoria_cambios`],
    semillaExtra: SEMILLA,
    anclas: [
      [U.AUX_SIN, "auditoria_cambios:select", 1], // solo lo que hizo
      [U.ALUMNO_A, "auditoria_cambios:select", 0],
    ],
  },
  { describe, it, expect, beforeAll, afterAll },
);

describe("GOZS-1673 · filas visibles antes y después, rama por rama", () => {
  let db: PGlite;
  let antes: Record<string, string[]>;
  const sql = sqlMigracion(MIGRACION)!;

  beforeAll(async () => {
    db = await crearDbPrevia(MIGRACION);
    await db.exec(SEMILLA);
    antes = await visibles(db);
    await aplicarMigracion(db, sql);
  }, 240_000);

  afterAll(async () => {
    await db?.close();
  });

  it("GIVEN cada rol WHEN lee la auditoría THEN ve exactamente las mismas filas que con la policy vieja", async () => {
    const despues = await visibles(db);
    console.info(`[filas por rol] antes ${JSON.stringify(conteo(antes))}\n[filas por rol] después ${JSON.stringify(conteo(despues))}`);
    expect(despues).toEqual(antes);
  });

  it("GIVEN una plantilla ajena sin compartir, un plan de un ex alumno y una entidad borrada THEN no se abren", async () => {
    const v = await visibles(db);
    const ve = (rol: string, id: string) => v[rol]!.some((f) => f.includes(id));
    for (const id of [PLANTILLA_A, DIA_PLANTILLA_A, ER_PLANTILLA_A]) {
      expect([ve("COACH_A", id), ve("COACH_B", id), ve("APOYO", id), ve("AUX", id)], id).toEqual([true, false, false, false]);
    }
    for (const id of [F.PLANTILLA, F.DIA_PLANTILLA, F.ER_PLANTILLA]) {
      expect([ve("COACH_A", id), ve("COACH_B", id), ve("APOYO", id), ve("ALUMNO_A", id)], id).toEqual([true, true, false, false]);
    }
    for (const id of [PLAN_AJENO, DIA_AJENO, ER_AJENO]) expect([ve("COACH_A", id), ve("COACH_B", id)], id).toEqual([false, true]);
    // Es responsable de la conversación de B, pero B no es su alumno.
    expect(ve("APOYO", F.conv(1))).toBe(false);
    expect(ve("APOYO", BORRADA)).toBe(false);
  });

  // Cada caso rompe una sola rama. `pierden` / `ganan`: los roles que cambian (y ningún otro).
  const RAMA = (entidad: string, helper: string) => `(entidad = '${entidad}' AND entidad_id IN (SELECT private.${helper}()))`;
  const CASOS: Array<{ rama: string; de: string; a: string; pierden?: string[]; ganan?: string[] }> = [
    { rama: "admin", de: "(SELECT private.es_admin())\n    OR", a: "false\n    OR", pierden: ["ADMIN"] },
    { rama: "contrataciones", de: RAMA("contrataciones", "mis_contrataciones"), a: "false", pierden: ["APOYO", "AUX", "COACH_A"] },
    { rama: "conversaciones", de: RAMA("conversaciones", "mis_conversaciones"), a: "false", pierden: ["APOYO", "COACH_A", "COACH_B"] },
    { rama: "planes", de: RAMA("planes_entrenamiento", "mis_planes"), a: "false", pierden: ["APOYO", "COACH_A", "COACH_B"] },
    { rama: "días", de: RAMA("dias_rutina", "mis_dias_rutina"), a: "false", pierden: ["APOYO", "COACH_A", "COACH_B"] },
    { rama: "ejercicios", de: RAMA("ejercicios_en_rutina", "mis_ejercicios_en_rutina"), a: "false", pierden: ["APOYO", "COACH_A", "COACH_B"] },
    { rama: "autorizado_por", de: "OR autorizado_por = (SELECT auth.uid())", a: "", pierden: ["APOYO", "COACH_B"] },
    { rama: "usuario_id", de: "OR usuario_id = (SELECT auth.uid())", a: "", pierden: ["AUX_SIN", "COACH_A", "COACH_B"] },
    { rama: "planes de mis alumnos", de: "p.alumno_id IN (SELECT private.mis_alumnos())", a: "false", pierden: ["APOYO", "COACH_A", "COACH_B"] },
    { rama: "plantilla propia", de: "OR (p.alumno_id IS NULL AND p.profesor_id = (SELECT auth.uid()))", a: "", pierden: ["COACH_A", "COACH_B"] },
    { rama: "plantilla compartida", de: "OR (p.alumno_id IS NULL AND p.id IN (SELECT private.planes_compartidos_conmigo()))", a: "", pierden: ["COACH_A"] },
    // Al revés: aflojar un recorte muestra filas de más.
    { rama: "exigir staff", de: "(SELECT private.es_entrenador_o_admin())\n", a: "true\n", ganan: ["ALUMNO_A"] },
    // COACH_A también gana: las plantillas globales de las migraciones (profesor_id NULL) solo las ve el ADMIN.
    { rama: "plantilla ajena", de: "p.alumno_id IS NULL AND p.profesor_id = (SELECT auth.uid())", a: "p.alumno_id IS NULL", ganan: ["APOYO", "AUX", "AUX_SIN", "COACH_A", "COACH_B"] },
    { rama: "plan propio de alumno ajeno", de: "p.alumno_id IS NULL AND p.profesor_id =", a: "p.profesor_id =", ganan: ["COACH_A"] },
    { rama: "permiso financiero", de: "c.alumno_id IN (SELECT private.mis_alumnos_finanzas())", a: "c.alumno_id IN (SELECT private.mis_alumnos())", pierden: ["AUX"], ganan: ["COACH_B"] },
  ];

  it.each(CASOS)("GIVEN la rama $rama rota THEN la comparación de filas falla", async ({ de, a, pierden = [], ganan = [] }) => {
    expect(sql.split(de)).toHaveLength(2);
    try {
      await aplicarMigracion(db, sql.replace(de, a));
      const roto = await visibles(db);
      const roles = Object.keys(antes);
      expect({
        pierden: roles.filter((r) => antes[r]!.some((f) => !roto[r]!.includes(f))).sort(),
        ganan: roles.filter((r) => roto[r]!.some((f) => !antes[r]!.includes(f))).sort(),
      }).toEqual({ pierden, ganan });
    } finally {
      await aplicarMigracion(db, sql);
    }
  });

  it("GIVEN los helpers THEN son STABLE, SECURITY DEFINER, sin acceso para anon, y devuelven solo lo que la RLS ya deja ver", async () => {
    const HELPERS: Record<string, string> = {
      mis_contrataciones: "contrataciones",
      mis_conversaciones: "conversaciones",
      mis_dias_rutina: "dias_rutina",
      mis_ejercicios_en_rutina: "ejercicios_en_rutina",
      mis_planes: "planes_entrenamiento",
    };
    const { rows } = await db.query(
      `SELECT p.proname, p.provolatile, p.prosecdef, p.proconfig, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'private' AND p.proname = ANY($1) ORDER BY 1`,
      [Object.keys(HELPERS)],
    );
    expect(rows).toEqual(
      Object.keys(HELPERS).map((proname) => ({ proname, provolatile: "s", prosecdef: true, proconfig: ['search_path=""'], anon: false, auth: true })),
    );
    for (const uid of USUARIOS) {
      for (const [helper, tabla] of Object.entries(HELPERS)) {
        const deMas = await como(db, uid, async () =>
          (await db.query(`SELECT private.${helper}() AS id EXCEPT SELECT id FROM public.${tabla}`)).rows,
        );
        expect(deMas, `${NOMBRE[uid]} ${helper}`).toEqual([]);
      }
    }
  });
});

/**
 * Volumen: 4 entrenadores con 30 alumnos cada uno, 2 planes por alumno, 3 días y 6 ejercicios por día,
 * 10 plantillas por entrenador y 20.000 filas de auditoría con la mezcla de entidades de DEV; la mitad
 * apunta a entidades borradas.
 */
const STAFF1 = fila(0xc01);
/** staff2 no tiene permiso financiero: sus contrataciones salen del conjunto vacío. */
const STAFF2 = fila(0xc02);
const VOLUMEN = `
  SET session_replication_role = replica;
  CREATE FUNCTION pg_temp.u(t int, n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS
    $f$ SELECT ('16730000-0000-4000-8' || lpad(to_hex(t), 3, '0') || '-' || lpad(to_hex(n), 12, '0'))::uuid $f$;
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, acceso_financiero)
    SELECT ('16730000-0000-4000-8000-' || lpad(to_hex(3072 + s), 12, '0'))::uuid, 's' || s || '@t1673', 'Staff ' || s, 'ENTRENADOR', s <> 2 FROM generate_series(1, 4) s;
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id)
    SELECT pg_temp.u(1, a), 'a' || a || '@t1673', 'Alumno ' || a, 'ALUMNO', ('16730000-0000-4000-8000-' || lpad(to_hex(3073 + a % 4), 12, '0'))::uuid FROM generate_series(1, 120) a;
  INSERT INTO public.contrataciones (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, precio_pactado)
    SELECT pg_temp.u(2, a), pg_temp.u(1, a), 'PRESENCIAL', 5, CURRENT_DATE - 60, CURRENT_DATE + 300, 'VIGENTE', 30000 FROM generate_series(1, 120) a;
  INSERT INTO public.conversaciones (id, alumno_id) SELECT pg_temp.u(3, a), pg_temp.u(1, a) FROM generate_series(1, 120) a;
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
    SELECT pg_temp.u(4, p), ('16730000-0000-4000-8000-' || lpad(to_hex(3073 + p % 4), 12, '0'))::uuid,
           CASE WHEN p <= 240 THEN pg_temp.u(1, 1 + (p - 1) % 120) END, 'Plan ' || p, 'BORRADOR',
           CASE WHEN p <= 240 THEN 'DE_ALUMNO' ELSE 'PLANTILLA' END
    FROM generate_series(1, 280) p;
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden)
    SELECT pg_temp.u(5, d), pg_temp.u(4, 1 + (d - 1) / 3), 'Día', 1 + (d - 1) % 3 FROM generate_series(1, 840) d;
  INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones)
    SELECT pg_temp.u(6, e), pg_temp.u(5, 1 + (e - 1) / 6), '${F.EJ_1}', 1 + (e - 1) % 6, 3, '8-10' FROM generate_series(1, 5040) e;
  INSERT INTO public.auditoria_cambios (entidad, entidad_id, accion, usuario_id, created_at)
    SELECT e.entidad, CASE WHEN g % 2 = 0 THEN pg_temp.u(e.t, 1 + (g * 7919) % e.total) ELSE gen_random_uuid() END,
           'UPDATE', '${U.ADMIN}', now() - g * interval '10 minutes'
    FROM generate_series(1, 20000) g
    CROSS JOIN LATERAL (SELECT (g / 2 * 37) % 100 AS r) m
    CROSS JOIN LATERAL (SELECT * FROM (VALUES
      (0, 50, 'ejercicios_en_rutina', 6, 5040), (50, 72, 'dias_rutina', 5, 840), (72, 94, 'planes_entrenamiento', 4, 280),
      (94, 97, 'contrataciones', 2, 120), (97, 100, 'conversaciones', 3, 120)) v(desde, hasta, entidad, t, total)
      WHERE m.r >= v.desde AND m.r < v.hasta) e;
  SET session_replication_role = origin;
`;

describe("GOZS-1673 · costo de una página de 50 sobre 20.000 filas", () => {
  let db: PGlite;
  const CONSULTAS = {
    funcion: `SELECT public.vista_auditoria(NULL, 50, NULL, NULL)`,
    suelta: `SELECT * FROM public.auditoria_cambios ORDER BY created_at DESC, id DESC LIMIT 51`,
    ejercicios: `SELECT public.vista_auditoria(NULL, 50, 'ejercicios_en_rutina', NULL)`,
  };

  /**
   * Buffers (hit + read) de ejecución, con los catálogos ya en caché, y la mediana de `Execution Time`
   * de 5 corridas. Los ms son de PGlite (WASM): sirven para comparar antes y después, no como valor de DEV.
   */
  async function costo(uid: string, sql: string): Promise<{ buffers: number; ms: number }> {
    return como(db, uid, async () => {
      await db.exec("SET LOCAL jit = off");
      await db.query(sql);
      let buffers = 0;
      const ms: number[] = [];
      for (let i = 0; i < 5; i++) {
        const r = await db.query<{ "QUERY PLAN": string }>(`EXPLAIN (ANALYZE, BUFFERS, TIMING OFF) ${sql}`);
        const plan = r.rows.map((f) => f["QUERY PLAN"]);
        if (process.env.VER_PLAN && i === 0) console.info(plan.join("\n"));
        const linea = plan.find((l) => /Buffers:/.test(l))!;
        const n = (k: string) => Number(new RegExp(`${k}=(\\d+)`).exec(linea)?.[1] ?? 0);
        buffers = n("hit") + n("read");
        ms.push(Number(/Execution Time: ([\d.]+) ms/.exec(plan.join("\n"))![1]));
      }
      return { buffers, ms: ms.sort((x, y) => x - y)[2]! };
    });
  }
  const QUIENES = [["admin", U.ADMIN], ["staff1", STAFF1], ["staff2", STAFF2]] as const;
  async function medir() {
    const r: Record<string, { buffers: number; ms: number }> = {};
    for (const [quien, uid] of QUIENES) {
      for (const [k, sql] of Object.entries(CONSULTAS)) r[`${quien} ${k}`] = await costo(uid, sql);
    }
    return r;
  }
  const idsDe = (uid: string) =>
    como(db, uid, async () => (await db.query(`SELECT id FROM public.auditoria_cambios ORDER BY created_at DESC, id DESC`)).rows);

  beforeAll(async () => {
    db = await crearDbPrevia(MIGRACION);
    await db.exec(VOLUMEN);
    await db.exec("VACUUM ANALYZE");
  }, 240_000);

  afterAll(async () => {
    await db?.close();
  });

  it("GIVEN staff1 y staff2 WHEN piden una página THEN leen menos de 500 buffers y ven las mismas filas que antes", async () => {
    const filas = { staff1: await idsDe(STAFF1), staff2: await idsDe(STAFF2) };
    expect(filas.staff1.length).toBeGreaterThan(51);
    expect(filas.staff2.length).toBeGreaterThan(51);
    const antes = await medir();
    await aplicarMigracion(db, sqlMigracion(MIGRACION)!);
    const despues = await medir();
    // Tabla de la ganancia que va al PR: una línea por quien/consulta.
    const tabla = Object.keys(antes).map(
      (k) => `| ${k} | ${antes[k]!.buffers} | ${despues[k]!.buffers} | ${antes[k]!.ms.toFixed(2)} | ${despues[k]!.ms.toFixed(2)} |`,
    );
    console.info(`[ganancia] quien consulta | buffers antes | buffers después | ms antes | ms después\n${tabla.join("\n")}`);
    console.info(`filas staff1: ${filas.staff1.length}, staff2: ${filas.staff2.length}`);
    expect(await idsDe(STAFF1)).toEqual(filas.staff1);
    expect(await idsDe(STAFF2)).toEqual(filas.staff2);
    for (const quien of ["staff1", "staff2"]) {
      expect(antes[`${quien} funcion`]!.buffers, quien).toBeGreaterThan(500);
      expect(despues[`${quien} funcion`]!.buffers, quien).toBeLessThan(500);
      expect(despues[`${quien} suelta`]!.buffers, quien).toBeLessThan(500);
    }
  }, 240_000);
});
