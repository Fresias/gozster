import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1452 (T-31): la frontera de marcas por (alumno, ejercicio) vive en una tabla de resumen que
// mantienen los triggers. `obtener_alumnos_estancados()` y `v_prs` la leen en vez de recorrer todo el
// historial. La referencia es la definición anterior, copiada tal cual de sus migraciones: tienen
// que devolver exactamente las mismas filas.

const MIGRACION = "20261217120000_marcas_incrementales.sql";

const COACH = "00000000-0000-0000-0000-0000001452c1";
const OTRO_COACH = "00000000-0000-0000-0000-0000001452c2";
const EJ = [
  "31000000-0000-0000-0000-000000000001",
  "31000000-0000-0000-0000-000000000002",
  "31000000-0000-0000-0000-000000000003",
  "31000000-0000-0000-0000-000000000004",
];
const uuid = (grupo: number, n: number) => `00001452-${grupo.toString().padStart(4, "0")}-4000-8000-${n.toString(16).padStart(12, "0")}`;
const alumno = (n: number) => uuid(0, n);

type Rol = "authenticated" | "service_role" | "postgres";
type Pr = { alumno_id: string; ejercicio_id: string; peso_kg: string; reps: number; fecha: string; serie_id: string };
type Est = { alumno_id: string; dias_sin_pr: number };

let db: PGlite;

// v_prs antes de T-31 (20261126180000_ola_c_triggers_volumen_livetracker_push.sql).
const REF_VPRS = `
  SELECT DISTINCT ON (s.alumno_id, rs.ejercicio_id)
    s.alumno_id, rs.ejercicio_id, rs.peso_kg, rs.reps_hechas AS reps, s.fecha::date AS fecha, rs.id AS serie_id
  FROM public.registro_series rs
  JOIN public.registro_sesiones s ON s.id = rs.sesion_id
  WHERE rs.completada AND s.estado = 'COMPLETADA' AND rs.peso_kg > 0 AND rs.reps_hechas > 0
    AND rs.set_type NOT IN ('WARMUP', 'W')
  ORDER BY s.alumno_id, rs.ejercicio_id, rs.peso_kg DESC, rs.reps_hechas DESC, s.fecha ASC, rs.id`;

async function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    if (rol !== "postgres") {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
      ]);
      await tx.query(`SET LOCAL ROLE ${rol}`);
    }
    return (await tx.query<T>(sql, params)).rows;
  });
}

/** Las dos lecturas, nuevas y de referencia, vistas por el mismo usuario. */
async function comparar(rol: Rol, sub: string | null) {
  const [prs, refPrs, est, refEst] = await Promise.all([
    como<Pr>(rol, sub, `SELECT * FROM public.v_prs`),
    como<Pr>(rol, sub, REF_VPRS),
    como<Est>(rol, sub, `SELECT * FROM public.obtener_alumnos_estancados()`),
    como<Est>(rol, sub, `SELECT * FROM public.ref_estancados_gozs1452()`),
  ]);
  return { prs, refPrs, est, refEst };
}

async function diferencias() {
  return (await db.query<{ alumno_id: string }>(`SELECT * FROM private.marcas_reconciliar(false)`)).rows;
}

async function crearAlumnos(ns: number[], profesor = COACH) {
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ${ns.map((n) => `('${alumno(n)}','a${n}@t1452')`).join(",")};
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ${ns.map((n) => `('${alumno(n)}','a${n}@t1452','Alumno ${n}','ALUMNO','${profesor}')`).join(",")}
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
  `);
}

/** Sesión con id determinista; `horas` hacia atrás desde ahora (negativo = futuro). */
async function sesion(id: string, al: string, horas: number, estado = "COMPLETADA") {
  await db.query(
    `INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado) VALUES ($1, $2, now() - make_interval(hours => $3), $4)`,
    [id, al, horas, estado],
  );
}

/** Base migrada con la referencia, los dos coaches y los ejercicios. */
async function prepararDb() {
  db = await crearDbMigrada();
  // obtener_alumnos_estancados antes de T-31, con otro nombre: es la referencia.
  const original = fs.readFileSync(path.join(MIGRATIONS_DIR, "20261208010000_rpc_obtener_alumnos_estancados.sql"), "utf-8");
  await db.exec(original.replaceAll("public.obtener_alumnos_estancados()", "public.ref_estancados_gozs1452()"));
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}','c1@t1452'),('${OTRO_COACH}','c2@t1452');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol) VALUES
      ('${COACH}','c1@t1452','Coach','ENTRENADOR'),('${OTRO_COACH}','c2@t1452','Otro','ENTRENADOR')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol;
    INSERT INTO public.ejercicios (id, nombre) VALUES
      ('${EJ[0]}','Sentadilla 1452'),('${EJ[1]}','Press 1452'),('${EJ[2]}','Remo 1452'),('${EJ[3]}','Peso muerto 1452');
  `);
}

