import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// Cobros · pagos por confirmar. El alumno informa un pago por transferencia con la foto del comprobante
// (informar_pago) y el head coach de su organización lo confirma o lo rechaza con motivo
// (confirmar_pago_informado, rechazar_pago_informado). El pedido es la misma fila de pagos.
//
// Dos orgs: GOZS (head coach, coach A con finanzas y su alumno A, coach B sin finanzas y su alumno B)
// y PIRULO (head coach y alumno). Cada regla se prueba además con cada rol que no puede.
//
// El último bloque es la revisión de seguridad de la pieza: el aviso de alta no se oculta con un pedido
// sin confirmar, y el pedido (con su comprobante) queda en la organización donde se generó aunque el
// alumno pase a otra (ADR-008 §7.2).
//
// Al final hay un CASO DOCUMENTADO de un defecto que no es de esta pieza (registrar_pago y
// renovar_contratacion, de develop) y que acá no se arregla: ver el comentario de ese bloque.

const MIGRACION = "20261231274000_pagos_informados_por_confirmar.sql";
const BUCKET = "comprobantes-pago";

const uid = (n: number) => `26500000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_A = uid(3); // coach de GOZS con ve_finanzas, titular de AL_A
const CO_B = uid(4); // coach de GOZS sin finanzas, titular de AL_B
const AL_A = uid(5);
const AL_B = uid(6);
const HC_P = uid(7);
const AL_P = uid(8);
// Revisión de seguridad: personas propias de cada caso, para no mover a las de arriba.
const AL_N = uid(9); // alumno nuevo de GOZS, con aviso de alta
const AL_M = uid(10); // alumno de GOZS que el superadmin pasa a PIRULO
const AL_X = uid(11); // alumno de GOZS que pasa a PIRULO y allá es head coach
const AL_Y = uid(12); // igual que AL_X, para el caso documentado de registrar_pago y renovar_contratacion
const MEM_G = uid(0x100);
const MEM_P = uid(0x101);

// obtener_kpis_negocio y registrar_pago usan la fecha de Buenos Aires (GOZS-1812).
const HOY = `(now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;

// Esquema storage mínimo (PGlite no lo trae), como en storage-videos-series.spec.ts.
const STORAGE = `
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets (
    id text PRIMARY KEY, name text NOT NULL, public boolean DEFAULT false,
    file_size_limit bigint, allowed_mime_types text[]
  );
  CREATE TABLE storage.objects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bucket_id text REFERENCES storage.buckets(id),
    name text NOT NULL, owner uuid, created_at timestamptz DEFAULT now()
  );
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
      WHEN position('/' in name) = 0 THEN ARRAY[]::text[]
      ELSE (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
    END
  $$;
  GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
  GRANT SELECT ON TABLE storage.buckets TO authenticated;
  GRANT ALL ON TABLE storage.buckets TO service_role;
  -- Como en Supabase: los tres roles llegan a la tabla y lo que decide es la RLS.
  GRANT ALL ON TABLE storage.objects TO anon, authenticated, service_role;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA storage TO anon, authenticated, service_role;
`;

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;

type Rol = "authenticated" | "anon";

function como<T>(sub: string | null, sql: string, params: unknown[] = [], rol: Rol = "authenticated") {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: rol } : { role: rol })]);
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

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string) {
  const email = `${id.slice(-4)}@t2650`;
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

let serie = 0x1000;

/** Contratación y cuota impaga nuevas para un alumno. La cuota vence cuando termina la vigencia (ciclo vigente). */
async function nuevaCuota(alumno: string, monto: number, opciones: { plan?: string; vence?: string } = {}) {
  const contr = uid(++serie);
  const cobro = uid(++serie);
  const vence = opciones.vence ?? `${HOY} + 5`;
  await db.exec(`
    INSERT INTO public.contrataciones
      (id, alumno_id, tipo_servicio, dia_vencimiento, fecha_inicio, fecha_fin, estado, plan_membresia_id, precio_pactado)
    VALUES ('${contr}', '${alumno}', 'PRESENCIAL', 5, ${HOY} - 25, ${vence}, 'VIGENTE', '${opciones.plan ?? MEM_G}', ${monto});
    INSERT INTO public.cobros (id, contratacion_id, alumno_id, periodo, monto, fecha_vencimiento) VALUES
      ('${cobro}', '${contr}', '${alumno}', date_trunc('month', ${HOY})::date, ${monto}, ${vence});
  `);
  return { contr, cobro };
}

/** El alumno sube la foto a su carpeta (pasa por la política de INSERT del bucket) y devuelve la ruta. */
async function subir(alumno: string, archivo = `comp-${(++serie).toString(16)}.jpg`) {
  const ruta = `${alumno}/${archivo}`;
  await como(alumno, `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ($1, $2, $3)`, [BUCKET, ruta, alumno]);
  return ruta;
}

type Pago = {
  id: string;
  estado: string;
  monto: string;
  monto_lista: string | null;
  medio_pago: string;
  cobro_id: string;
  alumno_id: string;
  organizacion_id: string;
  comprobante_path: string | null;
  informado_por: string | null;
  informado_at: string | null;
  resuelto_por: string | null;
  resuelto_at: string | null;
  confirmado_por: string | null;
  confirmado_at: string | null;
  motivo_rechazo: string | null;
  nota: string | null;
  idempotency_key: string;
};
type Cobro = { id: string; estado: string; monto: string; notas: string | null; fecha_vencimiento: string };

const clave = () => `intento-${(++serie).toString(16)}`;

const informarCon = (alumno: string | null, cobro: string, monto: number | null, ruta: string | null, k: string | null, rol: Rol = "authenticated") =>
  como<Pago>(alumno, `SELECT * FROM public.informar_pago($1, $2, $3, $4)`, [cobro, monto, ruta, k], rol);

/** Sube la foto e informa: devuelve el pedido. */
async function informar(alumno: string, cobro: string, monto: number) {
  const ruta = await subir(alumno);
  return (await informarCon(alumno, cobro, monto, ruta, clave())).rows[0]!;
}

const confirmar = (quien: string | null, pago: string, arancelVisto: number | null, nota: string | null = null, rol: Rol = "authenticated") =>
  como<Cobro>(quien, `SELECT * FROM public.confirmar_pago_informado($1, $2, $3)`, [pago, arancelVisto, nota], rol);

const rechazar = (quien: string | null, pago: string, motivo: string | null, rol: Rol = "authenticated") =>
  como<Pago>(quien, `SELECT * FROM public.rechazar_pago_informado($1, $2)`, [pago, motivo], rol);

const leerPago = async (id: string) => (await db.query<Pago>(`SELECT * FROM public.pagos WHERE id = $1`, [id])).rows[0]!;
const leerCobro = async (id: string) =>
  (await db.query<Cobro>(`SELECT id, estado, monto::text AS monto, notas, fecha_vencimiento::text AS fecha_vencimiento FROM public.cobros WHERE id = $1`, [id]))
    .rows[0]!;

const auditoria = async (pago: string) =>
  (await db.query<{ accion: string; motivo: string | null; autorizado_por: string | null; organizacion_id: string }>(
    `SELECT accion, motivo, autorizado_por, organizacion_id FROM public.auditoria_cambios WHERE entidad = 'pagos' AND entidad_id = $1 ORDER BY created_at`,
    [pago],
  )).rows;

const pushes = async (alumno: string) =>
  (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.push_cola WHERE destinatario_id = $1 AND tipo = 'PAGO_RESUELTO'`, [alumno]))
    .rows[0]!.n;

const idsVisibles = async (quien: string, ids: string[]) =>
  (await como<{ id: string }>(quien, `SELECT id FROM public.pagos WHERE id = ANY($1)`, [ids])).rows.map((r) => r.id).sort();

const ingresosDelMes = async (quien: string) =>
  Number((await como<{ ingresos: string | null }>(quien, `SELECT ingresos FROM public.obtener_kpis_negocio(date_trunc('month', ${HOY})::date, ${HOY})`)).rows[0]!.ingresos);

const agregadoDelMes = async (quien: string) => {
  const r = await como<{ v: { meses: { total: number | string }[] } }>(
    quien,
    `SELECT public.kpi_ingresos_mensuales(date_trunc('month', ${HOY})::date, ${HOY}) AS v`,
  );
  return r.rows[0]!.v.meses.reduce((suma, m) => suma + Number(m.total), 0);
};

beforeAll(async () => {
  db = await crearDbMigrada();
  // PGlite no trae storage: la migración lo salteó. Con el esquema puesto se vuelve a aplicar entera
  // (bucket y políticas), que además comprueba que es idempotente.
  await db.exec(STORAGE);
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
  await aplicarMigracion(db, sql);
  await aplicarMigracion(db, sql);

  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t2650')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo-2650') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS);
  await altaUsuario(CO_A, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(CO_B, "ENTRENADOR", null, ORG_GOZS);
  await altaUsuario(AL_A, "ALUMNO", CO_A, ORG_GOZS);
  await altaUsuario(AL_B, "ALUMNO", CO_B, ORG_GOZS);
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO);
  await altaUsuario(AL_P, "ALUMNO", HC_P, ORG_PIRULO);
  for (const alumno of [AL_N, AL_M, AL_X, AL_Y]) await altaUsuario(alumno, "ALUMNO", CO_B, ORG_GOZS);

  await db.exec(`
    INSERT INTO public.planes_membresia (id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, organizacion_id) VALUES
      ('${MEM_G}', 'Pase GOZS 2650', NULL, 2, 1, 36000, '${ORG_GOZS}'),
      ('${MEM_P}', 'Pase PIRULO 2650', NULL, 2, 1, 50000, '${ORG_PIRULO}');
    UPDATE public.organizacion_miembros SET ve_finanzas = false WHERE rol = 'COACH';
  `);
  await como(HC_G, `SELECT public.fijar_ve_finanzas_coach($1, true)`, [CO_A]);
  // Como en Supabase: org_definer sin USAGE en auth (GOZS-1826). Tampoco tiene permisos sobre storage.
  await db.exec(`REVOKE USAGE ON SCHEMA auth FROM org_definer`);
}, 180_000);

describe("Pagos por confirmar · esquema y permisos de las funciones", () => {
  it("el bucket de comprobantes es privado, de hasta 5 MB y solo de imágenes (sin SVG, HTML ni PDF)", async () => {
    const r = await db.query<{ public: boolean; file_size_limit: string | number; allowed_mime_types: string[] }>(
      `SELECT public, file_size_limit, allowed_mime_types FROM storage.buckets WHERE id = $1`,
      [BUCKET],
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.public).toBe(false);
    expect(Number(r.rows[0]!.file_size_limit)).toBe(5 * 1024 * 1024);
    expect([...r.rows[0]!.allowed_mime_types].sort()).toEqual(["image/jpeg", "image/png", "image/webp"]);
  });

  it("las tres RPC son de org_definer (sin BYPASSRLS), con search_path fijo y sin EXECUTE para anon", async () => {
    const r = await db.query<{ proname: string; dueno: string; definer: boolean; config: string[] | null; anon: boolean; autenticado: boolean }>(`
      SELECT p.proname, pg_get_userbyid(p.proowner) AS dueno, p.prosecdef AS definer, p.proconfig AS config,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', p.oid, 'EXECUTE') AS autenticado
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname IN ('informar_pago', 'confirmar_pago_informado', 'rechazar_pago_informado') ORDER BY 1`);
    expect(r.rows.map((f) => f.proname)).toEqual(["confirmar_pago_informado", "informar_pago", "rechazar_pago_informado"]);
    for (const f of r.rows) {
      expect(f, f.proname).toMatchObject({ dueno: "org_definer", definer: true, anon: false, autenticado: true });
      expect(f.config, f.proname).toContain('search_path=""');
    }
  });

  it("los ayudantes internos no los ejecuta un usuario: ni el que mira Storage ni el aviso ni los triggers", async () => {
    const r = await db.query<{ proname: string; autenticado: boolean; anon: boolean }>(`
      SELECT p.proname, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS autenticado,
             has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
      FROM pg_proc p WHERE p.pronamespace = 'private'::regnamespace
        AND p.proname IN ('comprobante_pago_subido', 'avisar_pago_resuelto', 'cerrar_pagos_informados_de_cuota_paga', 'pago_informado_inmutable')`);
    expect(r.rows).toHaveLength(4);
    for (const f of r.rows) expect(f, f.proname).toMatchObject({ autenticado: false, anon: false });
    expect(await codigo(como(AL_A, `SELECT private.comprobante_pago_subido('x')`))).toBe("42501");
  });

  it("confirmar no recibe el monto a cobrar y las dos RPC del head coach bloquean la cuota (FOR UPDATE)", async () => {
    const r = await db.query<{ proname: string; args: string; def: string }>(`
      SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, pg_get_functiondef(p.oid) AS def
      FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
        AND p.proname IN ('confirmar_pago_informado', 'rechazar_pago_informado') ORDER BY 1`);
    expect(r.rows[0]!.args).toBe("p_pago_id uuid, p_arancel_visto numeric, p_nota text");
    expect(r.rows[1]!.args).toBe("p_pago_id uuid, p_motivo text");
    for (const f of r.rows) expect(f.def, f.proname).toMatch(/FROM public\.cobros WHERE id = v_pago\.cobro_id FOR UPDATE/);
  });
});

describe("Pagos por confirmar · el alumno informa (informar_pago)", () => {
  it("camino feliz: nace PENDIENTE, por transferencia, con su comprobante; la base resuelve alumno, organización y arancel", async () => {
    const { cobro, contr } = await nuevaCuota(AL_A, 36000);
    const ruta = await subir(AL_A);
    const pago = (await informarCon(AL_A, cobro, 36000, ruta, clave())).rows[0]!;

    expect(pago).toMatchObject({
      estado: "PENDIENTE",
      medio_pago: "TRANSFERENCIA",
      cobro_id: cobro,
      alumno_id: AL_A,
      organizacion_id: ORG_GOZS,
      comprobante_path: ruta,
      informado_por: AL_A,
      resuelto_por: null,
      resuelto_at: null,
      confirmado_por: null,
      confirmado_at: null,
      motivo_rechazo: null,
    });
    expect(Number(pago.monto)).toBe(36000);
    expect(Number(pago.monto_lista)).toBe(36000);
    expect(pago.informado_at).not.toBeNull();
    const guardado = await db.query<{ contratacion_id: string }>(`SELECT contratacion_id FROM public.pagos WHERE id = $1`, [pago.id]);
    expect(guardado.rows[0]!.contratacion_id).toBe(contr);
    // Informar no paga nada: la cuota sigue impaga.
    expect((await leerCobro(cobro)).estado).toBe("PENDIENTE");
    expect(await pushes(AL_A)).toBe(0);
  });

  it("la clave de idempotencia se guarda con el alumno adelante: no choca con «cobro:<id>» de registrar_pago", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const ruta = await subir(AL_A);
    // El alumno intenta ocupar la clave que usa registrar_pago para su cuota.
    expect(await codigo(informarCon(AL_A, cobro, 36000, ruta, `cobro:${cobro}`))).toBe("22023");
    const pago = (await informarCon(AL_A, cobro, 36000, ruta, "clave-de-prueba-1")).rows[0]!;
    expect(pago.idempotency_key).toBe(`informe:${AL_A}:clave-de-prueba-1`);
    // El head coach puede igual registrar el pago a mano.
    expect(await codigo(como(HC_G, `SELECT public.registrar_pago($1, 36000, 'EFECTIVO', NULL)`, [cobro]))).toBe("ok");
  });

  it("solo una cuota propia: la de otro alumno, la de otra organización o una que no existe responden igual (P0002)", async () => {
    const deB = await nuevaCuota(AL_B, 36000);
    const deP = await nuevaCuota(AL_P, 50000, { plan: MEM_P });
    const ruta = await subir(AL_A);
    expect(await codigo(informarCon(AL_A, deB.cobro, 36000, ruta, clave()))).toBe("P0002");
    expect(await codigo(informarCon(AL_A, deP.cobro, 50000, ruta, clave()))).toBe("P0002");
    expect(await codigo(informarCon(AL_A, uid(0xdead), 36000, ruta, clave()))).toBe("P0002");
    // Ni el coach ni el head coach informan por el alumno: la cuota no es de ellos.
    for (const staff of [CO_A, HC_G]) {
      const suya = await subir(staff);
      expect(await codigo(informarCon(staff, deB.cobro, 36000, suya, clave())), staff).toBe("P0002");
    }
    const n = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.pagos WHERE cobro_id = ANY($1)`, [[deB.cobro, deP.cobro]]);
    expect(n.rows[0]!.n).toBe(0);
  });

  it("sin sesión no se informa (anon no tiene EXECUTE)", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    expect(await codigo(informarCon(null, cobro, 36000, `${AL_A}/x.jpg`, clave(), "anon"))).toBe("42501");
  });

  it("la foto es obligatoria y tiene que estar en su carpeta: sin ruta, en carpeta ajena, sin subir o con otro tipo de archivo → 22023", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const ajena = await subir(AL_B);
    const casos: Array<[string, string | null]> = [
      ["sin ruta", null],
      ["carpeta de otro alumno", ajena],
      ["archivo que nunca se subió", `${AL_A}/no-subido.jpg`],
      ["SVG", `${AL_A}/comprobante.svg`],
      ["HTML", `${AL_A}/comprobante.html`],
      ["PDF", `${AL_A}/comprobante.pdf`],
      ["subcarpeta", `${AL_A}/otra/comprobante.jpg`],
      ["salto de carpeta", `${AL_A}/../${AL_B}/comprobante.jpg`],
    ];
    for (const [caso, ruta] of casos) {
      expect(await codigo(informarCon(AL_A, cobro, 36000, ruta, clave())), caso).toBe("22023");
    }
    const n = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.pagos WHERE cobro_id = $1`, [cobro]);
    expect(n.rows[0]!.n).toBe(0);
  });

  it("valida el monto y la clave: cero, negativo, tres decimales, sin clave o con una clave rara → 22023", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const ruta = await subir(AL_A);
    for (const monto of [0, -100, 100.555, null]) {
      expect(await codigo(informarCon(AL_A, cobro, monto, ruta, clave())), String(monto)).toBe("22023");
    }
    for (const k of [null, "", "corta", "con espacios adentro", "x".repeat(65)]) {
      expect(await codigo(informarCon(AL_A, cobro, 36000, ruta, k)), String(k)).toBe("22023");
    }
  });

  it("un solo pendiente por cuota: el segundo se rechaza (GZ022) y el índice único lo traba aunque se saltee la RPC", async () => {
    const { cobro, contr } = await nuevaCuota(AL_A, 36000);
    const primero = await informar(AL_A, cobro, 36000);
    const ruta = await subir(AL_A);
    expect(await codigo(informarCon(AL_A, cobro, 36000, ruta, clave()))).toBe("GZ022");
    expect(
      await codigo(
        db.query(
          `INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key, comprobante_path, informado_por, informado_at)
           VALUES ($1, $2, $3, 36000, 'TRANSFERENCIA', 'PENDIENTE', 'directo-2650', $4, $2, now())`,
          [contr, AL_A, cobro, ruta],
        ),
      ),
    ).toBe("23505");
    const n = await db.query<{ id: string }>(`SELECT id FROM public.pagos WHERE cobro_id = $1`, [cobro]);
    expect(n.rows.map((p) => p.id)).toEqual([primero.id]);
  });

  it("idempotencia: el mismo intento devuelve el mismo pedido sin escribir otro; la clave no sirve para otra cuota", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const otra = await nuevaCuota(AL_A, 36000);
    const ruta = await subir(AL_A);
    const k = clave();
    const uno = (await informarCon(AL_A, cobro, 36000, ruta, k)).rows[0]!;
    // El reintento manda otro monto: se devuelve lo guardado, no se pisa.
    const dos = (await informarCon(AL_A, cobro, 99999, ruta, k)).rows[0]!;
    expect(dos.id).toBe(uno.id);
    expect(Number(dos.monto)).toBe(36000);
    expect(await codigo(informarCon(AL_A, otra.cobro, 36000, ruta, k))).toBe("22023");
    const n = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.pagos WHERE cobro_id = ANY($1)`, [[cobro, otra.cobro]]);
    expect(n.rows[0]!.n).toBe(1);
  });

  it("una cuota ya paga no se informa: el mismo código que registrar_pago (GZ020)", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    await como(HC_G, `SELECT public.registrar_pago($1, 36000, 'EFECTIVO', NULL)`, [cobro]);
    const ruta = await subir(AL_A);
    expect(await codigo(informarCon(AL_A, cobro, 36000, ruta, clave()))).toBe("GZ020");
    expect(await codigo(como(HC_G, `SELECT public.registrar_pago($1, 36000, 'EFECTIVO', NULL)`, [cobro]))).toBe("GZ020");
  });

  it("el pedido no se edita: ni el alumno por la tabla ni nadie por atrás le cambia el monto o el comprobante", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    // Sin política de UPDATE: la escritura directa del alumno (y del head coach) no toca ninguna fila.
    for (const quien of [AL_A, HC_G]) {
      await como(quien, `UPDATE public.pagos SET monto = 1, estado = 'CONFIRMADO' WHERE id = $1`, [pago.id]);
    }
    expect(await leerPago(pago.id)).toMatchObject({ estado: "PENDIENTE", monto: pago.monto });
    // Aun con permisos de sobra, el trigger corta el cambio.
    expect(await codigo(db.query(`UPDATE public.pagos SET monto = 1 WHERE id = $1`, [pago.id]))).toBe("42501");
    expect(await codigo(db.query(`UPDATE public.pagos SET comprobante_path = $2 WHERE id = $1`, [pago.id, `${AL_A}/otro.jpg`]))).toBe("42501");
    expect(Number((await leerPago(pago.id)).monto)).toBe(36000);
  });
});

