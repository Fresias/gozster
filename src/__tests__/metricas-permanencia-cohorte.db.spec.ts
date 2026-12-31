import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// Métricas · «Alumnos que siguen»: public.obtener_permanencia_cohortes sobre Postgres real (PGlite).
// Dos organizaciones. GOZS: head coach, coach A, coach B y un coach que también entrena. PIRULO: head
// coach, coach y dos alumnos. Las fechas se siembran contra el mes en curso del gimnasio (Buenos Aires),
// así el spec vale cualquier día del año.

const MIGRACION = "20261231264000_metricas_permanencia_cohorte.sql";
const TZ = "America/Argentina/Buenos_Aires";
const uid = (n: number) => `26400000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const SUPER = uid(1);
const HC_G = uid(2);
const CO_A = uid(3);
const CO_B = uid(4);
const CO_ENTRENA = uid(5); // coach de GOZS que también entrena; su titular es el head coach
const HC_P = uid(6);
const CO_P = uid(7);

// Cohorte de hace 8 meses (completa: 6 meses cerrados).
const A1 = uid(0x11); // CO_A · sigue
const A2 = uid(0x12); // CO_A · baja en el primer instante del mes 2: sigue en el mes 1, no en el 2
const A3 = uid(0x13); // CO_B · baja en el mes 5: sigue hasta el mes 4
const A4 = uid(0x14); // CO_B · baja en el mismo mes del alta: no sigue en ninguno
const A5 = uid(0x15); // titular CO_B, apoyo CO_A · sigue
const A6 = uid(0x16); // CO_A · baja un segundo antes de que cierre el mes 1 (en UTC ya es el mes 2)
const A7 = uid(0x17); // CO_A · alta un segundo antes de que empiece ese mes: es de la cohorte anterior
const A8 = uid(0x18); // CO_A · baja en el mes 2; el último test lo reactiva
// Cohorte de hace 3 meses (incompleta: 2 meses cerrados).
const B1 = uid(0x21); // CO_A · sigue
const B2 = uid(0x22); // CO_A · baja en el mes 1
const B3 = uid(0x23); // CO_B · baja en el mes 2
// Bordes.
const D1 = uid(0x31); // CO_B · alta el mes pasado (0 meses cerrados)
const E1 = uid(0x32); // CO_A · alta este mes: todavía no es una cohorte
const F1 = uid(0x33); // CO_A · alta hace 13 meses: fuera de la ventana
// PIRULO, misma cohorte de hace 8 meses.
const P1 = uid(0x41); // sigue
const P2 = uid(0x42); // baja en el mes 1

/** Primer instante del mes que empezó hace `n` meses, en el calendario del gimnasio. */
const mes = (n: number) =>
  `((date_trunc('month', now() AT TIME ZONE '${TZ}') - interval '${n} months') AT TIME ZONE '${TZ}')`;

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;
/** `MES[n]`: «YYYY-MM-01» del mes que empezó hace `n` meses. */
const MES: Record<number, string> = {};

function como<T>(sub: string | null, sql: string, params: unknown[] = [], rol = "authenticated") {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

/** Código SQLSTATE del error, o "ok". */
async function codigo(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

type Fila = { cohorte: string; meses_cumplidos: number; altas: number; siguen: number[] };

const curva = async (sub: string, actividad: string | null = null) =>
  (
    await como<Fila>(
      sub,
      `SELECT cohorte::text AS cohorte, meses_cumplidos, altas, siguen FROM public.obtener_permanencia_cohortes($1)`,
      [actividad],
    )
  ).rows;

/** La fila de la cohorte que empezó hace `n` meses, sin el nombre del mes. */
async function cohorte(sub: string, n: number, actividad: string | null = null) {
  const fila = (await curva(sub, actividad)).find((f) => f.cohorte === MES[n]);
  if (!fila) throw new Error(`no vino la cohorte de hace ${n} meses`);
  return { altas: fila.altas, cumplidos: fila.meses_cumplidos, siguen: fila.siguen };
}

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string) {
  const email = `${id.slice(-4)}@t2640`;
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id,
    email,
    JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id`,
    [id, email, `Persona ${id.slice(-2)}`, rol, profesor],
  );
}