beforeAll(prepararDb, 120_000);

describe("GOZS-1452: seed de volumen — mismas filas antes y después", () => {
  // 40 alumnos × 60 sesiones × 8 series = 19.200 series. Variedad de casos: sesiones EN_CURSO,
  // calentamientos, peso corporal, incompletas, una sesión futura y alumnos de otro coach.
  const ALUMNOS = Array.from({ length: 40 }, (_, i) => 100 + i);

  beforeAll(async () => {
    await crearAlumnos(ALUMNOS.slice(0, 32));
    await crearAlumnos(ALUMNOS.slice(32), OTRO_COACH);
    await db.exec(`
      INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado)
        SELECT ('00001452-0001-4000-8000-' || lpad(to_hex(a * 1000 + j), 12, '0'))::uuid,
               ('00001452-0000-4000-8000-' || lpad(to_hex(a), 12, '0'))::uuid,
               now() - make_interval(hours => j * 50 + a % 7) + CASE WHEN j = 0 THEN interval '3 days' ELSE interval '0' END,
               CASE WHEN (a + j) % 9 = 0 THEN 'EN_CURSO' ELSE 'COMPLETADA' END
        FROM generate_series(100, 139) a, generate_series(0, 59) j;
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
        SELECT ('00001452-0001-4000-8000-' || lpad(to_hex(a * 1000 + j), 12, '0'))::uuid,
               (ARRAY['${EJ[0]}','${EJ[1]}','${EJ[2]}','${EJ[3]}']::uuid[])[1 + (a + j + k) % 4],
               s,
               CASE WHEN (a * 3 + j + k) % 13 = 0 THEN 0
                    WHEN a % 4 = 0 AND j < 20 THEN 30   -- estancados: carga baja en el último mes
                    ELSE 20 + ((a * 7 + j * 3 + k * 11 + s) % 60) * 1.25 + (60 - j) * 0.5 END,
               (a + j + k + s) % 9,
               (a + j + k + s) % 17 <> 0,
               CASE WHEN s = 1 AND (a + j) % 3 = 0 THEN 'WARMUP' WHEN (a + k) % 5 = 0 THEN 'DROPSET' ELSE 'NORMAL' END
        FROM generate_series(100, 139) a, generate_series(0, 59) j, generate_series(1, 4) k, generate_series(1, 2) s;
    `);
  }, 120_000);

  it("la migración es idempotente: re-aplicarla (backfill incluido) deja la tabla igual al cálculo completo", async () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await db.exec(`TRUNCATE private.marcas_alumno_ejercicio`);
    await db.exec(sql);
    await db.exec(sql);
    expect((await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM private.marcas_alumno_ejercicio`)).rows[0]!.n).toBeGreaterThan(100);
    expect(await diferencias()).toEqual([]);
  });

  it("coach, otro coach, alumno y service_role ven las mismas filas que con la definición anterior", async () => {
    const coach = await comparar("authenticated", COACH);
    expect(coach.refPrs.length).toBeGreaterThan(100);
    expect(coach.refEst.length).toBeGreaterThan(0);
    expect(coach.prs).toEqual(coach.refPrs);
    expect(coach.est).toEqual(coach.refEst);

    for (const [rol, sub] of [["authenticated", OTRO_COACH], ["authenticated", alumno(104)], ["service_role", null]] as const) {
      const r = await comparar(rol, sub);
      expect(r.prs, `${rol} ${sub}`).toEqual(r.refPrs);
      expect(r.est, `${rol} ${sub}`).toEqual(r.refEst);
    }
    // RLS: el coach no ve los alumnos del otro coach.
    expect(coach.prs.some((p) => p.alumno_id === alumno(135))).toBe(false);
  });

  it("el tiempo no depende del total: duplicar el historial no duplica las páginas que leen", async () => {
    // Páginas leídas (shared hit + read) de EXPLAIN (ANALYZE, BUFFERS): el contador es global, así que
    // incluye lo que hace la función por dentro. Es determinista, a diferencia del reloj.
    const leidas = (sql: string) =>
      db.transaction(async (tx) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: COACH, role: "authenticated" })]);
        await tx.query(`SET LOCAL ROLE authenticated`);
        // Segunda ejecución: la primera también paga la planificación (catálogo y estadísticas).
        type Explain = { "QUERY PLAN": [{ Plan: Record<string, number>; "Execution Time": number }] };
        await tx.query<Explain>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
        const { rows } = await tx.query<Explain>(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`);
        const [{ Plan, "Execution Time": ms }] = rows[0]!["QUERY PLAN"];
        return { paginas: Plan["Shared Hit Blocks"]! + Plan["Shared Read Blocks"]!, ms: Math.round(ms * 10) / 10 };
      });
    const medir = async () => ({
      est: await leidas(`SELECT * FROM public.obtener_alumnos_estancados()`),
      prs: await leidas(`SELECT * FROM public.v_prs`),
      refEst: await leidas(`SELECT * FROM public.ref_estancados_gozs1452()`),
      refPrs: await leidas(REF_VPRS),
    });

    // perfiles y organizacion_miembros también: las lee la RLS (mis_alumnos, aislamiento por org) y,
    // sin estadísticas, el planificador estima una fila y repite el scan de perfiles por miembro
    // (GOZS-1788). En dev y prod autovacuum las analiza.
    const vacuum = () => db.exec(`VACUUM ANALYZE private.marcas_alumno_ejercicio, public.registro_series, public.registro_sesiones, public.perfiles, public.organizacion_miembros`);
    await vacuum();
    const antes = await medir();
    // Duplica el historial con sesiones viejas (fuera de la ventana de 30 días).
    await db.exec(`
      INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado)
        SELECT ('00001452-0002-4000-8000-' || lpad(to_hex(a * 1000 + j), 12, '0'))::uuid,
               ('00001452-0000-4000-8000-' || lpad(to_hex(a), 12, '0'))::uuid,
               now() - interval '400 days' - make_interval(hours => j * 50), 'COMPLETADA'
        FROM generate_series(100, 139) a, generate_series(0, 59) j;
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
        SELECT ('00001452-0002-4000-8000-' || lpad(to_hex(a * 1000 + j), 12, '0'))::uuid,
               (ARRAY['${EJ[0]}','${EJ[1]}','${EJ[2]}','${EJ[3]}']::uuid[])[1 + (a + j + k) % 4], s,
               10 + (j + k + s) % 20, 1 + (a + k) % 8, true, 'NORMAL'
        FROM generate_series(100, 139) a, generate_series(0, 59) j, generate_series(1, 4) k, generate_series(1, 2) s;
    `);
    await vacuum();
    const despues = await medir();
    console.info("GOZS-1452 benchmark (páginas / ms)", JSON.stringify({ antes, despues }));

    // La definición anterior recorre todo el historial: casi el doble de páginas.
    expect(despues.refEst.paginas).toBeGreaterThanOrEqual(antes.refEst.paginas * 1.7);
    expect(despues.refPrs.paginas).toBeGreaterThanOrEqual(antes.refPrs.paginas * 1.7);
    // La nueva lee el resumen (una fila por par) y, para estancados, solo la ventana de 30 días. El
    // margen cubre las páginas que deja la reescritura de filas del resumen (no el historial).
    expect(despues.prs.paginas).toBeLessThanOrEqual(antes.prs.paginas * 1.25);
    expect(despues.est.paginas).toBeLessThanOrEqual(antes.est.paginas * 1.25);

    const r = await comparar("authenticated", COACH);
    expect(r.prs).toEqual(r.refPrs);
    expect(r.est).toEqual(r.refEst);
  });
});