describe("Pagos por confirmar · quién lee un pedido sin confirmar", () => {
  it("lo leen el alumno y el head coach de su organización; el coach (aun con finanzas), otro alumno y otra organización, no", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    expect(await idsVisibles(AL_A, [pago.id])).toEqual([pago.id]);
    expect(await idsVisibles(HC_G, [pago.id])).toEqual([pago.id]);
    for (const quien of [CO_A, CO_B, AL_B, HC_P, AL_P]) expect(await idsVisibles(quien, [pago.id]), quien).toEqual([]);

    // El coach con finanzas tampoco lo recibe por vista_pagos (la lectura de Cobros).
    const vista = await como<{ v: { filas: { id: string }[] } }>(CO_A, `SELECT public.vista_pagos(now() - interval '1 day', now() + interval '1 day', NULL, 100) AS v`);
    expect(vista.rows[0]!.v.filas.map((f) => f.id)).not.toContain(pago.id);
    const vistaHead = await como<{ v: { filas: { id: string }[] } }>(HC_G, `SELECT public.vista_pagos(now() - interval '1 day', now() + interval '1 day', NULL, 100) AS v`);
    expect(vistaHead.rows[0]!.v.filas.map((f) => f.id)).toContain(pago.id);
  });

  it("el coach con finanzas ve el pago recién cuando se confirma (solo lectura de sus asignados); uno rechazado, nunca", async () => {
    const confirmado = await informar(AL_A, (await nuevaCuota(AL_A, 36000)).cobro, 36000);
    const rechazado = await informar(AL_A, (await nuevaCuota(AL_A, 36000)).cobro, 36000);
    await confirmar(HC_G, confirmado.id, 36000);
    await rechazar(HC_G, rechazado.id, "No figura en la cuenta");
    expect(await idsVisibles(CO_A, [confirmado.id, rechazado.id])).toEqual([confirmado.id]);
    expect(await idsVisibles(CO_B, [confirmado.id, rechazado.id])).toEqual([]);
    // El alumno ve los dos, con el motivo del rechazo.
    const suyos = await como<{ id: string; motivo_rechazo: string | null }>(AL_A, `SELECT id, motivo_rechazo FROM public.pagos WHERE id = ANY($1)`, [
      [confirmado.id, rechazado.id],
    ]);
    expect(suyos.rows.find((p) => p.id === rechazado.id)!.motivo_rechazo).toBe("No figura en la cuenta");
    expect(suyos.rows).toHaveLength(2);
  });
});

