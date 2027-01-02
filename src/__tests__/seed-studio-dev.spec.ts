import { spawnSync } from "node:child_process";
import * as path from "node:path";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  ALUMNO_INACTIVO,
  DOLORES,
  MARCA_EMPATADA,
  ORG_ID,
  PREFIJO_ID,
  PROYECTO_DEV,
  PROYECTO_PRODUCCION,
  SIN_PESO,
  SIN_SEXO,
  construirPlan,
  construirSqlLectura,
  construirSqlOrg,
  construirSqlSiembra,
  construirUsuarios,
  crearClientesSupabase,
  ejecutarBorrado,
  ejecutarSiembra,
  idSeed,
  parsearArgs,
  type CrearUsuarioAuth,
} from "../../scripts/seed-studio-dev.mjs";
import { crearDbMigrada } from "./helpers/pglite-migrada";

const SCRIPT = path.resolve(__dirname, "../../scripts/seed-studio-dev.mjs");
const HOY = new Date().toISOString().slice(0, 10);
const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const EJERCICIOS = Array.from({ length: 12 }, (_, i) => uuid(0xa00 + i));
const REAL_COACH = uuid(0xe1);
const REAL_ALU = uuid(0xe2);
const REAL_PLAN = uuid(0xb1);
const REAL_DIA = uuid(0xc1);
const REAL_SES = uuid(0xd1);

// Datos reales (no sembrados) en la org GOZS: el script no los puede tocar.
const DATOS_REALES = `
  INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES
    ('${REAL_COACH}', 'coach@gozs.test', '{"rol":"ENTRENADOR"}'),
    ('${REAL_ALU}', 'alumna@gozs.test', '{"rol":"ALUMNO"}');
  UPDATE public.perfiles SET profesor_asignado_id = '${REAL_COACH}' WHERE id = '${REAL_ALU}';
  INSERT INTO public.ejercicios (id, nombre, codigo, genera_pr, usa_barra)
    SELECT id, 'Ejercicio ' || n, 'EJ-' || lpad(n::text, 2, '0'), true, n % 2 = 0
      FROM unnest(ARRAY[${EJERCICIOS.map((e) => `'${e}'::uuid`).join(",")}]) WITH ORDINALITY AS t(id, n);
  INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id) VALUES ('${REAL_PLAN}', 'Plan real', '${REAL_ALU}', '${REAL_COACH}');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES ('${REAL_DIA}', '${REAL_PLAN}', 'Día A', 1);
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado, finalizada_at) VALUES
    ('${REAL_SES}', '${REAL_ALU}', '${REAL_DIA}', 'COMPLETADA', now());
  INSERT INTO public.registro_series (sesion_id, alumno_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada) VALUES
    ('${REAL_SES}', '${REAL_ALU}', '${EJERCICIOS[0]}', 1, 40, 8, true);
`;

let db: PGlite;

async function consultar(sql: string) {
  const resultados = await db.exec(sql);
  const filas = resultados.at(-1)?.rows as Array<{ resultado: unknown }>;
  return filas[0]!.resultado;
}

/**
 * Simula la Admin API como la hace GoTrue (GOZS-1914): inserta la cuenta solo con el proveedor en
 * app_metadata y recién después escribe rol y organizacion_id con un UPDATE. Corren los triggers
 * reales (perfil + membresía).
 */