describe("GOZS-1452: escenarios trampa", () => {
  it("corregir hacia abajo (o borrar) la serie que era la marca devuelve la marca anterior", async () => {
    const a = alumno(1);
    await crearAlumnos([1]);
    const [s1, s2] = [uuid(3, 1), uuid(3, 2)];
    await sesion(s1, a, 24 * 10);
    await sesion(s2, a, 24 * 5);
    await db.exec(`
      INSERT INTO public.registro_series (id, sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
        ('${uuid(4, 1)}','${s1}','${EJ[0]}',1,100,5,true),
        ('${uuid(4, 2)}','${s2}','${EJ[0]}',1,110,5,true);
    `);
    const marca = async () =>
      (await db.query<Pr>(`SELECT * FROM public.v_prs WHERE alumno_id = $1`, [a])).rows.map((p) => [p.serie_id, Number(p.peso_kg)]);
    expect(await marca()).toEqual([[uuid(4, 2), 110]]);

    await db.exec(`UPDATE public.registro_series SET peso_kg = 90 WHERE id = '${uuid(4, 2)}'`);
    expect(await marca()).toEqual([[uuid(4, 1), 100]]);

    await db.exec(`DELETE FROM public.registro_series WHERE id = '${uuid(4, 1)}'`);
    expect(await marca()).toEqual([[uuid(4, 2), 90]]);

    await db.exec(`DELETE FROM public.registro_series WHERE id = '${uuid(4, 2)}'`);
    expect(await marca()).toEqual([]);
    expect(await diferencias()).toEqual([]);
  });

  it("dos series del mismo par en un lote dan la misma frontera que de a una, en cualquier orden", async () => {
    // Tres alumnos con el mismo historial; la serie nueva vieja (fecha anterior) llega después.
    const ns = [11, 12, 13];
    await crearAlumnos(ns);
    for (const n of ns) {
      await sesion(uuid(5, n * 10 + 1), alumno(n), 24 * 40);
      await sesion(uuid(5, n * 10 + 2), alumno(n), 24 * 20);
      await sesion(uuid(5, n * 10 + 3), alumno(n), 24 * 2);
      await db.query(
        `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES ($1,$2,1,50,5,true)`,
        [uuid(5, n * 10 + 1), EJ[1]],
      );
    }
    const fila = (n: number, ses: number, peso: number, reps: number) =>
      `('${uuid(5, n * 10 + ses)}','${EJ[1]}',1,${peso},${reps},true)`;
    const ins = (valores: string[]) =>
      db.exec(`INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES ${valores.join(",")}`);
    // 11: lote en orden cronológico; 12: lote al revés; 13: de a una, la más nueva primero.
    await ins([fila(11, 2, 60, 5), fila(11, 3, 55, 8)]);
    await ins([fila(12, 3, 55, 8), fila(12, 2, 60, 5)]);
    await ins([fila(13, 3, 55, 8)]);
    await ins([fila(13, 2, 60, 5)]);

    const resumen = async (n: number) =>
      (
        await db.query(
          `SELECT (SELECT string_agg(p::float8 || 'x' || r, ',' ORDER BY p, r) FROM unnest(m.pesos, m.reps) AS t(p, r)) AS frontera,
                  m.max_peso::text AS max_peso,
                  m.ultimo_pr_at = (SELECT fecha FROM public.registro_sesiones WHERE id = $3) AS ultimo_pr_es_hace_2_dias,
                  m.primera_fecha = (SELECT fecha FROM public.registro_sesiones WHERE id = $4) AS primera_es_hace_40_dias
             FROM private.marcas_alumno_ejercicio m WHERE m.alumno_id = $1 AND m.ejercicio_id = $2`,
          [alumno(n), EJ[1], uuid(5, n * 10 + 3), uuid(5, n * 10 + 1)],
        )
      ).rows[0];
    // 60x5 (hace 20 días) es marca; 55x8 (hace 2 días) también: no la domina nadie y pesa más del 80 %.
    const esperado = { frontera: "55x8,60x5", max_peso: "60.00", ultimo_pr_es_hace_2_dias: true, primera_es_hace_40_dias: true };
    expect(await resumen(11)).toEqual(esperado);
    expect(await resumen(12)).toEqual(esperado);
    expect(await resumen(13)).toEqual(esperado);
    expect(await diferencias()).toEqual([]);
  });

  it("una sesión que pasa de EN_CURSO a COMPLETADA hace contar sus series en v_prs", async () => {
    const a = alumno(21);
    await crearAlumnos([21]);
    const ses = uuid(6, 1);
    await sesion(uuid(6, 2), a, 24 * 9);
    await db.query(
      `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES ($1,$2,1,80,5,true)`,
      [uuid(6, 2), EJ[2]],
    );
    await sesion(ses, a, 1, "EN_CURSO");
    await db.query(
      `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES ($1,$2,1,95,5,true)`,
      [ses, EJ[2]],
    );
    const peso = async () => (await db.query<Pr>(`SELECT * FROM public.v_prs WHERE alumno_id = $1`, [a])).rows.map((p) => Number(p.peso_kg));
    expect(await peso()).toEqual([80]);

    await db.query(`UPDATE public.registro_sesiones SET estado = 'COMPLETADA' WHERE id = $1`, [ses]);
    expect(await peso()).toEqual([95]);

    const r = await comparar("authenticated", COACH);
    expect(r.prs).toEqual(r.refPrs);
    expect(r.est).toEqual(r.refEst);
  });
});