describe("Pagos por confirmar · el head coach confirma (confirmar_pago_informado)", () => {
  it("camino feliz: la cuota queda PAGADA con el monto guardado, el pedido CONFIRMADO, con registro y aviso; el vencimiento no se corre", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const antes = await leerCobro(cobro);
    const pago = await informar(AL_A, cobro, 36000);
    const pushAntes = await pushes(AL_A);

    const devuelto = (await confirmar(HC_G, pago.id, 36000)).rows[0]!;
    expect(devuelto).toMatchObject({ id: cobro, estado: "PAGADO" });
    expect(Number(devuelto.monto)).toBe(36000);

    const despues = await leerCobro(cobro);
    expect(despues.estado).toBe("PAGADO");
    expect(despues.fecha_vencimiento).toBe(antes.fecha_vencimiento); // ADR-001: la fecha no se corre
    const confirmado = await leerPago(pago.id);
    expect(confirmado).toMatchObject({ id: pago.id, estado: "CONFIRMADO", confirmado_por: HC_G, resuelto_por: HC_G, motivo_rechazo: null, nota: null });
    expect(confirmado.confirmado_at).not.toBeNull();
    expect(confirmado.resuelto_at).not.toBeNull();
    expect(Number(confirmado.monto)).toBe(36000);
    expect(Number(confirmado.monto_lista)).toBe(36000);
    // Sigue siendo una sola fila para la cuota: el pedido es el pago.
    const filas = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.pagos WHERE cobro_id = $1`, [cobro]);
    expect(filas.rows[0]!.n).toBe(1);

    expect(await auditoria(pago.id)).toEqual([
      { accion: "PAGO_INFORMADO_CONFIRMADO", motivo: null, autorizado_por: HC_G, organizacion_id: ORG_GOZS },
    ]);
    expect(await pushes(AL_A)).toBe(pushAntes + 1);
  });

  it("corre la vigencia de la contratación igual que registrar_pago sobre una cuota gemela", async () => {
    const aMano = await nuevaCuota(AL_A, 36000);
    const informada = await nuevaCuota(AL_A, 36000);
    await como(HC_G, `SELECT public.registrar_pago($1, 36000, 'TRANSFERENCIA', NULL)`, [aMano.cobro]);
    const pago = await informar(AL_A, informada.cobro, 36000);
    await confirmar(HC_G, pago.id, 36000);
    const r = await db.query<{ id: string; fecha_fin: string; estado: string; corrida: boolean }>(
      `SELECT id, fecha_fin::text AS fecha_fin, estado, fecha_fin > ${HOY} + 5 AS corrida FROM public.contrataciones WHERE id = ANY($1)`,
      [[aMano.contr, informada.contr]],
    );
    const deMano = r.rows.find((c) => c.id === aMano.contr)!;
    const deInforme = r.rows.find((c) => c.id === informada.contr)!;
    expect(deMano.corrida).toBe(true);
    expect({ fecha_fin: deInforme.fecha_fin, estado: deInforme.estado }).toEqual({ fecha_fin: deMano.fecha_fin, estado: deMano.estado });
  });

  it("no alcanza con ocultar el botón: coach, coach con finanzas, el propio alumno y otro alumno → 42501; otra organización → P0002; nada cambia", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    for (const quien of [CO_A, CO_B, AL_A, AL_B, AL_P]) expect(await codigo(confirmar(quien, pago.id, 36000)), quien).toBe("42501");
    expect(await codigo(confirmar(HC_P, pago.id, 36000))).toBe("P0002");
    expect(await codigo(confirmar(null, pago.id, 36000, null, "anon"))).toBe("42501");
    expect(await codigo(confirmar(HC_G, uid(0xdead), 36000))).toBe("P0002");
    expect((await leerPago(pago.id)).estado).toBe("PENDIENTE");
    expect((await leerCobro(cobro)).estado).toBe("PENDIENTE");
    expect(await auditoria(pago.id)).toEqual([]);
  });

  it("un pago que no informó el alumno (uno viejo pendiente, sin comprobante) no se confirma por acá (P0002)", async () => {
    const { cobro, contr } = await nuevaCuota(AL_A, 36000);
    const viejo = await db.query<{ id: string }>(
      `INSERT INTO public.pagos (contratacion_id, alumno_id, cobro_id, monto, medio_pago, estado, idempotency_key)
       VALUES ($1, $2, $3, 36000, 'TRANSFERENCIA', 'PENDIENTE', 'viejo-2650') RETURNING id`,
      [contr, AL_A, cobro],
    );
    expect(await codigo(confirmar(HC_G, viejo.rows[0]!.id, 36000))).toBe("P0002");
    expect(await codigo(rechazar(HC_G, viejo.rows[0]!.id, "No corresponde"))).toBe("P0002");
  });

  it("monto menor al arancel: sin nota no confirma (22023); con nota queda PAGADA con descuento, como registrar_pago", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 33500);
    expect(Number(pago.monto_lista)).toBe(36000);

    for (const nota of [null, "", "   "]) expect(await codigo(confirmar(HC_G, pago.id, 36000, nota)), String(nota)).toBe("22023");
    expect(await codigo(confirmar(HC_G, pago.id, 36000, "x".repeat(201)))).toBe("22023");
    expect((await leerCobro(cobro)).estado).toBe("PENDIENTE");

    await confirmar(HC_G, pago.id, 36000, "  Descuento acordado por hermanos  ");
    const cuota = await leerCobro(cobro);
    expect(cuota).toMatchObject({ estado: "PAGADO", notas: "Descuento acordado por hermanos" });
    expect(Number(cuota.monto)).toBe(33500);
    const confirmado = await leerPago(pago.id);
    expect(confirmado).toMatchObject({ estado: "CONFIRMADO", nota: "Descuento acordado por hermanos" });
    expect(Number(confirmado.monto)).toBe(33500);
    expect(Number(confirmado.monto_lista)).toBe(36000);
    const descuento = await db.query<{ descuento: string }>(`SELECT descuento::text AS descuento FROM public.v_descuentos_otorgados WHERE pago_id = $1`, [pago.id]);
    expect(Number(descuento.rows[0]!.descuento)).toBe(2500);
    expect((await auditoria(pago.id))[0]).toMatchObject({ accion: "PAGO_INFORMADO_CONFIRMADO", motivo: "Descuento acordado por hermanos" });
  });

  it("monto mayor al arancel: también pide la nota y la cuota queda con lo cobrado", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 38000);
    expect(await codigo(confirmar(HC_G, pago.id, 36000))).toBe("22023");
    await confirmar(HC_G, pago.id, 36000, "Pagó de más, queda a cuenta");
    expect(Number((await leerCobro(cobro)).monto)).toBe(38000);
    expect(Number((await leerPago(pago.id)).monto_lista)).toBe(36000);
  });

  it("el monto no lo manda el cliente: no hay parámetro para cobrar otra cifra y un arancel distinto al guardado no se usa (GZ021, sin escribir)", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    // La firma de registrar_pago (con monto) no existe para confirmar.
    expect(await codigo(como(HC_G, `SELECT * FROM public.confirmar_pago_informado($1, 1::numeric, 'TRANSFERENCIA', 'nota')`, [pago.id]))).toBe("42883");
    // El «arancel visto» solo se compara: mandar otro no cambia lo que se cobra, corta la operación.
    for (const visto of [1, 33500, 36000.01, null]) expect(await codigo(confirmar(HC_G, pago.id, visto, "nota")), String(visto)).toBe("GZ021");
    expect(await leerPago(pago.id)).toMatchObject({ estado: "PENDIENTE", monto: pago.monto, monto_lista: pago.monto_lista });
    expect(await leerCobro(cobro)).toMatchObject({ estado: "PENDIENTE", notas: null });
    expect(await auditoria(pago.id)).toEqual([]);

    await confirmar(HC_G, pago.id, 36000);
    expect(Number((await leerCobro(cobro)).monto)).toBe(36000);
    expect(Number((await leerPago(pago.id)).monto)).toBe(36000);
  });

  it("la cuota cambió desde que se mostró el pedido: falla con GZ021 y no escribe", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    await db.query(`UPDATE public.cobros SET monto = 39000 WHERE id = $1`, [cobro]);
    expect(await codigo(confirmar(HC_G, pago.id, 36000))).toBe("GZ021");
    expect((await leerPago(pago.id)).estado).toBe("PENDIENTE");
    // Con el arancel de ahora, el monto informado quedó por debajo: pide la nota.
    expect(await codigo(confirmar(HC_G, pago.id, 39000))).toBe("22023");
    await confirmar(HC_G, pago.id, 39000, "Se respeta el arancel anterior");
    expect(Number((await leerPago(pago.id)).monto_lista)).toBe(39000);
    expect(Number((await leerCobro(cobro)).monto)).toBe(36000);
  });

  it("idempotente: confirmar dos veces devuelve lo mismo y deja un solo registro y un solo aviso", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 33500);
    const pushAntes = await pushes(AL_A);
    const uno = (await confirmar(HC_G, pago.id, 36000, "Beca parcial")).rows[0]!;
    const sello = (await leerPago(pago.id)).confirmado_at;
    // El reintento llega con otra nota y otro arancel visto: no vuelve a escribir.
    const dos = (await confirmar(HC_G, pago.id, 33500, "Otra nota")).rows[0]!;
    expect(dos).toMatchObject({ id: uno.id, estado: "PAGADO", monto: uno.monto });
    const final = await leerPago(pago.id);
    expect(final).toMatchObject({ estado: "CONFIRMADO", nota: "Beca parcial" });
    expect(String(final.confirmado_at)).toBe(String(sello));
    expect(await auditoria(pago.id)).toHaveLength(1);
    expect(await pushes(AL_A)).toBe(pushAntes + 1);
    const filas = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.pagos WHERE cobro_id = $1 AND estado = 'CONFIRMADO'`, [cobro]);
    expect(filas.rows[0]!.n).toBe(1);
  });

  it("dos confirmaciones lanzadas a la vez: una sola escribe", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    const pushAntes = await pushes(AL_A);
    const [a, b] = await Promise.all([codigo(confirmar(HC_G, pago.id, 36000)), codigo(confirmar(HC_G, pago.id, 36000))]);
    expect([a, b]).toEqual(["ok", "ok"]);
    expect(await auditoria(pago.id)).toHaveLength(1);
    expect(await pushes(AL_A)).toBe(pushAntes + 1);
    const filas = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.pagos WHERE cobro_id = $1 AND estado = 'CONFIRMADO'`, [cobro]);
    expect(filas.rows[0]!.n).toBe(1);
  });

  it("confirmar y rechazar lanzados a la vez: gana el primero y el otro falla con GZ021", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    const [c, r] = await Promise.all([codigo(confirmar(HC_G, pago.id, 36000)), codigo(rechazar(HC_G, pago.id, "No figura"))]);
    expect([c, r]).toEqual(["ok", "GZ021"]);
    expect((await leerPago(pago.id)).estado).toBe("CONFIRMADO");
    expect((await leerCobro(cobro)).estado).toBe("PAGADO");
  });

  it("si la cuota se registró a mano antes, confirmar falla con GZ020 y el pedido ya no queda colgado", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    const pushAntes = await pushes(AL_A);
    await como(HC_G, `SELECT public.registrar_pago($1, 34000, 'EFECTIVO', 'Pagó en el gimnasio')`, [cobro]);

    const cerrado = await leerPago(pago.id);
    expect(cerrado).toMatchObject({ estado: "RECHAZADO", motivo_rechazo: "La cuota se registró como pagada por otro medio.", resuelto_por: HC_G });
    expect(cerrado.resuelto_at).not.toBeNull();
    expect(await auditoria(pago.id)).toEqual([
      { accion: "PAGO_INFORMADO_CERRADO", motivo: "La cuota se registró como pagada por otro medio.", autorizado_por: HC_G, organizacion_id: ORG_GOZS },
    ]);
    // La cuota tiene un solo pago confirmado: el que se registró a mano.
    const confirmados = await db.query<{ monto: string }>(`SELECT monto::text AS monto FROM public.pagos WHERE cobro_id = $1 AND estado = 'CONFIRMADO'`, [cobro]);
    expect(confirmados.rows.map((p) => Number(p.monto))).toEqual([34000]);
    expect(await pushes(AL_A)).toBe(pushAntes); // la cuota quedó paga: no hay aviso de rechazo

    expect(await codigo(confirmar(HC_G, pago.id, 36000))).toBe("GZ020");
    expect(await codigo(confirmar(HC_G, pago.id, 34000))).toBe("GZ020");
    // Rechazarlo de nuevo no cambia el motivo ni suma registro.
    expect((await rechazar(HC_G, pago.id, "Otro motivo")).rows[0]!.motivo_rechazo).toBe("La cuota se registró como pagada por otro medio.");
    expect(await auditoria(pago.id)).toHaveLength(1);
  });

  it("un pedido rechazado no se confirma (GZ021) y uno confirmado no vuelve atrás", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    await rechazar(HC_G, pago.id, "No figura en la cuenta");
    expect(await codigo(confirmar(HC_G, pago.id, 36000))).toBe("GZ021");
    expect((await leerCobro(cobro)).estado).toBe("PENDIENTE");

    const otro = await informar(AL_A, (await nuevaCuota(AL_A, 36000)).cobro, 36000);
    await confirmar(HC_G, otro.id, 36000);
    expect(await codigo(rechazar(HC_G, otro.id, "Me equivoqué"))).toBe("GZ021");
    // Un pago confirmado no se anula: ni siquiera por atrás.
    expect(await codigo(db.query(`UPDATE public.pagos SET estado = 'RECHAZADO', motivo_rechazo = 'x' WHERE id = $1`, [otro.id]))).toBe("42501");
    expect((await leerPago(otro.id)).estado).toBe("CONFIRMADO");
  });
});

describe("Pagos por confirmar · el head coach rechaza (rechazar_pago_informado)", () => {
  it("el motivo es obligatorio, texto plano y de hasta 120 caracteres (validado en la base)", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    for (const motivo of [null, "", "    ", "\n\t "]) expect(await codigo(rechazar(HC_G, pago.id, motivo)), JSON.stringify(motivo)).toBe("22023");
    expect(await codigo(rechazar(HC_G, pago.id, "x".repeat(121)))).toBe("22023");
    expect(await codigo(rechazar(HC_G, pago.id, "con un caracter de control \u0007"))).toBe("22023");
    expect((await leerPago(pago.id)).estado).toBe("PENDIENTE");
    // La restricción de la tabla también lo corta si se saltea la RPC.
    expect(await codigo(db.query(`UPDATE public.pagos SET estado = 'RECHAZADO', resuelto_at = now(), motivo_rechazo = $2 WHERE id = $1`, [pago.id, "x".repeat(121)]))).toBe("23514");
    expect(await codigo(db.query(`UPDATE public.pagos SET estado = 'RECHAZADO', resuelto_at = now() WHERE id = $1`, [pago.id]))).toBe("23514");

    // 120 justos entran; los saltos de línea quedan como un espacio.
    const justo = "a".repeat(120);
    expect((await rechazar(HC_G, pago.id, justo)).rows[0]!.motivo_rechazo).toBe(justo);
    const otro = await informar(AL_A, (await nuevaCuota(AL_A, 36000)).cobro, 36000);
    expect((await rechazar(HC_G, otro.id, "  No figura\n en la   cuenta <b>hoy</b>  ")).rows[0]!.motivo_rechazo).toBe("No figura en la cuenta <b>hoy</b>");
  });

  it("camino feliz: queda RECHAZADO con motivo, quién y cuándo; la cuota sigue impaga; hay registro y el aviso no lleva el motivo", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    const pushAntes = await pushes(AL_A);
    const devuelto = (await rechazar(HC_G, pago.id, "No figura en la cuenta")).rows[0]!;
    expect(devuelto).toMatchObject({ id: pago.id, estado: "RECHAZADO", motivo_rechazo: "No figura en la cuenta", resuelto_por: HC_G, confirmado_por: null, confirmado_at: null });
    expect(devuelto.resuelto_at).not.toBeNull();
    expect((await leerCobro(cobro)).estado).toBe("PENDIENTE");
    expect(await auditoria(pago.id)).toEqual([
      { accion: "PAGO_INFORMADO_RECHAZADO", motivo: "No figura en la cuenta", autorizado_por: HC_G, organizacion_id: ORG_GOZS },
    ]);
    expect(await pushes(AL_A)).toBe(pushAntes + 1);
    // La cola de push no tiene dónde llevar texto: solo destinatario y tipo.
    const columnas = await db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'push_cola' ORDER BY 1`,
    );
    expect(columnas.rows.map((c) => c.column_name)).toEqual(["created_at", "destinatario_id", "enviado_at", "id", "mensaje_id", "sesion_id", "tipo"]);
  });

  it("solo el head coach de la organización del alumno: los demás roles → 42501 y otra organización → P0002", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    for (const quien of [CO_A, CO_B, AL_A, AL_B, AL_P]) expect(await codigo(rechazar(quien, pago.id, "No figura")), quien).toBe("42501");
    expect(await codigo(rechazar(HC_P, pago.id, "No figura"))).toBe("P0002");
    expect(await codigo(rechazar(null, pago.id, "No figura", "anon"))).toBe("42501");
    expect(await leerPago(pago.id)).toMatchObject({ estado: "PENDIENTE", motivo_rechazo: null });
  });

  it("idempotente: rechazar dos veces devuelve el mismo pedido con el primer motivo, un registro y un aviso", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pago = await informar(AL_A, cobro, 36000);
    const pushAntes = await pushes(AL_A);
    await rechazar(HC_G, pago.id, "No figura en la cuenta");
    const dos = (await rechazar(HC_G, pago.id, "Otro motivo")).rows[0]!;
    expect(dos).toMatchObject({ id: pago.id, estado: "RECHAZADO", motivo_rechazo: "No figura en la cuenta" });
    expect(await auditoria(pago.id)).toHaveLength(1);
    expect(await pushes(AL_A)).toBe(pushAntes + 1);
  });

  it("un rechazo no traba otro intento: el alumno informa de nuevo la misma cuota y ese se confirma", async () => {
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const primero = await informar(AL_A, cobro, 20000);
    await rechazar(HC_G, primero.id, "El monto no coincide");
    const segundo = await informar(AL_A, cobro, 36000);
    expect(segundo.id).not.toBe(primero.id);
    expect(segundo.estado).toBe("PENDIENTE");
    await confirmar(HC_G, segundo.id, 36000);
    expect((await leerCobro(cobro)).estado).toBe("PAGADO");
    const estados = await db.query<{ estado: string }>(`SELECT estado FROM public.pagos WHERE cobro_id = $1 ORDER BY informado_at`, [cobro]);
    expect(estados.rows.map((p) => p.estado)).toEqual(["RECHAZADO", "CONFIRMADO"]);
  });
});