const crearUsuarioAuth: CrearUsuarioAuth = async (u) => {
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data) VALUES ($1, $2, $3, $4)`, [
    u.id,
    u.email,
    JSON.stringify({ provider: "email", providers: ["email"] }),
    JSON.stringify({ nombre_completo: u.nombre, ...(u.sexo ? { sexo: u.sexo } : {}), ...(u.peso ? { peso_corporal_kg: u.peso } : {}) }),
  ]);
  await db.query(`UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || $2::jsonb WHERE id = $1`, [
    u.id,
    JSON.stringify({ rol: u.rol, organizacion_id: u.organizacionId }),
  ]);
};

/** Deja dev como la corrida abortada: org sembrada y las 29 cuentas dadas de alta, sin datos. */
async function estadoParcial() {
  await consultar(construirSqlOrg());
  for (const u of [...staff, ...alumnos]) await crearUsuarioAuth({ ...u, organizacionId: ORG_ID });
}

async function rolesEnOrg() {
  const r = await db.query<{ rol: string; n: number }>(
    `SELECT rol::text, count(*)::int AS n FROM public.organizacion_miembros WHERE organizacion_id = $1 GROUP BY 1 ORDER BY 1`,
    [ORG_ID]
  );
  return r.rows;
}

const deps = () => ({ consultarSql: vi.fn(consultar), crearUsuarioAuth: vi.fn(crearUsuarioAuth) });

async function n(sql: string, params: unknown[] = []): Promise<number> {
  const r = await db.query<{ n: number }>(sql, params);
  return Number(r.rows[0]!.n);
}

/** Cantidad de filas por tabla de public/private/auth (para comparar antes y después). */
async function foto(): Promise<Record<string, number>> {
  const tablas = await db.query<{ t: string }>(
    `SELECT c.oid::regclass::text AS t FROM pg_class c
      WHERE c.relkind = 'r' AND c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace, 'auth'::regnamespace)
      ORDER BY 1`
  );
  const salida: Record<string, number> = {};
  for (const { t } of tablas.rows) salida[t] = await n(`SELECT count(*)::int AS n FROM ${t}`);
  return salida;
}

/** Huella de los datos reales: si cambia una fila no sembrada, cambia la huella. */
async function huellaReal(): Promise<string> {
  const r = await db.query<{ h: string }>(`
    SELECT md5(string_agg(x, '|' ORDER BY x)) AS h FROM (
      SELECT row_to_json(p)::text AS x FROM public.perfiles p WHERE id::text NOT LIKE '${PREFIJO_ID}-%'
      UNION ALL SELECT row_to_json(m)::text FROM public.organizacion_miembros m WHERE perfil_id::text NOT LIKE '${PREFIJO_ID}-%'
      UNION ALL SELECT row_to_json(s)::text FROM public.registro_series s WHERE id::text NOT LIKE '${PREFIJO_ID}-%'
      UNION ALL SELECT row_to_json(e)::text FROM public.ejercicios e
      UNION ALL SELECT row_to_json(o)::text FROM public.organizaciones o WHERE id <> '${ORG_ID}'
    ) t`);
  return r.rows[0]!.h;
}

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

const { staff, alumnos } = construirUsuarios();
const [HEAD_1] = staff;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones';`);
  await db.exec(DATOS_REALES);
}, 120_000);

