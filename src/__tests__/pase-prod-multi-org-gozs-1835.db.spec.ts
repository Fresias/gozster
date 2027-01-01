import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { aplicarMigracion, listarMigraciones, MIGRATIONS_DIR, STUBS } from "./helpers/pglite-migrada";

// GOZS-1835 · Ensayo del pase multi-org a prod. Prod tiene hasta 20261231245000; el pase aplica
// 20261231246000…272000. Dev ya las tiene y no tiene la réplica de prod (GOZS-1771 cancelada), así que
// el antes/después se ensaya acá: base migrada hasta 245000 + datos sintéticos con la forma de prod
// (Gonzalo, Gabriel ADMIN que también entrena, alumnos con sesiones, series, planes, cobros, pagos y chat),
// foto con scripts/pase-multi-org/2-foto.sql, las 24 migraciones y otra foto. Sin datos reales.

const PRIMERA_PENDIENTE = "20261231246000";
// El pase es un conjunto cerrado: las migraciones posteriores (p. ej. 274000, GOZS-1871) van en otro pase.
const ULTIMA_DEL_PASE = "20261231272000";
const PASE = path.resolve(__dirname, "../../scripts/pase-multi-org");
const sqlPase = (f: string) => fs.readFileSync(path.join(PASE, f), "utf-8");