describe("Pagos por confirmar · lo cobrado sigue contando solo lo confirmado", () => {
  it("un pedido pendiente o rechazado no suma a los ingresos ni al agregado del año; al confirmarlo, suma su monto", async () => {
    const kpiAntes = await ingresosDelMes(HC_G);
    const agregadoAntes = await agregadoDelMes(HC_G);

    const pendiente = await informar(AL_A, (await nuevaCuota(AL_A, 36000)).cobro, 36000);
    const rechazado = await informar(AL_B, (await nuevaCuota(AL_B, 36000)).cobro, 36000);
    await rechazar(HC_G, rechazado.id, "No figura en la cuenta");
    expect(await ingresosDelMes(HC_G)).toBe(kpiAntes);
    expect(await agregadoDelMes(HC_G)).toBe(agregadoAntes);

    await confirmar(HC_G, pendiente.id, 36000);
    expect(await ingresosDelMes(HC_G)).toBe(kpiAntes + 36000);
    expect(await agregadoDelMes(HC_G)).toBe(agregadoAntes + 36000);
  });

  it("la otra organización no ve ni cuenta nada de esto", async () => {
    const antes = await ingresosDelMes(HC_P);
    const pago = await informar(AL_P, (await nuevaCuota(AL_P, 50000, { plan: MEM_P })).cobro, 50000);
    expect(await idsVisibles(HC_G, [pago.id])).toEqual([]);
    expect(await codigo(confirmar(HC_G, pago.id, 50000))).toBe("P0002");
    await confirmar(HC_P, pago.id, 50000);
    expect(await ingresosDelMes(HC_P)).toBe(antes + 50000);
    expect((await auditoria(pago.id))[0]).toMatchObject({ organizacion_id: ORG_PIRULO, autorizado_por: HC_P });
  });
});