describe("seed-studio-dev: seguridad antes de tocar la base", () => {
  it.each([PROYECTO_PRODUCCION, "otro-proyecto", "", undefined])("rechaza el proyecto %s sin consultar nada", async (ref) => {
    const d = deps();
    await expect(ejecutarSiembra({ projectRef: ref, ejecutar: true, hoy: HOY, ...d })).rejects.toThrow(/seed-studio/);
    await expect(ejecutarBorrado({ projectRef: ref, ejecutar: true, consultarSql: d.consultarSql })).rejects.toThrow(/seed-studio/);
    expect(d.consultarSql).not.toHaveBeenCalled();
    expect(d.crearUsuarioAuth).not.toHaveBeenCalled();
  });

  it("el CLI aborta con código ≠ 0 para producción sin tocar la red", () => {
    for (const args of [["--execute"], ["--borrar", "--execute"]]) {
      const r = spawnSync(process.execPath, [SCRIPT, ...args, "--project-ref", PROYECTO_PRODUCCION], {
        encoding: "utf8",
        env: { HARNESS_TELEMETRY: "0", NODE_ENV: "test", PATH: process.env.PATH ?? "" },
      });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/PRODUCCIÓN/);
    }
  });

  it("los clientes HTTP rechazan producción y crean usuarios con id fijo en el ref validado", async () => {
    expect(() => crearClientesSupabase({ projectRef: PROYECTO_PRODUCCION })).toThrow(/PRODUCCIÓN/);
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }));
    const clave = "sb_secret_dev_123";
    const c = crearClientesSupabase({ projectRef: PROYECTO_DEV, serviceRoleKey: clave, password: "x", fetchImpl: fetchImpl as never });
    await c.crearUsuarioAuth({ ...alumnos[3]!, organizacionId: ORG_ID });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://${PROYECTO_DEV}.supabase.co/auth/v1/admin/users`);
    expect(init.headers).toEqual({ "Content-Type": "application/json", apikey: clave });
    const cuerpo = JSON.parse(String(init.body));
    expect(cuerpo).toMatchObject({ id: alumnos[3]!.id, email_confirm: true, app_metadata: { rol: "ALUMNO", organizacion_id: ORG_ID } });
    // Alumno sin sexo ni peso: la metadata no los inventa.
    expect(cuerpo.user_metadata).toEqual({ nombre_completo: alumnos[3]!.nombre });
  });

  it("parsea argumentos con dry-run y siembra por defecto", () => {
    expect(parsearArgs([], { SUPABASE_PROJECT_REF: PROYECTO_DEV })).toEqual({
      ejecutar: false, borrar: false, projectRef: PROYECTO_DEV, hoy: undefined,
    });
    expect(parsearArgs(["--borrar", "--execute", "--hoy", "2027-01-02"], {})).toMatchObject({ ejecutar: true, borrar: true, hoy: "2027-01-02" });
    expect(() => parsearArgs(["--force"], {})).toThrow(/desconocido/);
  });

  it("todo lo sembrado lleva la marca 5eed1913- y los emails seed-", () => {
    const plan = construirPlan({ hoy: HOY, ejercicios: EJERCICIOS.map((id, i) => ({ id, usa_barra: i % 2 === 0 })) });
    for (const { filas } of plan.tablas) for (const f of filas) expect(f.id.startsWith(`${PREFIJO_ID}-`)).toBe(true);
    for (const u of [...staff, ...alumnos]) {
      expect(u.id.startsWith(`${PREFIJO_ID}-`)).toBe(true);
      expect(u.email).toMatch(/^seed-/);
    }
    // Determinista: la misma fecha da el mismo plan.
    expect(construirPlan({ hoy: HOY, ejercicios: EJERCICIOS.map((id, i) => ({ id, usa_barra: i % 2 === 0 })) })).toEqual(plan);
  });
});