const GONZALO = "f4819866-b758-424e-90b2-555b7887c601";
const uid = (n: number) => `18350000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const GABRIEL = uid(1); // único ADMIN distinto de Gonzalo, también entrena, alumno de Gonzalo
const AL1 = uid(2);
const AL2 = uid(3);
const AL_BAJA = uid(4); // baja administrativa (soft-delete)
const AL_HUERFANO = uid(5); // sin profesor asignado
const COACH_EXTRA = uid(6); // solo en el escenario "prod con otro ENTRENADOR"
const AL_COACH = uid(7); // alumno de COACH_EXTRA
const HC_NUEVA = uid(9);
const AL_NUEVA = uid(10);

type Persona = [id: string, rol: string, profesor: string | null, tambienEntrena: boolean, baja: boolean];

async function basePrevia(): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(STUBS);
  for (const f of listarMigraciones().filter((f) => f < PRIMERA_PENDIENTE)) {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf-8"));
  }
  return db;
}

async function aplicarPase(db: PGlite) {
  const pendientes = listarMigraciones().filter((f) => f >= PRIMERA_PENDIENTE && f.slice(0, ULTIMA_DEL_PASE.length) <= ULTIMA_DEL_PASE);
  for (const f of pendientes) await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf-8"));
  return pendientes;
}

/** Datos con la forma de prod antes del pase (esquema sin organizaciones). */
async function sembrar(db: PGlite, gonzaloRol: string, extra: Persona[] = []) {
  const personas: Persona[] = [
    [GONZALO, gonzaloRol, GONZALO, true, false],
    [GABRIEL, "ADMIN", GONZALO, true, false],
    [AL1, "ALUMNO", GONZALO, false, false],
    [AL2, "ALUMNO", GONZALO, false, false],
    [AL_BAJA, "ALUMNO", GONZALO, false, true],
    [AL_HUERFANO, "ALUMNO", null, false, false],
    ...extra,
  ];
  await db.query(`DELETE FROM public.perfiles WHERE NOT (id = ANY($1::uuid[]))`, [personas.map((p) => p[0])]);
  for (const [id, rol] of personas) {
    const email = `${id.slice(-4)}@t1835.invalid`;
    await db.query(
      `INSERT INTO auth.users (id, email) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`,
      [id, email],
    );
    await db.query(
      `INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia)
       VALUES ($1, $2, $3, $4::public.rol_usuario, 'ACTIVA')
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol`,
      [id, email, `Persona ${id.slice(-2)}`, rol],
    );
  }
  for (const [id, , profesor, tambien, baja] of personas) {
    await db.query(
      `UPDATE public.perfiles SET profesor_asignado_id = $2, tambien_entrena = $3,
         estado_cuenta = CASE WHEN $4 THEN 'BAJA_ADMINISTRATIVA' ELSE estado_cuenta END,
         fecha_baja = CASE WHEN $4 THEN '2026-12-01T12:00:00Z'::timestamptz ELSE NULL END
       WHERE id = $1`,
      [id, profesor, tambien, baja],
    );
  }
  const ej = (await db.query<{ id: string }>(`SELECT id FROM public.ejercicios WHERE creado_por IS NULL ORDER BY id LIMIT 1`)).rows[0]!.id;
  const conDatos = [GABRIEL, AL1, AL2, AL_BAJA, ...extra.filter((p) => p[1] === "ALUMNO").map((p) => p[0])];
  for (const [i, al] of conDatos.entries()) {
    const coach = personas.find((p) => p[0] === al)![2] ?? GONZALO;
    const plan = (await db.query<{ id: string }>(
      `INSERT INTO public.planes_entrenamiento (profesor_id, alumno_id, nombre) VALUES ($1, $2, $3) RETURNING id`,
      [coach, al, `Plan ${i}`],
    )).rows[0]!.id;
    const dia = (await db.query<{ id: string }>(
      `INSERT INTO public.dias_rutina (plan_id, nombre, orden) VALUES ($1, 'Día 1', 1) RETURNING id`, [plan],
    )).rows[0]!.id;
    await db.query(
      `INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones) VALUES ($1, $2, 1, 3, '10')`,
      [dia, ej],
    );
    for (const dias of [20, 10]) {
      const ses = (await db.query<{ id: string }>(
        `INSERT INTO public.registro_sesiones (alumno_id, dia_id, fecha, duracion_minutos, estado, finalizada_at)
         VALUES ($1, $2, now() - make_interval(days => $3), 45, 'COMPLETADA', now() - make_interval(days => $3))
         RETURNING id`,
        [al, dia, dias],
      )).rows[0]!.id;
      for (const n of [1, 2]) {
        await db.query(
          `INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, alumno_id)
           VALUES ($1, $2, $3, $4, 10, 8, true, $5)`,
          [ses, ej, n, 40 + i * 5 + n, al],
        );
      }
    }
    const contr = (await db.query<{ id: string }>(
      `INSERT INTO public.contrataciones (alumno_id, dia_vencimiento, fecha_inicio, fecha_fin, precio_pactado)
       VALUES ($1, 10, current_date - 30, current_date + 30, 30000) RETURNING id`, [al],
    )).rows[0]!.id;
    const cobro = (await db.query<{ id: string }>(
      `INSERT INTO public.cobros (contratacion_id, alumno_id, periodo, monto, fecha_vencimiento)
       VALUES ($1, $2, date_trunc('month', current_date)::date, 30000, current_date + 10) RETURNING id`, [contr, al],
    )).rows[0]!.id;
    await db.query(
      `INSERT INTO public.pagos (contratacion_id, alumno_id, monto, medio_pago, idempotency_key, cobro_id)
       VALUES ($1, $2, 30000, 'EFECTIVO', $3, $4)`, [contr, al, `t1835-${i}`, cobro],
    );
    const conv = (await db.query<{ id: string }>(
      `INSERT INTO public.conversaciones (alumno_id) VALUES ($1) RETURNING id`, [al],
    )).rows[0]!.id;
    await db.query(`INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido) VALUES ($1, $2, 'Hola'), ($1, $3, 'Buenas')`, [conv, al, coach]);
    await db.query(`INSERT INTO public.alumno_actividades (alumno_id, actividad) VALUES ($1, 'RUTINAS')`, [al]);
  }
}

type FilaFoto = { tipo: string; clave: string; filas: string | number; huella: string };
async function foto(db: PGlite) {
  const r = await db.query<FilaFoto>(sqlPase("2-foto.sql"));
  // La foto tiene que medir algo: una huella nula haría pasar cualquier comparación.
  for (const f of r.rows) if (f.huella == null || f.filas == null) throw new Error(`foto sin huella: ${f.clave}`);
  return new Map(r.rows.map((f) => [`${f.tipo}|${f.clave}`, { filas: Number(f.filas), huella: f.huella }]));
}

function diferencias(antes: Map<string, { filas: number; huella: string }>, despues: Map<string, { filas: number; huella: string }>) {
  const cambiadas: Record<string, { antes: number; despues: number }> = {};
  const perdidas: string[] = [];
  for (const [k, a] of antes) {
    const d = despues.get(k);
    if (!d) perdidas.push(k);
    else if (d.huella !== a.huella) cambiadas[k] = { antes: a.filas, despues: d.filas };
  }
  const nuevas = [...despues.keys()].filter((k) => !antes.has(k)).sort();
  return { cambiadas, perdidas, nuevas };
}

async function postcheck(db: PGlite) {
  const r = await db.query<{ chequeo: string; ok: boolean; detalle: string | null }>(sqlPase("3-postcheck.sql"));
  return Object.fromEntries(r.rows.map((f) => [f.chequeo, f.ok]));
}

async function como<T>(db: PGlite, sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

/** Filas completas (sin organizacion_id) por clave, para explicar columna a columna lo que cambió. */
async function filas(db: PGlite, tabla: string, clave: string) {
  const r = await db.query<{ k: string; f: Record<string, unknown> }>(
    `SELECT ${clave}::text AS k, to_jsonb(t) - 'organizacion_id' AS f FROM ${tabla} t`,
  );
  return new Map(r.rows.map((x) => [x.k, x.f]));
}

function cambiosPorFila(a: Map<string, Record<string, unknown>>, d: Map<string, Record<string, unknown>>) {
  const out: Record<string, Record<string, [unknown, unknown]>> = {};
  for (const [k, fa] of a) {
    const fd = d.get(k) ?? {};
    for (const c of new Set([...Object.keys(fa), ...Object.keys(fd)])) {
      if (JSON.stringify(fa[c]) !== JSON.stringify(fd[c])) (out[k] ??= {})[c] = [fa[c], fd[c]];
    }
  }
  return out;
}

describe.each(["ENTRENADOR", "ADMIN"])("GOZS-1835 · pase multi-org con Gonzalo %s en prod", (gonzaloRol) => {
  let db: PGlite;
  let antes: Map<string, { filas: number; huella: string }>;
  let despues: Map<string, { filas: number; huella: string }>;
  let perfilesAntes: Map<string, Record<string, unknown>>;
  let directorioAntes: Map<string, Record<string, unknown>>;
  let precheck: Record<string, number>;
  let pendientes: string[];

  beforeAll(async () => {
    db = await basePrevia();
    await sembrar(db, gonzaloRol);
    precheck = Object.fromEntries(
      (await db.query<{ chequeo: string; valor: string }>(sqlPase("1-precheck-prod.sql"))).rows.map((f) => [f.chequeo, Number(f.valor)]),
    );
    antes = await foto(db);
    perfilesAntes = await filas(db, "public.perfiles", "id");
    directorioAntes = await filas(db, "private.directorio_alumnos_resumen", "alumno_id");
    pendientes = await aplicarPase(db);
    despues = await foto(db);
  }, 300_000);

  it("el pase son las 24 migraciones 246000…272000 y el chequeo previo da luz verde", () => {
    expect(pendientes).toHaveLength(24);
    expect(pendientes[0]).toMatch(/^20261231246000_/);
    expect(pendientes.at(-1)).toMatch(/^20261231272000_/);
    expect(precheck).toMatchObject({
      gonzalo_existe: 1, admins_sin_gonzalo: 1, entrenadores_sin_gonzalo: 0, organizaciones_existe: 0, perfiles_total: 6,
    });
  });

  it("1a · una sola org GOZS, Gonzalo HEAD_COACH, Gabriel superadmin y el resto ALUMNO, nadie sin org", async () => {
    const chequeos = await postcheck(db);
    expect(chequeos).toEqual({
      una_sola_organizacion_gozs: true, gonzalo_head_coach_de_gozs: true, superadmin: true, sin_coaches: true,
      demas_perfiles_alumno_de_gozs: true, ningun_perfil_sin_organizacion: true, ningun_miembro_fuera_de_gozs: true,
      filas_de_negocio_con_org_gozs: true,
    });
    expect((await db.query(`SELECT user_id FROM public.platform_admins`)).rows).toEqual([{ user_id: GABRIEL }]);
    // El chequeo de filas sin org mide de verdad: una sesión sin organizacion_id lo pone en rojo.
    const conHueco = await db.transaction(async (tx) => {
      await tx.exec(`ALTER TABLE public.registro_sesiones ALTER COLUMN organizacion_id DROP NOT NULL;
        UPDATE public.registro_sesiones SET organizacion_id = NULL WHERE id = (SELECT min(id::text)::uuid FROM public.registro_sesiones)`);
      const r = (await tx.query<{ chequeo: string; ok: boolean }>(sqlPase("3-postcheck.sql"))).rows;
      await tx.rollback();
      return Object.fromEntries(r.map((f) => [f.chequeo, f.ok]));
    });
    expect(conHueco.filas_de_negocio_con_org_gozs).toBe(false);
    const m = (await db.query<{ perfil_id: string; rol: string; estado: string }>(
      `SELECT perfil_id, rol::text AS rol, estado FROM public.organizacion_miembros ORDER BY perfil_id`,
    )).rows;
    expect(Object.fromEntries(m.map((x) => [x.perfil_id, `${x.rol}/${x.estado}`]))).toEqual({
      [GONZALO]: "HEAD_COACH/ACTIVO", [GABRIEL]: "ALUMNO/ACTIVO", [AL1]: "ALUMNO/ACTIVO", [AL2]: "ALUMNO/ACTIVO",
      [AL_BAJA]: "ALUMNO/BAJA", [AL_HUERFANO]: "ALUMNO/ACTIVO",
    });
  });

  it("1b · cada alumno conserva exactamente sus sesiones y series, y cada fila queda en GOZS", async () => {
    const porAlumno = [...antes.keys()].filter((k) => k.startsWith("alumno:"));
    expect(porAlumno).toHaveLength(8); // 4 alumnos con datos × (sesiones, series)
    for (const k of porAlumno) expect(despues.get(k), k).toEqual(antes.get(k));
    const org = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
    for (const t of ["registro_sesiones", "registro_series"]) {
      const r = (await db.query<{ n: number; gozs: number }>(
        `SELECT count(*)::int AS n, count(*) FILTER (WHERE organizacion_id = $1)::int AS gozs FROM public.${t}`, [org],
      )).rows[0]!;
      expect(r.n, t).toBeGreaterThan(0);
      expect(r.gozs, t).toBe(r.n);
    }
  });

  it("1c · ninguna tabla pierde filas ni cambia valores; las diferencias son el espejo de rol y su caché, explicadas", async () => {
    const { cambiadas, perdidas, nuevas } = diferencias(antes, despues);
    expect(perdidas).toEqual([]);
    for (const [k, a] of antes) expect(despues.get(k)!.filas, k).toBeGreaterThanOrEqual(a.filas);
    // Tablas que crean las migraciones (vacías salvo las de organizaciones).
    expect(nuevas.every((k) => k.startsWith("tabla|"))).toBe(true);
    expect(nuevas).toEqual(expect.arrayContaining([
      "tabla|public.organizaciones", "tabla|public.organizacion_miembros", "tabla|public.platform_admins",
      "tabla|public.organizacion_features",
    ]));
    // Diferencias esperadas y explicadas. Ninguna en datos de entrenamiento, finanzas ni chat.
    // - perfiles: si Gonzalo era ENTRENADOR, el espejo de rol (248000, rol_usuario_de_org) lo deja en
    //   ADMIN porque es HEAD_COACH. Con Gonzalo ya ADMIN no cambia nada.
    // - private.directorio_alumnos_resumen: caché derivada que los triggers de perfiles recalculan
    //   (solo updated_at); se regenera también a diario por pg_cron.
    // - dias_rutina.repetible y organizacion_id son columnas nuevas y no entran en la huella.
    const esperadas = gonzaloRol === "ADMIN" ? [] : ["tabla|private.directorio_alumnos_resumen", "tabla|public.perfiles"];
    expect(Object.keys(cambiadas).sort()).toEqual(esperadas);
    for (const k of Object.keys(cambiadas)) expect(cambiadas[k]!.antes, k).toBe(cambiadas[k]!.despues);

    const cambiosPerfiles = cambiosPorFila(perfilesAntes, await filas(db, "public.perfiles", "id"));
    const esperado: Record<string, Record<string, [unknown, unknown]>> = {};
    if (gonzaloRol !== "ADMIN") {
      const upd = cambiosPerfiles[GONZALO]?.updated_at;
      esperado[GONZALO] = { rol: [gonzaloRol, "ADMIN"], ...(upd ? { updated_at: upd } : {}) };
    }
    expect(cambiosPerfiles).toEqual(esperado);

    const cambiosDirectorio = cambiosPorFila(directorioAntes, await filas(db, "private.directorio_alumnos_resumen", "alumno_id"));
    for (const [k, c] of Object.entries(cambiosDirectorio)) expect(Object.keys(c), `directorio ${k}`).toEqual(["updated_at"]);
  });

  it("1d · el superadmin crea otra org con su head coach y las dos quedan aisladas; un head coach no crea orgs", async () => {
    // El candado de segunda org (ADR-008 §2.4.4) está cerrado tras el pase: ni el superadmin crea.
    const cerrado = await como(db, GABRIEL, `SELECT public.crear_organizacion('Nueva', 'nueva') AS v`).catch((e: { code?: string }) => e.code);
    expect(cerrado).toBe("42501");
    await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);

    const hc = await como(db, GONZALO, `SELECT public.crear_organizacion('Otra', 'otra') AS v`).catch((e: { code?: string }) => e.code);
    expect(hc).toBe("42501");

    const nueva = (await como<{ v: string }>(db, GABRIEL, `SELECT public.crear_organizacion('Nueva', 'nueva') AS v`))[0]!.v;
    expect(nueva).toBeTruthy();
    // Alta del head coach y su alumno como lo hace la Edge Function (organizacion_id en app_metadata).
    for (const [id, rol, prof] of [[HC_NUEVA, "ADMIN", null], [AL_NUEVA, "ALUMNO", HC_NUEVA]] as const) {
      await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`,
        [id, `${id.slice(-4)}@t1835.invalid`, JSON.stringify({ rol, organizacion_id: nueva })]);
      await db.query(
        `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
         VALUES ($1, $2, 'Nueva', $3::public.rol_usuario, $4, 'ACTIVA')
         ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id`, [id, `${id.slice(-4)}@t1835.invalid`, rol, prof]);
    }
    const mNueva = (await db.query<{ perfil_id: string; rol: string }>(
      `SELECT perfil_id, rol::text AS rol FROM public.organizacion_miembros WHERE organizacion_id = $1 ORDER BY perfil_id`, [nueva],
    )).rows;
    expect(mNueva).toEqual([{ perfil_id: HC_NUEVA, rol: "HEAD_COACH" }, { perfil_id: AL_NUEVA, rol: "ALUMNO" }].sort((a, b) => a.perfil_id.localeCompare(b.perfil_id)));
    const sesNueva = (await db.query<{ id: string }>(
      `INSERT INTO public.registro_sesiones (alumno_id, fecha, estado, organizacion_id) VALUES ($1, now(), 'COMPLETADA', $2) RETURNING id`,
      [AL_NUEVA, nueva],
    )).rows[0]!.id;

    // Head coach de la org nueva: no ve nada de GOZS.
    for (const t of ["registro_sesiones", "registro_series", "planes_entrenamiento", "pagos", "cobros", "contrataciones", "mensajes", "conversaciones"]) {
      const r = await como<{ n: number }>(db, HC_NUEVA, `SELECT count(*)::int AS n FROM public.${t} WHERE organizacion_id <> $1`, [nueva]);
      expect(r[0]!.n, `HC nueva ve ${t} de GOZS`).toBe(0);
    }
    const perfilesHcNueva = (await como<{ id: string }>(db, HC_NUEVA, `SELECT id FROM public.perfiles ORDER BY id`)).map((r) => r.id);
    expect(perfilesHcNueva.filter((id) => ![HC_NUEVA, AL_NUEVA].includes(id))).toEqual([]);
    expect((await como(db, HC_NUEVA, `SELECT id FROM public.organizaciones WHERE slug = 'gozs'`))).toEqual([]);
    // Gonzalo (HEAD_COACH de GOZS): no ve nada de la org nueva, y sí lo suyo.
    const gozsVe = await como<{ n: number }>(db, GONZALO, `SELECT count(*)::int AS n FROM public.registro_sesiones WHERE id = $1`, [sesNueva]);
    expect(gozsVe[0]!.n).toBe(0);
    expect((await como<{ id: string }>(db, GONZALO, `SELECT id FROM public.perfiles WHERE id = ANY($1::uuid[])`, [[HC_NUEVA, AL_NUEVA]]))).toEqual([]);
    expect((await como<{ n: number }>(db, GONZALO, `SELECT count(*)::int AS n FROM public.registro_sesiones`))[0]!.n).toBe(8);
  });
});