describe("Pagos por confirmar · Storage: quién sube y quién lee un comprobante", () => {
  const leer = async (quien: string, ruta: string) =>
    (await como<{ name: string }>(quien, `SELECT name FROM storage.objects WHERE bucket_id = $1 AND name = $2`, [BUCKET, ruta])).rows.length;
  const subirComo = (quien: string, ruta: string) =>
    codigo(como(quien, `INSERT INTO storage.objects (bucket_id, name, owner) VALUES ($1, $2, $3)`, [BUCKET, ruta, quien]));

  it("el alumno sube solo a su carpeta, solo imágenes y sin subcarpetas", async () => {
    expect(await subirComo(AL_A, `${AL_A}/foto-1.jpg`)).toBe("ok");
    expect(await subirComo(AL_A, `${AL_A}/foto-2.jpeg`)).toBe("ok");
    expect(await subirComo(AL_A, `${AL_A}/foto-3.png`)).toBe("ok");
    expect(await subirComo(AL_A, `${AL_A}/foto-4.webp`)).toBe("ok");
    const rechazadas = [
      `${AL_B}/foto.jpg`, // carpeta de otro
      `foto.jpg`, // sin carpeta
      `${AL_A}/foto.svg`,
      `${AL_A}/foto.html`,
      `${AL_A}/foto.pdf`,
      `${AL_A}/foto.jpg.html`,
      `${AL_A}/sub/foto.jpg`,
      `${AL_A}/foto`, // sin extensión
    ];
    for (const ruta of rechazadas) expect(await subirComo(AL_A, ruta), ruta).toBe("42501");
    // Sin sesión no se sube nada.
    expect(await codigo(como(null, `INSERT INTO storage.objects (bucket_id, name) VALUES ($1, $2)`, [BUCKET, `${AL_A}/anon.jpg`], "anon"))).toBe("42501");
  });

  it("lee el alumno en su carpeta y el head coach el comprobante de un pedido de su organización; coach, coach con finanzas, otro alumno y otra organización, no", async () => {
    const ruta = (await informar(AL_A, (await nuevaCuota(AL_A, 36000)).cobro, 36000)).comprobante_path!;
    expect(await leer(AL_A, ruta)).toBe(1);
    expect(await leer(HC_G, ruta)).toBe(1);
    for (const quien of [CO_A, CO_B, AL_B, HC_P, AL_P]) expect(await leer(quien, ruta), quien).toBe(0);
    // Y al revés: el head coach de GOZS no lee un comprobante de PIRULO.
    const deP = (await informar(AL_P, (await nuevaCuota(AL_P, 50000, { plan: MEM_P })).cobro, 50000)).comprobante_path!;
    expect(await leer(HC_P, deP)).toBe(1);
    expect(await leer(HC_G, deP)).toBe(0);
    const anon = await como<{ name: string }>(null, `SELECT name FROM storage.objects WHERE bucket_id = $1`, [BUCKET], "anon");
    expect(anon.rows).toEqual([]);
  });

  it("un archivo que el alumno subió y nunca informó lo lee solo él: el head coach lee comprobantes de pedidos, no la carpeta", async () => {
    const suelto = await subir(AL_A);
    expect(await leer(AL_A, suelto)).toBe(1);
    for (const quien of [HC_G, CO_A, CO_B, HC_P]) expect(await leer(quien, suelto), quien).toBe(0);
    // Al informarlo pasa a ser el comprobante de un pedido de GOZS; resuelto el pedido, se sigue pudiendo ver.
    const { cobro } = await nuevaCuota(AL_A, 36000);
    const pedido = (await informarCon(AL_A, cobro, 36000, suelto, clave())).rows[0]!;
    expect(await leer(HC_G, suelto)).toBe(1);
    await rechazar(HC_G, pedido.id, "No figura en la cuenta");
    expect(await leer(HC_G, suelto)).toBe(1);
    expect(await leer(HC_P, suelto)).toBe(0);
  });

  it("un comprobante no se reemplaza ni se borra desde la app: sin políticas de UPDATE ni DELETE", async () => {
    const ruta = await subir(AL_A);
    for (const quien of [AL_A, HC_G]) {
      await como(quien, `UPDATE storage.objects SET name = $2 WHERE bucket_id = $1 AND name = $3`, [BUCKET, `${AL_A}/pisado.jpg`, ruta]);
      await como(quien, `DELETE FROM storage.objects WHERE bucket_id = $1 AND name = $2`, [BUCKET, ruta]);
    }
    const queda = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id = $1 AND name = $2`, [BUCKET, ruta]);
    expect(queda.rows[0]!.n).toBe(1);
    const politicas = await db.query<{ cmd: string }>(
      `SELECT cmd FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'comprobantes_pago_%' ORDER BY 1`,
    );
    expect(politicas.rows.map((p) => p.cmd)).toEqual(["INSERT", "SELECT"]);
  });
});

describe("Pagos por confirmar · revisión de seguridad: aviso de alta y pedidos de un alumno que cambia de organización", () => {
  const leer = async (quien: string, ruta: string) =>
    (await como<{ name: string }>(quien, `SELECT name FROM storage.objects WHERE bucket_id = $1 AND name = $2`, [BUCKET, ruta])).rows.length;
  const avisosDe = async (alumno: string) =>
    (await como<{ alumno_id: string; monto_pendiente: string | null }>(HC_G, `SELECT alumno_id, monto_pendiente FROM public.listar_avisos_alta_alumno()`)).rows.filter(
      (a) => a.alumno_id === alumno,
    );
  const moverAPirulo = async (persona: string) => {
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_GOZS]);
    await como(SUPER, `SELECT public.mover_persona_org($1, $2)`, [persona, ORG_PIRULO]);
  };

  it("el aviso de alta sigue a la vista con un pedido pendiente o rechazado: se oculta recién cuando el pago se confirma", async () => {
    await db.query(`INSERT INTO public.avisos_alta_alumno (organizacion_id, destinatario_id, coach_id, alumno_id) VALUES ($1, $2, $3, $4)`, [
      ORG_GOZS,
      HC_G,
      CO_B,
      AL_N,
    ]);
    const { cobro } = await nuevaCuota(AL_N, 36000);
    expect((await avisosDe(AL_N)).map((a) => Number(a.monto_pendiente))).toEqual([36000]);

    // Informar no es pagar: el alumno no hace desaparecer el aviso (ni su deuda) con solo avisar.
    const primero = await informar(AL_N, cobro, 36000);
    expect(await avisosDe(AL_N)).toHaveLength(1);
    await rechazar(HC_G, primero.id, "No figura en la cuenta");
    expect(await avisosDe(AL_N)).toHaveLength(1);

    const segundo = await informar(AL_N, cobro, 36000);
    expect(await avisosDe(AL_N)).toHaveLength(1);
    await confirmar(HC_G, segundo.id, 36000);
    expect(await avisosDe(AL_N)).toEqual([]);
  });

  it("el aviso de alta redefinido sigue siendo de quien llama (INVOKER, sin EXECUTE para anon) y solo del destinatario", async () => {
    const f = await db.query<{ definer: boolean; config: string[] | null; anon: boolean }>(
      `SELECT p.prosecdef AS definer, p.proconfig AS config, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon
       FROM pg_proc p WHERE p.oid = 'public.listar_avisos_alta_alumno()'::regprocedure`,
    );
    expect(f.rows[0]).toEqual({ definer: false, config: ['search_path=""'], anon: false });
    // Copia fiel del cuerpo vigente (el de 250000 tal como lo dejó 258000, GOZS-1826): la identidad sale de
    // private.uid_actual(). Con auth.uid() directo fallaría en Supabase cuando la llama una función de org_definer.
    const cuerpo = await db.query<{ src: string }>(`SELECT p.prosrc AS src FROM pg_proc p WHERE p.oid = 'public.listar_avisos_alta_alumno()'::regprocedure`);
    expect(cuerpo.rows[0]!.src).toContain("private.uid_actual()");
    expect(cuerpo.rows[0]!.src).not.toMatch(/\bauth\./);
    // El aviso de AL_N (caso de arriba, ya oculto por su pago confirmado) nunca fue de otro: ni del coach ni de PIRULO.
    for (const quien of [CO_B, HC_P, AL_N]) {
      const filas = await como<{ alumno_id: string }>(quien, `SELECT alumno_id FROM public.listar_avisos_alta_alumno()`);
      expect(filas.rows, quien).toEqual([]);
    }
  });

  it("barrido de lectores de pagos: vista_pagos le trae pedidos sin confirmar solo al head coach (la pantalla filtra por estado); descuentos e ingresos los ignoran", async () => {
    type Fila = { id: string; estado: string; informado_at: string | null };
    const pagina = async (quien: string) =>
      (await como<{ v: { filas: Fila[] } }>(quien, `SELECT public.vista_pagos(NULL, NULL, NULL, 500) AS v`)).rows[0]!.v.filas;
    const descuentos = async (quien: string) =>
      (await como<{ pago_id: string }>(quien, `SELECT pago_id FROM public.v_descuentos_otorgados`)).rows.map((d) => d.pago_id);

    // Monto menor al arancel: sin confirmar no es un descuento otorgado ni plata cobrada.
    const pendiente = await informar(AL_A, (await nuevaCuota(AL_A, 36000)).cobro, 30000);
    const rechazado = await informar(AL_A, (await nuevaCuota(AL_A, 36000)).cobro, 30000);
    await rechazar(HC_G, rechazado.id, "No figura en la cuenta");
    const ingresosAntes = await ingresosDelMes(HC_G);

    // vista_pagos devuelve las filas tal cual con la RLS de quien llama: el head coach recibe los dos pedidos
    // (por eso use-cobros-store se queda solo con CONFIRMADO); el coach con finanzas, ninguno.
    const delHeadCoach = await pagina(HC_G);
    expect(delHeadCoach.filter((f) => [pendiente.id, rechazado.id].includes(f.id)).map((f) => f.estado).sort()).toEqual(["PENDIENTE", "RECHAZADO"]);
    for (const quien of [CO_A, CO_B]) {
      const filas = await pagina(quien);
      expect(filas.filter((f) => f.informado_at !== null && f.estado !== "CONFIRMADO"), quien).toEqual([]);
    }
    // El head coach de PIRULO ve los pedidos de PIRULO, nunca los de GOZS.
    expect((await pagina(HC_P)).filter((f) => [pendiente.id, rechazado.id].includes(f.id))).toEqual([]);
    for (const quien of [HC_G, CO_A]) {
      const d = await descuentos(quien);
      expect(d, quien).not.toContain(pendiente.id);
      expect(d, quien).not.toContain(rechazado.id);
    }

    // Confirmado con su nota pasa a ser descuento y plata cobrada, por lo que informó el alumno.
    await confirmar(HC_G, pendiente.id, 36000, "Descuento acordado");
    expect(await descuentos(HC_G)).toContain(pendiente.id);
    expect(await descuentos(CO_A)).toContain(pendiente.id); // su asignado, ya confirmado: solo lectura
    expect(await ingresosDelMes(HC_G)).toBe(ingresosAntes + 30000);
  });

  it("la cuota la paga un proceso sin usuario (webhook con service_role o un job): el pedido se cierra igual, sin autor, y el cobro no se frena", async () => {
    const porServicio = await nuevaCuota(AL_A, 36000);
    const pedido = await informar(AL_A, porServicio.cobro, 36000);
    await db.transaction(async (tx: Transaction) => {
      await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role: "service_role" })]);
      await tx.query(`SET LOCAL ROLE service_role`);
      await tx.query(`SELECT public.registrar_pago($1, 36000, 'PASARELA_ONLINE', NULL)`, [porServicio.cobro]);
    });
    expect(await leerPago(pedido.id)).toMatchObject({ estado: "RECHAZADO", resuelto_por: null, motivo_rechazo: "La cuota se registró como pagada por otro medio." });
    expect(await auditoria(pedido.id)).toEqual([
      { accion: "PAGO_INFORMADO_CERRADO", motivo: "La cuota se registró como pagada por otro medio.", autorizado_por: null, organizacion_id: ORG_GOZS },
    ]);
    expect((await leerCobro(porServicio.cobro)).estado).toBe("PAGADO");

    // Sin JWT (pg_cron o mantenimiento): mismo cierre.
    const porJob = await nuevaCuota(AL_A, 36000);
    const otro = await informar(AL_A, porJob.cobro, 36000);
    await db.query(`UPDATE public.cobros SET estado = 'PAGADO' WHERE id = $1`, [porJob.cobro]);
    expect(await leerPago(otro.id)).toMatchObject({ estado: "RECHAZADO", resuelto_por: null });
    expect(await auditoria(otro.id)).toHaveLength(1);
  });

  it("alumno que pasa a otra organización: su pedido y su comprobante quedan en la de origen, que lo resuelve; la nueva no lee ni resuelve nada", async () => {
    const informada = await nuevaCuota(AL_M, 36000);
    const sinInformar = await nuevaCuota(AL_M, 36000);
    const pedido = await informar(AL_M, informada.cobro, 36000);
    const ruta = pedido.comprobante_path!;
    expect(await leer(HC_G, ruta)).toBe(1);

    await moverAPirulo(AL_M);
    expect((await leerPago(pedido.id)).organizacion_id).toBe(ORG_GOZS);

    // El comprobante es parte de los cobros de GOZS: la organización nueva no lo lee y la de origen sí.
    expect(await leer(HC_P, ruta)).toBe(0);
    expect(await leer(HC_G, ruta)).toBe(1);
    expect(await leer(AL_M, ruta)).toBe(1);
    expect(await idsVisibles(HC_P, [pedido.id])).toEqual([]);

    // Una cuota que quedó en GOZS ya no se informa por la app: el pedido nacería en PIRULO, lejos de su cuota.
    const otraFoto = await subir(AL_M);
    expect(await codigo(informarCon(AL_M, sinInformar.cobro, 36000, otraFoto, clave()))).toBe("P0002");
    const filas = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.pagos WHERE cobro_id = $1`, [sinInformar.cobro]);
    expect(filas.rows[0]!.n).toBe(0);

    // El pedido no queda colgado: lo resuelve el head coach de la organización donde se generó, y solo él.
    for (const accion of [confirmar(HC_P, pedido.id, 36000), rechazar(HC_P, pedido.id, "No figura")]) expect(await codigo(accion)).toBe("P0002");
    expect((await confirmar(HC_G, pedido.id, 36000)).rows[0]).toMatchObject({ id: informada.cobro, estado: "PAGADO" });
    expect(await leerPago(pedido.id)).toMatchObject({ estado: "CONFIRMADO", confirmado_por: HC_G, organizacion_id: ORG_GOZS });
    expect(await auditoria(pedido.id)).toEqual([
      { accion: "PAGO_INFORMADO_CONFIRMADO", motivo: null, autorizado_por: HC_G, organizacion_id: ORG_GOZS },
    ]);
  });

  it("quien fue alumno de una organización y hoy es head coach de otra no resuelve su propio pedido de la primera (P0002, sin escribir)", async () => {
    const { cobro } = await nuevaCuota(AL_X, 36000);
    const pedido = await informar(AL_X, cobro, 36000);
    await moverAPirulo(AL_X);
    await db.query(`UPDATE public.perfiles SET rol = 'ADMIN' WHERE id = $1`, [AL_X]);
    const m = await db.query<{ rol: string; organizacion_id: string }>(`SELECT rol, organizacion_id FROM public.organizacion_miembros WHERE perfil_id = $1`, [AL_X]);
    expect(m.rows[0]).toEqual({ rol: "HEAD_COACH", organizacion_id: ORG_PIRULO });
    // El pedido sigue siendo suyo (lo lee), pero es de GOZS.
    expect(await idsVisibles(AL_X, [pedido.id])).toEqual([pedido.id]);

    // La función lo rechaza por la organización del pedido; antes llegaba hasta la última escritura.
    expect(await codigo(confirmar(AL_X, pedido.id, 36000))).toBe("P0002");
    expect(await codigo(rechazar(AL_X, pedido.id, "Me lo rechazo yo"))).toBe("P0002");
    expect(await leerPago(pedido.id)).toMatchObject({ estado: "PENDIENTE", resuelto_por: null, motivo_rechazo: null });
    expect((await leerCobro(cobro)).estado).toBe("PENDIENTE");
    expect(await auditoria(pedido.id)).toEqual([]);

    // Lo sigue resolviendo el head coach de GOZS.
    expect((await rechazar(HC_G, pedido.id, "No figura en la cuenta")).rows[0]).toMatchObject({ estado: "RECHAZADO", resuelto_por: HC_G });
  });
});