/** Fecha de alta y, si la hay, de baja (con la membresía y la cuenta que deja la baja administrativa). */
const fechar = (id: string, alta: string, baja: string | null = null) => `
  UPDATE public.perfiles
     SET created_at = ${alta},
         fecha_baja = ${baja ?? "NULL"},
         estado_membresia = '${baja ? "BAJA" : "ACTIVA"}',
         estado_cuenta = '${baja ? "BAJA_ADMINISTRATIVA" : "ACTIVO"}'
   WHERE id = '${id}';`;

beforeAll(async () => {
  db = await crearDbMigrada();
  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t2640')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo-2640') AS v`))
    .rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_A, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(CO_B, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(CO_ENTRENA, "ENTRENADOR", HC_G, ORG_GOZS);
  for (const a of [A1, A2, A6, A7, A8, B1, B2, E1, F1]) await altaUsuario(a, "ALUMNO", CO_A, ORG_GOZS);
  for (const a of [A3, A4, A5, B3, D1]) await altaUsuario(a, "ALUMNO", CO_B, ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(CO_P, "ENTRENADOR", null, ORG_PIRULO);
  for (const a of [P1, P2]) await altaUsuario(a, "ALUMNO", CO_P, ORG_PIRULO);

  // Las fechas van sin triggers: la baja real sella fecha_baja = now() y acá hace falta una baja pasada.
  await db.exec(`
    SET session_replication_role = replica;
    ${[HC_G, CO_A, CO_B, HC_P, CO_P].map((s) => fechar(s, `${mes(8)} + interval '1 day'`)).join("")}
    ${fechar(CO_ENTRENA, `${mes(8)} + interval '2 days'`)}
    UPDATE public.perfiles SET tambien_entrena = true WHERE id = '${CO_ENTRENA}';
    ${fechar(A1, `${mes(8)} + interval '10 days'`)}
    ${fechar(A2, `${mes(8)} + interval '2 days'`, mes(6))}
    ${fechar(A3, `${mes(8)} + interval '20 days'`, `${mes(3)} + interval '5 days'`)}
    ${fechar(A4, `${mes(8)} + interval '1 day'`, `${mes(8)} + interval '15 days'`)}
    ${fechar(A5, `${mes(8)} + interval '5 days'`)}
    UPDATE public.perfiles SET profesor_apoyo_id = '${CO_A}' WHERE id = '${A5}';
    ${fechar(A6, `${mes(8)} + interval '3 days'`, `${mes(6)} - interval '1 second'`)}
    ${fechar(A7, `${mes(8)} - interval '1 second'`)}
    ${fechar(A8, `${mes(8)} + interval '7 days'`, `${mes(6)} + interval '3 days'`)}
    ${fechar(B1, `${mes(3)} + interval '4 days'`)}
    ${fechar(B2, `${mes(3)} + interval '4 days'`, `${mes(2)} + interval '10 days'`)}
    ${fechar(B3, `${mes(3)} + interval '9 days'`, `${mes(1)} + interval '2 days'`)}
    ${fechar(D1, `${mes(1)} + interval '12 days'`)}
    ${fechar(E1, "now()")}
    ${fechar(F1, `${mes(13)} + interval '1 day'`)}
    ${fechar(P1, `${mes(8)} + interval '4 days'`)}
    ${fechar(P2, `${mes(8)} + interval '4 days'`, `${mes(7)} + interval '1 day'`)}
    SET session_replication_role = origin;
  `);

  // Actividades explícitas (con triggers: actualizan la proyección del directorio).
  await db.exec(`
    INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre) VALUES
      ('${A1}', 'BOXEO', 2, false), ('${A3}', 'BOXEO', 2, false),
      ('${A2}', 'FUNCIONAL', 2, false), ('${A5}', 'FUNCIONAL', 2, false),
      ('${P1}', 'BOXEO', 2, false);
    UPDATE public.organizacion_miembros SET ve_finanzas = false WHERE rol = 'COACH';
  `);

  for (const n of [0, 1, 3, 5, 8, 9, 12, 13]) {
    const r = await db.query<{ m: string }>(
      `SELECT to_char(date_trunc('month', now() AT TIME ZONE '${TZ}') - interval '${n} months', 'YYYY-MM-DD') AS m`,
    );
    MES[n] = r.rows[0]!.m;
  }
}, 240_000);

describe("obtener_permanencia_cohortes · forma y permisos de la función", () => {
  it("la siembra dejó a cada persona en su organización", async () => {
    const r = await db.query<{ org: string; n: number }>(
      `SELECT organizacion_id::text AS org, count(*)::int AS n FROM public.organizacion_miembros
       WHERE perfil_id::text LIKE '26400000-%' GROUP BY 1`,
    );
    const porOrg = Object.fromEntries(r.rows.map((f) => [f.org, f.n]));
    expect(porOrg[ORG_PIRULO]).toBe(4);
    // 18 sembrados más el superadmin, que tiene su membresía en GOZS (ADR-008, excepción documentada).
    expect(porOrg[ORG_GOZS]).toBe(19);
  });

  it("es SECURITY INVOKER, con search_path fijo, sin acceso para anon y con acceso para authenticated", async () => {
    const r = await db.query<{ definer: boolean; config: string[] | null; anon: boolean; auth: boolean; svc: boolean }>(`
      SELECT p.prosecdef AS definer, p.proconfig AS config,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
             has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc
      FROM pg_proc p WHERE p.oid = 'public.obtener_permanencia_cohortes(text)'::regprocedure`);
    expect(r.rows[0]).toEqual({ definer: false, config: ['search_path=""'], anon: false, auth: true, svc: true });
  });

  it("no nombra auth.uid() ni auth.role(): la identidad sale de los helpers (GOZS-1826)", async () => {
    const r = await db.query<{ def: string }>(
      `SELECT pg_get_functiondef('public.obtener_permanencia_cohortes(text)'::regprocedure) AS def`,
    );
    expect(r.rows[0]!.def).not.toMatch(/auth\.(uid|role)\(\)/);
    expect(r.rows[0]!.def).toContain("private.uid_actual()");
    // Una pasada por perfiles con conteos filtrados: sin LATERAL ni una subconsulta por mes.
    expect(r.rows[0]!.def).not.toMatch(/\bLATERAL\b/i);
  });

  it("la migración se reaplica sin error y deja los mismos permisos", async () => {
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    const r = await db.query<{ anon: boolean; auth: boolean }>(`
      SELECT has_function_privilege('anon', 'public.obtener_permanencia_cohortes(text)', 'EXECUTE') AS anon,
             has_function_privilege('authenticated', 'public.obtener_permanencia_cohortes(text)', 'EXECUTE') AS auth`);
    expect(r.rows[0]).toEqual({ anon: false, auth: true });
  });

  it("devuelve los 12 últimos meses cerrados, del más viejo al más nuevo, con sus meses cumplidos", async () => {
    const filas = await curva(HC_G);
    expect(filas).toHaveLength(12);
    expect(filas[0]!.cohorte).toBe(MES[12]);
    expect(filas[11]!.cohorte).toBe(MES[1]);
    expect(filas.map((f) => f.cohorte)).toEqual([...filas.map((f) => f.cohorte)].sort());
    expect(filas.map((f) => f.meses_cumplidos)).toEqual([6, 6, 6, 6, 6, 6, 5, 4, 3, 2, 1, 0]);
    for (const f of filas) expect(f.siguen, f.cohorte).toHaveLength(f.meses_cumplidos);
    // El mes en curso todavía suma altas: no es una cohorte.
    expect(filas.some((f) => f.cohorte === MES[0])).toBe(false);
  });
});

describe("obtener_permanencia_cohortes · conteos", () => {
  it("cohorte completa: cuenta las altas del mes y quién sigue al cierre de cada uno de los 6 meses", async () => {
    // Altas: A1, A2, A3, A4, A5, A6, A8 y el coach que también entrena.
    expect(await cohorte(HC_G, 8)).toEqual({ altas: 8, cumplidos: 6, siguen: [6, 4, 4, 4, 3, 3] });
  });

  it("TRAMPA de zona horaria: un alta a las 23:59:59 del último día es de la cohorte anterior", async () => {
    // En UTC ese instante ya es el día 1 a las 02:59:59: contado en UTC, A7 caería en la cohorte de hace 8.
    expect(await cohorte(HC_G, 9)).toEqual({ altas: 1, cumplidos: 6, siguen: [1, 1, 1, 1, 1, 1] });
  });

  it("los meses nunca suben: cada conteo es menor o igual que el anterior y que las altas", async () => {
    for (const f of await curva(HC_G)) {
      const serie = [f.altas, ...f.siguen];
      expect(serie, f.cohorte).toEqual([...serie].sort((a, b) => b - a));
    }
  });

  it("cohorte incompleta: solo trae los meses ya cerrados", async () => {
    // B2 se fue en el mes 1; B3, en el mes 2.
    expect(await cohorte(HC_G, 3)).toEqual({ altas: 3, cumplidos: 2, siguen: [2, 1] });
  });

  it("la cohorte del mes pasado no tiene ningún mes cerrado todavía", async () => {
    expect(await cohorte(HC_G, 1)).toEqual({ altas: 1, cumplidos: 0, siguen: [] });
  });

  it("cohorte vacía: altas en cero y un cero por cada mes cerrado", async () => {
    expect(await cohorte(HC_G, 5)).toEqual({ altas: 0, cumplidos: 4, siguen: [0, 0, 0, 0] });
  });

  it("un alta de hace más de 12 meses cerrados o del mes en curso no entra en ninguna cohorte", async () => {
    const total = (await curva(HC_G)).reduce((n, f) => n + f.altas, 0);
    // 8 (hace 8) + 1 (hace 9) + 3 (hace 3) + 1 (hace 1); E1 y F1 quedan afuera.
    expect(total).toBe(13);
  });
});

describe("obtener_permanencia_cohortes · alcance por rol y por organización", () => {
  it("un coach cuenta solo a sus asignados, titular o apoyo, y no a sí mismo", async () => {
    // CO_A: titular de A1, A2, A6 y A8; apoyo de A5.
    expect(await cohorte(CO_A, 8)).toEqual({ altas: 5, cumplidos: 6, siguen: [4, 2, 2, 2, 2, 2] });
    // CO_B: titular de A3, A4 y A5.
    expect(await cohorte(CO_B, 8)).toEqual({ altas: 3, cumplidos: 6, siguen: [2, 2, 2, 2, 1, 1] });
    expect(await cohorte(CO_B, 3)).toEqual({ altas: 1, cumplidos: 2, siguen: [1, 0] });
  });

  it("un coach que también entrena no se cuenta a sí mismo ni ve la cartera del head coach", async () => {
    const total = (await curva(CO_ENTRENA)).reduce((n, f) => n + f.altas, 0);
    expect(total).toBe(0);
  });

  it("un coach con «ve finanzas» sigue contando solo a sus asignados", async () => {
    expect(await codigo(como(HC_G, `SELECT public.fijar_ve_finanzas_coach($1, true)`, [CO_A]))).toBe("ok");
    expect(await cohorte(CO_A, 8)).toEqual({ altas: 5, cumplidos: 6, siguen: [4, 2, 2, 2, 2, 2] });
    expect(await codigo(como(HC_G, `SELECT public.fijar_ve_finanzas_coach($1, false)`, [CO_A]))).toBe("ok");
  });

  it("un alumno no puede consultarla (42501), ni siquiera la suya", async () => {
    expect(await codigo(curva(A1))).toBe("42501");
    expect(await codigo(curva(P1))).toBe("42501");
  });

  it("sin sesión no se ejecuta: anon no tiene permiso y service_role sin usuario recibe 42501", async () => {
    const sql = `SELECT * FROM public.obtener_permanencia_cohortes()`;
    expect(await codigo(como(null, sql, [], "anon"))).toBe("42501");
    expect(await codigo(como(null, sql, [], "service_role"))).toBe("42501");
  });

  it("otra organización: cada head coach ve solo la suya", async () => {
    expect(await cohorte(HC_P, 8)).toEqual({ altas: 2, cumplidos: 6, siguen: [1, 1, 1, 1, 1, 1] });
    expect((await curva(HC_P)).reduce((n, f) => n + f.altas, 0)).toBe(2);
    // Y GOZS no suma a los de PIRULO (los 8 de arriba).
    expect((await cohorte(HC_G, 8)).altas).toBe(8);
  });

  it("TRAMPA: el coach de otra organización no ve a los alumnos de GOZS aunque comparta el mes", async () => {
    expect(await cohorte(CO_P, 8)).toEqual({ altas: 2, cumplidos: 6, siguen: [1, 1, 1, 1, 1, 1] });
    expect((await cohorte(CO_A, 8)).altas).toBe(5);
  });
});

describe("obtener_permanencia_cohortes · filtro de actividad de la página", () => {
  it("con una actividad cuenta solo a quienes la tienen", async () => {
    // Boxeo en GOZS: A1 (sigue) y A3 (hasta el mes 4).
    expect(await cohorte(HC_G, 8, "BOXEO")).toEqual({ altas: 2, cumplidos: 6, siguen: [2, 2, 2, 2, 1, 1] });
    // Funcional: A2 (hasta el mes 1) y A5 (sigue).
    expect(await cohorte(HC_G, 8, "FUNCIONAL")).toEqual({ altas: 2, cumplidos: 6, siguen: [2, 1, 1, 1, 1, 1] });
    expect((await cohorte(HC_G, 8, "RUTINAS")).altas).toBe(0);
  });

  it("el filtro no agranda la cartera: el coach filtra dentro de sus asignados", async () => {
    expect(await cohorte(CO_A, 8, "BOXEO")).toEqual({ altas: 1, cumplidos: 6, siguen: [1, 1, 1, 1, 1, 1] });
    expect(await cohorte(CO_B, 8, "BOXEO")).toEqual({ altas: 1, cumplidos: 6, siguen: [1, 1, 1, 1, 0, 0] });
    expect(await cohorte(HC_P, 8, "BOXEO")).toEqual({ altas: 1, cumplidos: 6, siguen: [1, 1, 1, 1, 1, 1] });
  });

  it("la actividad es una lista cerrada: otro valor se rechaza (22023)", async () => {
    expect(await codigo(curva(HC_G, "YOGA"))).toBe("22023");
    expect(await codigo(curva(HC_G, "TODAS"))).toBe("22023");
    expect(await codigo(curva(HC_G, "BOXEO' OR '1'='1"))).toBe("22023");
  });
});

describe("obtener_permanencia_cohortes · límite documentado del dato", () => {
  it("quien se fue y volvió cuenta como que siguió: la reactivación borra fecha_baja", async () => {
    expect((await cohorte(HC_G, 8)).siguen).toEqual([6, 4, 4, 4, 3, 3]);
    // La reactivación real, con sus triggers, hecha por el head coach.
    expect(
      await codigo(como(HC_G, `UPDATE public.perfiles SET estado_cuenta = 'ACTIVO' WHERE id = $1`, [A8])),
    ).toBe("ok");
    const p = await db.query<{ fecha_baja: string | null; estado_membresia: string }>(
      `SELECT fecha_baja, estado_membresia FROM public.perfiles WHERE id = $1`,
      [A8],
    );
    expect(p.rows[0]).toEqual({ fecha_baja: null, estado_membresia: "ACTIVA" });
    // A8 había dejado de contar en el mes 2; ahora cuenta en los seis.
    expect((await cohorte(HC_G, 8)).siguen).toEqual([6, 5, 5, 5, 4, 4]);
  });
});