describe("GOZS-1835 · si prod tuviera otro ENTRENADOR, el chequeo lo marca y 4-roles-solo-alumnos lo corrige", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await basePrevia();
    await sembrar(db, "ENTRENADOR", [
      [COACH_EXTRA, "ENTRENADOR", null, false, false],
      [AL_COACH, "ALUMNO", COACH_EXTRA, false, false],
    ]);
    await aplicarPase(db);
  }, 300_000);

  it("trampa: sin el script de roles el COACH sobrevive y 3-postcheck falla", async () => {
    const pre = await postcheck(db);
    expect(pre.sin_coaches).toBe(false);
    expect(pre.demas_perfiles_alumno_de_gozs).toBe(false);
  });

  it("con 4-roles-solo-alumnos todos pasan a ALUMNO, sus alumnos quedan con Gonzalo y es idempotente", async () => {
    const antes = await foto(db);
    await db.exec(sqlPase("4-roles-solo-alumnos.sql"));
    expect(Object.values(await postcheck(db)).every(Boolean)).toBe(true);
    const p = (await db.query<{ id: string; rol: string; profesor_asignado_id: string }>(
      `SELECT id, rol::text AS rol, profesor_asignado_id FROM public.perfiles WHERE id = ANY($1::uuid[]) ORDER BY id`, [[COACH_EXTRA, AL_COACH]],
    )).rows;
    expect(p).toEqual([
      { id: COACH_EXTRA, rol: "ALUMNO", profesor_asignado_id: GONZALO },
      { id: AL_COACH, rol: "ALUMNO", profesor_asignado_id: GONZALO },
    ]);
    // No toca datos de entrenamiento.
    const despues = await foto(db);
    for (const k of [...antes.keys()].filter((k) => k.startsWith("alumno:") || k.includes("registro_"))) {
      expect(despues.get(k), k).toEqual(antes.get(k));
    }
    const segunda = await foto(db);
    await db.exec(sqlPase("4-roles-solo-alumnos.sql"));
    expect(await foto(db)).toEqual(segunda);
  });
});