describe("GOZS-1452: lecturas y reconciliación", () => {
  it("una serie nueva que es marca se ve en v_prs y en estancados en la misma transacción", async () => {
    const a = alumno(31);
    await crearAlumnos([31]);
    // Estancado: entrenó en la ventana sin superar lo de hace 60 días.
    await sesion(uuid(7, 1), a, 24 * 60);
    await sesion(uuid(7, 2), a, 24 * 50);
    await sesion(uuid(7, 3), a, 24 * 3);
    await db.exec(`
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
        ('${uuid(7, 1)}','${EJ[3]}',1,100,5,true),
        ('${uuid(7, 2)}','${EJ[3]}',1,120,5,true),
        ('${uuid(7, 3)}','${EJ[3]}',1,90,5,true);
    `);
    const estancado = async (q: PGlite | Transaction) =>
      (await q.query<Est>(`SELECT * FROM public.obtener_alumnos_estancados()`)).rows.some((e) => e.alumno_id === a);
    expect(await estancado(db)).toBe(true);

    await db.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES ($1,$2,2,125,5,true)`,
        [uuid(7, 3), EJ[3]],
      );
      const prs = (await tx.query<Pr>(`SELECT * FROM public.v_prs WHERE alumno_id = $1`, [a])).rows;
      expect(prs.map((p) => Number(p.peso_kg))).toEqual([125]);
      expect(await estancado(tx)).toBe(false);
      await tx.rollback();
    });
    expect(await estancado(db)).toBe(true);
  });

  it("sobre una tabla sana no informa diferencias; si alguien la corrompe, corrige y registra", async () => {
    expect((await db.query(`SELECT * FROM private.marcas_reconciliar()`)).rows).toEqual([]);

    const a = alumno(31);
    await db.query(`UPDATE private.marcas_alumno_ejercicio SET mejor_peso = 999, pesos = '{999}' WHERE alumno_id = $1`, [a]);
    await db.query(`DELETE FROM private.marcas_alumno_ejercicio WHERE alumno_id = $1 AND ejercicio_id = $2`, [alumno(21), EJ[2]]);
    const antes = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM private.marcas_reconciliacion`)).rows[0]!.n);

    const dif = (await db.query<{ alumno_id: string; ejercicio_id: string; tipo: string }>(
      `SELECT alumno_id, ejercicio_id, tipo FROM private.marcas_reconciliar() ORDER BY alumno_id`,
    )).rows;
    expect(dif).toEqual([
      { alumno_id: alumno(21), ejercicio_id: EJ[2], tipo: "faltante" },
      { alumno_id: a, ejercicio_id: EJ[3], tipo: "distinta" },
    ]);
    const despues = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM private.marcas_reconciliacion`)).rows[0]!.n);
    expect(despues - antes).toBe(2);
    expect(await diferencias()).toEqual([]);
  });

  it("restaurar registro_series desde un respaldo reconstruye el resumen (la tabla derivada no se respalda)", async () => {
    const a = alumno(51);
    await crearAlumnos([51]);
    await sesion(uuid(9, 1), a, 24 * 40);
    await sesion(uuid(9, 2), a, 24 * 4);
    await db.exec(`
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
        ('${uuid(9, 1)}','${EJ[0]}',1,70,5,true), ('${uuid(9, 2)}','${EJ[0]}',1,75,5,true);
    `);
    const respaldo = (await db.query<{ filas: unknown }>(
      `SELECT jsonb_agg(to_jsonb(s)) AS filas FROM public.registro_series s WHERE s.alumno_id = $1`, [a],
    )).rows[0]!.filas;
    await db.query(`DELETE FROM public.registro_series WHERE alumno_id = $1`, [a]);
    expect((await db.query(`SELECT 1 FROM private.marcas_alumno_ejercicio WHERE alumno_id = $1`, [a])).rows).toEqual([]);

    const restauradas = await como<{ n: number }>("service_role", null, `SELECT public.restaurar_filas_respaldo('registro_series', $1::jsonb) AS n`, [JSON.stringify(respaldo)]);
    expect(restauradas[0]?.n).toBe(2);
    const prs = (await db.query<Pr>(`SELECT * FROM public.v_prs WHERE alumno_id = $1`, [a])).rows;
    expect(prs.map((p) => Number(p.peso_kg))).toEqual([75]);
    expect(await diferencias()).toEqual([]);
    // El respaldo solo lleva tablas de public: el resumen vive en private.
    const { TABLAS } = await import("../../scripts/backup-restore-gozs.mjs");
    expect(TABLAS.map((t: { nombre: string }) => t.nombre)).not.toContain("marcas_alumno_ejercicio");
  });

  it("la tabla tiene RLS: el alumno ve lo suyo, el coach lo de sus alumnos y nadie escribe", async () => {
    const propio = await como<{ alumno_id: string }>("authenticated", alumno(31), `SELECT alumno_id FROM private.marcas_alumno_ejercicio`);
    expect(propio.length).toBeGreaterThan(0);
    expect(propio.every((r) => r.alumno_id === alumno(31))).toBe(true);
    const otro = await como<{ alumno_id: string }>("authenticated", OTRO_COACH, `SELECT alumno_id FROM private.marcas_alumno_ejercicio`);
    expect(otro.some((r) => r.alumno_id === alumno(31))).toBe(false);
    await expect(
      como("authenticated", alumno(31), `UPDATE private.marcas_alumno_ejercicio SET mejor_peso = 1`),
    ).rejects.toThrow(/permission denied/i);
    await expect(como("authenticated", COACH, `SELECT * FROM private.marcas_reconciliar(false)`)).rejects.toThrow(/permission denied/i);
  });
});

describe("GOZS-1452: propiedad — el resumen coincide con el cálculo completo tras altas, ediciones y borrados", () => {
  const ALS = [41, 42];
  const SESIONES = ALS.flatMap((n) => [0, 1, 2, 3, 4, 5].map((k) => ({ id: uuid(8, n * 10 + k), al: alumno(n), k })));
  // Fechas: dos viejas, dos en la ventana, una justo en el borde y una futura.
  const HORAS = [24 * 70, 24 * 45, 24 * 31, 24 * 12, 24 * 2, -24 * 3];

  // Base propia: la reconciliación y las referencias recorren todo, y acá corren 60 veces.
  beforeAll(async () => {
    await prepararDb();
    await crearAlumnos(ALS);
  }, 120_000);

  const serie = fc.record({
    ses: fc.nat(SESIONES.length - 1),
    ej: fc.nat(1),
    num: fc.integer({ min: 1, max: 4 }),
    peso: fc.constantFrom(0, 20, 40, 45, 50, 60),
    reps: fc.integer({ min: 0, max: 6 }),
    tipo: fc.constantFrom("NORMAL", "NORMAL", "WARMUP", "W", "DROPSET"),
    completada: fc.boolean(),
  });
  type SerieGen = typeof serie extends fc.Arbitrary<infer T> ? T : never;
  const op = fc.oneof(
    fc.record({ t: fc.constant("insertar" as const), filas: fc.array(serie, { minLength: 1, maxLength: 3 }) }),
    fc.record({ t: fc.constant("upsert" as const), fila: serie }),
    fc.record({ t: fc.constant("editar" as const), idx: fc.nat(), peso: fc.constantFrom(0, 20, 45, 60), reps: fc.integer({ min: 0, max: 6 }), completada: fc.boolean() }),
    fc.record({ t: fc.constant("borrar" as const), idx: fc.nat() }),
    fc.record({ t: fc.constant("estado" as const), ses: fc.nat(SESIONES.length - 1), estado: fc.constantFrom("EN_CURSO", "COMPLETADA") }),
    fc.record({ t: fc.constant("fecha" as const), ses: fc.nat(SESIONES.length - 1), horas: fc.constantFrom(...HORAS) }),
    fc.record({ t: fc.constant("borrarSesion" as const), ses: fc.nat(SESIONES.length - 1) }),
  );

  const valores = (f: SerieGen) =>
    `('${SESIONES[f.ses]!.id}','${EJ[f.ej]}',${f.num},${f.peso},${f.reps},${f.completada},'${f.tipo}')`;
  const COLS = `(sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)`;

  async function serieN(idx: number) {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM public.registro_series WHERE alumno_id = ANY ($1) ORDER BY id`,
      [ALS.map(alumno)],
    );
    return rows.length ? rows[idx % rows.length]!.id : null;
  }

  it("secuencias aleatorias", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 14 }), async (ops) => {
        await db.query(`DELETE FROM public.registro_sesiones WHERE alumno_id = ANY ($1)`, [ALS.map(alumno)]);
        for (const s of SESIONES) await sesion(s.id, s.al, HORAS[s.k]!, s.k % 2 ? "COMPLETADA" : "EN_CURSO");

        for (const o of ops) {
          if (o.t === "insertar") {
            await db.exec(`INSERT INTO public.registro_series ${COLS} VALUES ${o.filas.map(valores).join(",")} ON CONFLICT DO NOTHING`);
          } else if (o.t === "upsert") {
            await db.exec(`INSERT INTO public.registro_series ${COLS} VALUES ${valores(o.fila)}
              ON CONFLICT (sesion_id, ejercicio_id, numero_serie) DO UPDATE SET peso_kg = EXCLUDED.peso_kg, reps_hechas = EXCLUDED.reps_hechas, completada = true`);
          } else if (o.t === "editar" || o.t === "borrar") {
            const id = await serieN(o.idx);
            if (!id) continue;
            if (o.t === "borrar") await db.query(`DELETE FROM public.registro_series WHERE id = $1`, [id]);
            else await db.query(`UPDATE public.registro_series SET peso_kg = $2, reps_hechas = $3, completada = $4 WHERE id = $1`, [id, o.peso, o.reps, o.completada]);
          } else if (o.t === "estado") {
            await db.query(`UPDATE public.registro_sesiones SET estado = $2 WHERE id = $1`, [SESIONES[o.ses]!.id, o.estado]);
          } else if (o.t === "fecha") {
            await db.query(`UPDATE public.registro_sesiones SET fecha = now() - make_interval(hours => $2) WHERE id = $1`, [SESIONES[o.ses]!.id, o.horas]);
          } else {
            // Borra la sesión (sus series caen en cascada) y la vuelve a crear vacía para las ops que siguen.
            const s = SESIONES[o.ses]!;
            await db.query(`DELETE FROM public.registro_sesiones WHERE id = $1`, [s.id]);
            await sesion(s.id, s.al, HORAS[s.k]!);
          }
        }

        expect(await diferencias()).toEqual([]);
        const r = await comparar("postgres", null);
        expect(r.prs).toEqual(r.refPrs);
        expect(r.est).toEqual(r.refEst);
      }),
      { numRuns: 60, seed: 1452 },
    );
  }, 120_000);
});