describe("seed-studio-dev: siembra en la base migrada (PGlite)", () => {
  let huellaInicial: string;
  let fotoSembrada: Record<string, number>;

  it("dry-run lee y muestra el plan sin escribir nada", async () => {
    huellaInicial = await huellaReal();
    const antes = await foto();
    const d = deps();
    const r = await ejecutarSiembra({ projectRef: PROYECTO_DEV, hoy: HOY, ...d });
    expect(r.ejecutado).toBe(false);
    expect(r.usuariosNuevos).toBe(29);
    expect(r.plan["public.registro_sesiones"]).toBeGreaterThanOrEqual(20 * 8);
    expect(d.crearUsuarioAuth).not.toHaveBeenCalled();
    expect(await foto()).toEqual(antes);
  });

  it("siembra: org propia con 2 head coach, 2 entrenadores y 25 alumnos; 20 con rutina y 5 sin", async () => {
    const r = await ejecutarSiembra({ projectRef: PROYECTO_DEV, ejecutar: true, hoy: HOY, ...deps() });
    expect(r.ejecutado).toBe(true);
    fotoSembrada = await foto();

    const roles = await db.query<{ rol: string; n: number }>(
      `SELECT rol::text, count(*)::int AS n FROM public.organizacion_miembros WHERE organizacion_id = $1 GROUP BY 1 ORDER BY 1`,
      [ORG_ID]
    );
    expect(roles.rows).toEqual([
      { rol: "ALUMNO", n: 25 },
      { rol: "COACH", n: 2 },
      { rol: "HEAD_COACH", n: 2 },
    ]);
    const conRutina = await n(
      `SELECT count(DISTINCT alumno_id)::int AS n FROM public.planes_entrenamiento WHERE organizacion_id = $1 AND tipo = 'DE_ALUMNO'`,
      [ORG_ID]
    );
    expect(conRutina).toBe(20);
    // Cada rutina: al menos 6 ejercicios con 3 o 4 series.
    const rutinas = await db.query<{ ejercicios: number; min_series: number; max_series: number }>(
      `SELECT count(*)::int AS ejercicios, min(e.series) AS min_series, max(e.series) AS max_series
         FROM public.planes_entrenamiento p JOIN public.dias_rutina d ON d.plan_id = p.id
         JOIN public.ejercicios_en_rutina e ON e.dia_id = d.id
        WHERE p.organizacion_id = $1 GROUP BY p.id`,
      [ORG_ID]
    );
    expect(rutinas.rows).toHaveLength(20);
    for (const f of rutinas.rows) {
      expect(f.ejercicios).toBeGreaterThanOrEqual(6);
      expect(f.min_series).toBeGreaterThanOrEqual(3);
      expect(f.max_series).toBeLessThanOrEqual(4);
    }
    // Todo lo del studio quedó en la org sembrada.
    expect(await n(`SELECT count(*)::int AS n FROM public.registro_series WHERE id::text LIKE '${PREFIJO_ID}-%' AND organizacion_id <> $1`, [ORG_ID])).toBe(0);
  });

  it("historial: 8 a 16 sesiones completadas por alumno con rutina, en ≥ 4 semanas, con cargas progresivas", async () => {
    const hist = await db.query<{ alumno_id: string; n: number; dias: number }>(
      `SELECT alumno_id, count(*)::int AS n, (max(fecha)::date - min(fecha)::date) AS dias
         FROM public.registro_sesiones WHERE organizacion_id = $1 AND estado = 'COMPLETADA' GROUP BY 1`,
      [ORG_ID]
    );
    expect(hist.rows).toHaveLength(20);
    for (const f of hist.rows) {
      expect(f.n).toBeGreaterThanOrEqual(8);
      expect(f.n).toBeLessThanOrEqual(16);
      expect(f.dias).toBeGreaterThanOrEqual(28);
    }
    expect(new Set(hist.rows.map((f) => f.n)).size).toBeGreaterThan(1);
    // Progresiva: por alumno y ejercicio, la carga de la última sesión ≥ la de la primera y alguna sube.
    const prog = await db.query<{ primera: number; ultima: number }>(
      `SELECT (array_agg(s.peso_kg ORDER BY r.fecha))[1]::float AS primera,
              (array_agg(s.peso_kg ORDER BY r.fecha DESC))[1]::float AS ultima
         FROM public.registro_series s JOIN public.registro_sesiones r ON r.id = s.sesion_id
        WHERE s.organizacion_id = $1 AND s.numero_serie = 1 GROUP BY s.alumno_id, s.ejercicio_id`,
      [ORG_ID]
    );
    for (const f of prog.rows) expect(f.ultima).toBeGreaterThanOrEqual(f.primera);
    expect(prog.rows.filter((f) => f.ultima > f.primera).length).toBeGreaterThan(prog.rows.length / 2);
    // Reps y RPE en rango coherente.
    const rango = await db.query<{ min_r: number; max_r: number; min_p: number }>(
      `SELECT min(reps_hechas) AS min_r, max(reps_hechas) AS max_r, min(peso_kg)::float AS min_p
         FROM public.registro_series WHERE organizacion_id = $1`,
      [ORG_ID]
    );
    expect(rango.rows[0]).toMatchObject({ min_r: 6, max_r: 10 });
    expect(rango.rows[0]!.min_p).toBeGreaterThan(0);
  });

  it("la vista Ranking devuelve filas, con marcas en varios ejercicios y un empate", async () => {
    const r = await como<{ v: { ejercicio_id: string; filas: Array<{ alumno_id: string; peso_kg: number }> } }>(
      HEAD_1!.id,
      `SELECT public.vista_ranking() AS v`
    );
    expect(r.rows[0]!.v.filas.length).toBeGreaterThan(0);
    const ejerciciosConMarca = await n(
      `SELECT count(DISTINCT ejercicio_id)::int AS n FROM private.marcas_alumno_ejercicio m
         JOIN public.organizacion_miembros o ON o.perfil_id = m.alumno_id AND o.organizacion_id = $1`,
      [ORG_ID]
    );
    expect(ejerciciosConMarca).toBeGreaterThanOrEqual(6);

    const lectura = (await consultar(construirSqlLectura())) as { ejercicios: Array<{ id: string }> };
    const empate = await como<{ v: { filas: Array<{ alumno_id: string; peso_kg: number }> } }>(
      HEAD_1!.id,
      `SELECT public.vista_ranking($1::uuid) AS v`,
      [lectura.ejercicios[0]!.id]
    );
    const pesos = new Map(empate.rows[0]!.v.filas.map((f) => [f.alumno_id, Number(f.peso_kg)]));
    const [a, b] = MARCA_EMPATADA.map((i) => pesos.get(alumnos[i]!.id));
    expect(a).toBeDefined();
    expect(a).toBe(b);
  });

  it("casos de negocio: sexo/peso, activo e inactivo, cuestionarios y dolores", async () => {
    const perfiles = await db.query<{ id: string; sexo: string | null; peso: number | null; estado_cuenta: string; cuestionario_requerido: boolean }>(
      `SELECT id, sexo, peso_corporal_kg::float AS peso, estado_cuenta, cuestionario_requerido FROM public.perfiles WHERE id = ANY($1)`,
      [alumnos.map((a) => a.id)]
    );
    const por = new Map(perfiles.rows.map((p) => [p.id, p]));
    for (const i of SIN_SEXO) expect(por.get(alumnos[i]!.id)!.sexo).toBeNull();
    for (const i of SIN_PESO) expect(por.get(alumnos[i]!.id)!.peso).toBeNull();
    expect(perfiles.rows.filter((p) => p.sexo && p.peso).length).toBeGreaterThan(15);
    expect(por.get(alumnos[ALUMNO_INACTIVO]!.id)!.estado_cuenta).toBe("BAJA_ADMINISTRATIVA");
    expect(perfiles.rows.filter((p) => p.estado_cuenta === "ACTIVO")).toHaveLength(24);

    const completos = await n(`SELECT count(*)::int AS n FROM public.alumno_cuestionario_inicial WHERE organizacion_id = $1`, [ORG_ID]);
    const pendientes = perfiles.rows.filter((p) => p.cuestionario_requerido).length;
    expect(completos).toBeGreaterThan(0);
    expect(pendientes).toBeGreaterThan(0);
    expect(completos + pendientes).toBe(25);

    const dolores = await db.query<{ zona_articular: string; eva: number; fecha_reporte: string }>(
      `SELECT zona_articular, eva, fecha_reporte::text FROM public.alumno_historial_dolor WHERE organizacion_id = $1`,
      [ORG_ID]
    );
    expect(dolores.rows).toHaveLength(DOLORES.length);
    expect(dolores.rows.length).toBeGreaterThanOrEqual(4);
    expect(new Set(dolores.rows.map((d) => d.zona_articular)).size).toBe(dolores.rows.length);
    expect(new Set(dolores.rows.map((d) => d.eva)).size).toBeGreaterThan(2);
    expect(new Set(dolores.rows.map((d) => d.fecha_reporte)).size).toBe(dolores.rows.length);
  });

  it("casos de negocio: cobros en todos los estados y clases con y sin reservas", async () => {
    const cobros = await db.query<{ caso: string; n: number }>(
      `SELECT CASE
                WHEN c.id IS NULL THEN 'SIN_COBRO_INICIAL'
                WHEN p.estado = 'PENDIENTE' AND p.informado_por IS NOT NULL THEN 'POR_CONFIRMAR'
                ELSE c.estado END AS caso, count(*)::int AS n
         FROM public.contrataciones k
         LEFT JOIN public.cobros c ON c.contratacion_id = k.id
         LEFT JOIN public.pagos p ON p.cobro_id = c.id
        WHERE k.organizacion_id = $1 GROUP BY 1 ORDER BY 1`,
      [ORG_ID]
    );
    expect(Object.fromEntries(cobros.rows.map((f) => [f.caso, f.n]))).toEqual({
      PAGADO: 8, PENDIENTE: 5, POR_CONFIRMAR: 3, VENCIDO: 5, SIN_COBRO_INICIAL: 1,
    });
    const confirmados = await n(`SELECT count(*)::int AS n FROM public.pagos WHERE organizacion_id = $1 AND estado = 'CONFIRMADO'`, [ORG_ID]);
    expect(confirmados).toBe(8);

    const clases = await db.query<{ estado: string; reservas: string[] }>(
      `SELECT c.estado, coalesce(array_agg(DISTINCT r.estado) FILTER (WHERE r.id IS NOT NULL), '{}') AS reservas
         FROM public.clases c LEFT JOIN public.reservas r ON r.clase_id = c.id
        WHERE c.organizacion_id = $1 GROUP BY c.id, c.estado`,
      [ORG_ID]
    );
    const todas = clases.rows.flatMap((c) => c.reservas);
    expect(todas).toEqual(expect.arrayContaining(["ANOTADO", "AUSENTE", "CANCELADO"]));
    expect(clases.rows.some((c) => c.reservas.length === 0 && c.estado === "PROGRAMADA")).toBe(true);
    expect(clases.rows.some((c) => c.estado === "CANCELADA")).toBe(true);
  });

  it("idempotencia: re-ejecutar no duplica ni crea cuentas, y no toca datos reales", async () => {
    const d = deps();
    const r = await ejecutarSiembra({ projectRef: PROYECTO_DEV, ejecutar: true, hoy: HOY, ...d });
    expect(d.crearUsuarioAuth).not.toHaveBeenCalled();
    expect(r.usuariosNuevos).toBe(0);
    for (const [tabla, filas] of Object.entries(r.insertadas ?? {})) expect({ tabla, filas }).toEqual({ tabla, filas: 0 });
    expect(await foto()).toEqual(fotoSembrada);
    expect(await huellaReal()).toBe(huellaInicial);
  });

  it("aborta si una cuenta sembrada quedó en otra organización (no la mueve)", async () => {
    const plan = construirPlan({ hoy: HOY, ejercicios: EJERCICIOS.map((id, i) => ({ id, usa_barra: i % 2 === 0 })) });
    const ajena = { ...plan, perfiles: [...plan.perfiles, { id: REAL_ALU }] };
    await expect(consultar(construirSqlSiembra(ajena))).rejects.toThrow(/no son miembros/);
  });

  it("limpieza: el borrado aborta si la org tiene un miembro no sembrado", async () => {
    const extra = uuid(0xe9);
    await db.exec(`INSERT INTO auth.users (id, email, raw_app_meta_data)
      VALUES ('${extra}', 'intruso@gozs.test', '{"rol":"ALUMNO","organizacion_id":"${ORG_ID}"}')`);
    await expect(ejecutarBorrado({ projectRef: PROYECTO_DEV, ejecutar: true, consultarSql: consultar })).rejects.toThrow(/no sembrados/);
    expect(await n(`SELECT count(*)::int AS n FROM public.registro_sesiones WHERE organizacion_id = $1`, [ORG_ID])).toBeGreaterThan(0);
    await db.exec(`DELETE FROM auth.users WHERE id = '${extra}'`);
  });

  it("limpieza: dry-run informa sin borrar; --execute borra solo lo sembrado", async () => {
    const antes = await foto();
    const dry = await ejecutarBorrado({ projectRef: PROYECTO_DEV, consultarSql: consultar });
    expect(dry.ejecutado).toBe(false);
    expect(dry.usuarios).toBe(29);
    expect(dry.tablas["registro_series"] ?? dry.tablas["public.registro_series"]).toBeGreaterThan(0);
    expect(await foto()).toEqual(antes);

    await ejecutarBorrado({ projectRef: PROYECTO_DEV, ejecutar: true, consultarSql: consultar });
    expect(await n(`SELECT count(*)::int AS n FROM auth.users WHERE id::text LIKE '${PREFIJO_ID}-%'`)).toBe(0);
    expect(await n(`SELECT count(*)::int AS n FROM public.organizaciones WHERE id = $1`, [ORG_ID])).toBe(0);
    expect(await n(`SELECT count(*)::int AS n FROM public.perfiles WHERE id::text LIKE '${PREFIJO_ID}-%'`)).toBe(0);
    expect(await huellaReal()).toBe(huellaInicial);
    expect(await n(`SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`, [REAL_SES])).toBe(1);
    expect(await n(`SELECT count(*)::int AS n FROM private.marcas_alumno_ejercicio WHERE alumno_id = $1`, [REAL_ALU])).toBe(1);
  });

  it("tras borrar, se puede volver a sembrar igual", async () => {
    await ejecutarSiembra({ projectRef: PROYECTO_DEV, ejecutar: true, hoy: HOY, ...deps() });
    const despues = await foto();
    // Los contadores sembrados coinciden con la primera siembra (ids deterministas).
    for (const t of ["public.registro_series", "public.registro_sesiones", "public.cobros", "public.reservas"]) {
      expect({ t, n: despues[t] }).toEqual({ t, n: fotoSembrada[t] });
    }
    expect(idSeed("org")).toBe(ORG_ID);
  });
  it("estado parcial (GOZS-1914): cuentas del alta real y org sin datos; --execute completa con los conteos del dry-run", async () => {
    await ejecutarBorrado({ projectRef: PROYECTO_DEV, ejecutar: true, consultarSql: consultar });
    await estadoParcial();
    // Así quedó dev: el alta solo dejó miembros al staff (los alumnos no cambian de rol).
    expect(await rolesEnOrg()).toEqual([
      { rol: "COACH", n: 2 },
      { rol: "HEAD_COACH", n: 2 },
    ]);

    const dry = await ejecutarSiembra({ projectRef: PROYECTO_DEV, hoy: HOY, ...deps() });
    expect(dry).toMatchObject({ usuariosNuevos: 0, usuariosExistentes: 29 });
    const d = deps();
    const r = await ejecutarSiembra({ projectRef: PROYECTO_DEV, ejecutar: true, hoy: HOY, ...d });
    expect(d.crearUsuarioAuth).not.toHaveBeenCalled();
    expect(await rolesEnOrg()).toEqual([
      { rol: "ALUMNO", n: 25 },
      { rol: "COACH", n: 2 },
      { rol: "HEAD_COACH", n: 2 },
    ]);
    expect(r.insertadas?.["public.organizacion_miembros"]).toBe(25);
    for (const [tabla, filas] of Object.entries(dry.plan)) {
      if (tabla.startsWith("public.perfiles") || tabla === "public.organizacion_miembros") continue;
      expect({ tabla, filas: r.insertadas?.[tabla] }).toEqual({ tabla, filas });
    }
    // La baja del alumno inactivo llega a su membresía; los roles de perfil no cambian.
    const inactivo = await db.query<{ estado: string }>(`SELECT estado FROM public.organizacion_miembros WHERE perfil_id = $1`, [
      alumnos[ALUMNO_INACTIVO]!.id,
    ]);
    expect(inactivo.rows[0]?.estado).toBe("BAJA");
    expect(await n(`SELECT count(*)::int AS n FROM public.perfiles WHERE id = ANY($1) AND rol = 'ALUMNO'`, [alumnos.map((a) => a.id)])).toBe(25);
    expect(await n(`SELECT count(*)::int AS n FROM public.perfiles WHERE id = $1 AND rol = 'ADMIN'`, [HEAD_1!.id])).toBe(1);
    expect(await huellaReal()).toBe(huellaInicial);
  });

  it("estado parcial (GOZS-1914): --borrar --execute elimina cuentas y org sin tocar datos ajenos", async () => {
    await ejecutarBorrado({ projectRef: PROYECTO_DEV, ejecutar: true, consultarSql: consultar });
    await estadoParcial();
    const r = await ejecutarBorrado({ projectRef: PROYECTO_DEV, ejecutar: true, consultarSql: consultar });
    expect(r.usuarios).toBe(29);
    expect(await n(`SELECT count(*)::int AS n FROM auth.users WHERE id::text LIKE '${PREFIJO_ID}-%'`)).toBe(0);
    expect(await n(`SELECT count(*)::int AS n FROM public.perfiles WHERE id::text LIKE '${PREFIJO_ID}-%'`)).toBe(0);
    expect(await n(`SELECT count(*)::int AS n FROM public.organizaciones WHERE id = $1`, [ORG_ID])).toBe(0);
    expect(await huellaReal()).toBe(huellaInicial);
    expect(await n(`SELECT count(*)::int AS n FROM public.registro_series WHERE sesion_id = $1`, [REAL_SES])).toBe(1);
  });
});