// ---------------------------------------------------------------------------
// CASO DOCUMENTADO: defecto de develop, NO de esta pieza, y sin arreglar acá
// ---------------------------------------------------------------------------
// registrar_pago y renovar_contratacion (migraciones de develop, anteriores a esta pieza) autorizan con
// es_admin(), que responde «soy head coach» sin mirar de qué organización es la cuota; y la RESTRICTIVE por
// organización de cobros, pagos y contrataciones deja pasar «alumno_id = yo». Juntas: quien fue alumno de una
// organización y hoy es head coach de OTRA da por pagada su propia cuota vieja, con el monto que elija. Es la
// misma puerta que esta pieza cerró en confirmar_pago_informado y rechazar_pago_informado.
//
// El primer caso fija lo que pasa HOY, para que el día que se arregle falle y haya que darlo vuelta: cada
// línea marcada «HOY» pasa a esperar P0002 y nada escrito. No es un contrato: es un defecto conocido.
// Escenario, impacto y arreglo propuesto: reporte de la revisión de seguridad de equipo y cobros.
describe("Pagos por confirmar · caso documentado (defecto de develop, sin arreglar): registrar_pago y renovar_contratacion entre organizaciones", () => {
  type Fila = { estado: string; monto: string; organizacion_id: string };
  const registrar = (quien: string, cobro: string, monto: number) =>
    como<Cobro>(quien, `SELECT * FROM public.registrar_pago($1, $2, 'EFECTIVO', NULL)`, [cobro, monto]);
  const cuotasDe = async (contr: string) =>
    (await db.query<Fila>(`SELECT estado, monto::text AS monto, organizacion_id FROM public.cobros WHERE contratacion_id = $1 ORDER BY estado, created_at`, [contr])).rows;
  const pagosDe = async (contr: string) =>
    (await db.query<Fila & { id: string; monto_lista: string; confirmado_por: string | null }>(
      `SELECT id, estado, monto::text AS monto, monto_lista::text AS monto_lista, organizacion_id, confirmado_por FROM public.pagos WHERE contratacion_id = $1 ORDER BY created_at`,
      [contr],
    )).rows;
  const contratacion = async (contr: string) =>
    (await db.query<{ fecha_fin: string; precio_pactado: string; organizacion_id: string }>(
      `SELECT fecha_fin::text AS fecha_fin, precio_pactado::text AS precio_pactado, organizacion_id FROM public.contrataciones WHERE id = $1`,
      [contr],
    )).rows[0]!;
  const deudaEnGozs = async () =>
    Number((await como<{ total: string }>(HC_G, `SELECT coalesce(sum(monto), 0)::text AS total FROM public.cobros WHERE alumno_id = $1 AND estado IN ('PENDIENTE', 'VENCIDO')`, [AL_Y])).rows[0]!.total);

  let aMano: { contr: string; cobro: string };
  let aRenovar: { contr: string; cobro: string };
  let conPedido: { contr: string; cobro: string };
  let pedido: Pago;

  beforeAll(async () => {
    aMano = await nuevaCuota(AL_Y, 36000);
    aRenovar = await nuevaCuota(AL_Y, 36000);
    conPedido = await nuevaCuota(AL_Y, 36000);
    pedido = await informar(AL_Y, conPedido.cobro, 36000);

    // Mientras es alumno, acá o en la otra organización, no se registra un pago a sí mismo.
    expect(await codigo(registrar(AL_Y, aMano.cobro, 1))).toBe("42501");
    await como(SUPER, `SELECT public.fijar_organizacion_activa($1)`, [ORG_GOZS]);
    await como(SUPER, `SELECT public.mover_persona_org($1, $2)`, [AL_Y, ORG_PIRULO]);
    expect(await codigo(registrar(AL_Y, aMano.cobro, 1))).toBe("42501");

    // Pasa a head coach de PIRULO. (Por atrás: el camino de producto es una invitación aceptada o un cambio de rol.)
    await db.query(`UPDATE public.perfiles SET rol = 'ADMIN' WHERE id = $1`, [AL_Y]);
    const m = await db.query<{ rol: string; organizacion_id: string }>(`SELECT rol, organizacion_id FROM public.organizacion_miembros WHERE perfil_id = $1`, [AL_Y]);
    expect(m.rows[0]).toEqual({ rol: "HEAD_COACH", organizacion_id: ORG_PIRULO });
  });

  it("DEFECTO CONOCIDO: quien fue alumno de una organización y hoy es head coach de otra da por pagada su propia cuota vieja, la renueva y le cambia el precio", async () => {
    expect(await deudaEnGozs()).toBe(108000);
    // El alcance es su propia cuota: otro head coach de PIRULO no llega a una cuota de GOZS.
    expect(await codigo(registrar(HC_P, aMano.cobro, 1))).toBe("P0002");

    // HOY: registrar_pago acepta. La cuota de GOZS queda PAGADA por 1 peso y el pago nace en PIRULO.
    expect(await codigo(registrar(AL_Y, aMano.cobro, 1))).toBe("ok");
    expect(await cuotasDe(aMano.contr)).toEqual([{ estado: "PAGADO", monto: "1.00", organizacion_id: ORG_GOZS }]);
    const pagos = await pagosDe(aMano.contr);
    expect(pagos).toEqual([
      { id: pagos[0]!.id, estado: "CONFIRMADO", monto: "1.00", monto_lista: "36000.00", organizacion_id: ORG_PIRULO, confirmado_por: AL_Y },
    ]);
    // GOZS pierde la deuda de esa cuota y no ve ningún pago que la explique.
    expect(await deudaEnGozs()).toBe(72000);
    expect(await idsVisibles(HC_G, [pagos[0]!.id])).toEqual([]);
    expect(await idsVisibles(HC_P, [pagos[0]!.id])).toEqual([pagos[0]!.id]);

    // HOY: renovar_contratacion también. Paga por 1 peso la cuota del período que sigue y corre la vigencia en GOZS.
    const antes = await contratacion(aRenovar.contr);
    expect(await codigo(como(AL_Y, `SELECT * FROM public.renovar_contratacion($1, 1, 'EFECTIVO', $2)`, [aRenovar.contr, clave()]))).toBe("ok");
    const despues = await contratacion(aRenovar.contr);
    expect(despues.organizacion_id).toBe(ORG_GOZS);
    expect(despues.fecha_fin > antes.fecha_fin).toBe(true);
    expect((await cuotasDe(aRenovar.contr)).filter((c) => c.estado === "PAGADO")).toMatchObject([{ monto: "1.00" }]);
    expect(await pagosDe(aRenovar.contr)).toMatchObject([{ estado: "CONFIRMADO", monto: "1.00", organizacion_id: ORG_PIRULO, confirmado_por: AL_Y }]);

    // HOY: la misma combinación deja editar por la tabla su contratación vieja de GOZS (sin pasar por una RPC).
    const editadas = await como<{ id: string }>(AL_Y, `UPDATE public.contrataciones SET precio_pactado = 1 WHERE id = $1 RETURNING id`, [aRenovar.contr]);
    expect(editadas.rows).toHaveLength(1);
    expect((await contratacion(aRenovar.contr)).precio_pactado).toBe("1.00");
  });

  it("con un pedido pendiente en la cuota, registrar_pago desde la otra organización falla y no escribe: el pedido lo sigue resolviendo GOZS", async () => {
    // Hoy lo frena la RLS del registro de auditoría del cierre del pedido (42501); con registrar_pago arreglado será P0002.
    expect(["42501", "P0002"]).toContain(await codigo(registrar(AL_Y, conPedido.cobro, 1)));
    expect(await leerPago(pedido.id)).toMatchObject({ estado: "PENDIENTE", resuelto_por: null, motivo_rechazo: null, organizacion_id: ORG_GOZS });
    expect(await cuotasDe(conPedido.contr)).toEqual([{ estado: "PENDIENTE", monto: "36000.00", organizacion_id: ORG_GOZS }]);
    expect(await pagosDe(conPedido.contr)).toHaveLength(1);
    expect(await auditoria(pedido.id)).toEqual([]);
    expect((await confirmar(HC_G, pedido.id, 36000)).rows[0]).toMatchObject({ id: conPedido.cobro, estado: "PAGADO" });
  });
});
