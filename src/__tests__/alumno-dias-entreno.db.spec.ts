import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1854 · Alumno · días y calendario: public.alumno_dias_entreno y el bloque `diasEntreno` de
// sync_alumno. Quién escribe (solo el alumno, solo su fila, solo días y hora), quién lee (el alumno, sus
// coaches asignados y el head coach; nadie más) y la organización que no se cambia. Dos organizaciones,
// datos inventados.

const MIG = "20261231272000_alumno_dias_entreno.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const uid = (n: number) => `26900000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const SUPER = uid(1);
const HC_G = uid(2);
const CO_G = uid(3); // titular de A1; apoyo de A3
const CO2_G = uid(4); // titular de A2 y A3: no tiene asignado a A1
const A1 = uid(11);
const A2 = uid(12);
const A3 = uid(13);
const A6 = uid(16); // sin días elegidos
const HC_P = uid(31);
const CO_P = uid(32);
const A_P = uid(33);

let db: PGlite;
let ORG_GOZS: string;
let ORG_PIRULO: string;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function codigoDe(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { code?: string }).code ?? "sin-codigo";
  }
  return "ok";
}

/** El upsert que manda PostgREST desde la cola del alumno: solo alumno_id, dias y hora. */
const guardar = (sub: string, alumno: string, dias: number[], hora: string) =>
  como(
    sub,
    `INSERT INTO public.alumno_dias_entreno (alumno_id, dias, hora) VALUES ($1, $2::smallint[], $3::time)
     ON CONFLICT (alumno_id) DO UPDATE SET alumno_id = EXCLUDED.alumno_id, dias = EXCLUDED.dias, hora = EXCLUDED.hora`,
    [alumno, `{${dias.join(",")}}`, hora],
  );

const leer = async (sub: string, alumno: string) =>
  (
    await como<{ dias: number[]; hora: string }>(
      sub,
      `SELECT dias, to_char(hora, 'HH24:MI') AS hora FROM public.alumno_dias_entreno WHERE alumno_id = $1`,
      [alumno],
    )
  ).rows;

type BloqueDias = { version: string; sinCambios?: boolean; elegidos?: { dias: number[]; hora: string } | null };
const sync = async (sub: string, versiones: Record<string, unknown> | null) =>
  (await como<{ r: Record<string, unknown> & { diasEntreno?: BloqueDias } }>(sub, `SELECT public.sync_alumno($1::jsonb) AS r`, [
    versiones === null ? null : JSON.stringify(versiones),
  ])).rows[0]!.r;

async function altaUsuario(id: string, rol: string, profesor: string | null, org: string, nombre: string) {
  const email = `${id.slice(-4)}@t269`;
  await db.query(`INSERT INTO auth.users (id, email, raw_app_meta_data) VALUES ($1, $2, $3)`, [
    id, email, JSON.stringify({ rol, organizacion_id: org }),
  ]);
  await db.query(
    `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia)
     VALUES ($1, $2, $3, $4::public.rol_usuario, $5, 'ACTIVA')
     ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
       nombre_completo = EXCLUDED.nombre_completo`,
    [id, email, nombre, rol, profesor],
  );
}

beforeAll(async () => {
  db = await crearDbMigrada();
  await aplicarMigracion(db, SQL_MIG); // idempotente: ya la aplicó el snapshot
  await aplicarMigracion(db, SQL_MIG);

  ORG_GOZS = (await db.query<{ id: string }>(`SELECT id FROM public.organizaciones WHERE slug = 'gozs'`)).rows[0]!.id;
  await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'super@t269')`, [SUPER]);
  await db.query(`INSERT INTO public.platform_admins (user_id) VALUES ($1)`, [SUPER]);
  await db.exec(`UPDATE private.plataforma_config SET valor = true WHERE clave = 'permitir_varias_organizaciones'`);
  ORG_PIRULO = (await como<{ v: string }>(SUPER, `SELECT public.crear_organizacion('PIRULO', 'pirulo') AS v`)).rows[0]!.v;

  await altaUsuario(HC_G, "ADMIN", null, ORG_GOZS, "Head Uno");
  await altaUsuario(CO_G, "ENTRENADOR", null, ORG_GOZS, "Coach Uno");
  await altaUsuario(CO2_G, "ENTRENADOR", null, ORG_GOZS, "Coach Dos");
  await altaUsuario(A1, "ALUMNO", CO_G, ORG_GOZS, "Alumno Uno");
  await altaUsuario(A2, "ALUMNO", CO2_G, ORG_GOZS, "Alumno Dos");
  await altaUsuario(A3, "ALUMNO", CO2_G, ORG_GOZS, "Alumno Tres");
  await altaUsuario(A6, "ALUMNO", CO_G, ORG_GOZS, "Alumno Seis");
  await altaUsuario(HC_P, "ADMIN", null, ORG_PIRULO, "Head Pirulo");
  await altaUsuario(CO_P, "ENTRENADOR", null, ORG_PIRULO, "Coach Pirulo");
  await altaUsuario(A_P, "ALUMNO", CO_P, ORG_PIRULO, "Alumno Pirulo");
  await db.query(`UPDATE public.perfiles SET profesor_apoyo_id = $1 WHERE id = $2`, [CO_G, A3]);

}, 180_000);

afterAll(async () => {
  await db?.close();
});

describe("alumno_dias_entreno · estructura y permisos", () => {
  it("la tabla tiene RLS, organizacion_id NOT NULL y los triggers de organización", async () => {
    const t = await db.query<{ rls: boolean; nulo: string }>(
      `SELECT c.relrowsecurity AS rls,
              (SELECT is_nullable FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'alumno_dias_entreno' AND column_name = 'organizacion_id') AS nulo
       FROM pg_class c WHERE c.oid = 'public.alumno_dias_entreno'::regclass`,
    );
    expect(t.rows[0]).toEqual({ rls: true, nulo: "NO" });
    const trg = await db.query<{ n: string }>(
      `SELECT tgname AS n FROM pg_trigger WHERE tgrelid = 'public.alumno_dias_entreno'::regclass AND NOT tgisinternal ORDER BY 1`,
    );
    expect(trg.rows.map((r) => r.n)).toEqual([
      "organizacion_id_inmutable",
      "trg_alumno_dias_entreno_normalizar",
      "trg_organizacion_id_por_defecto",
    ]);
  });

  it("authenticated solo puede escribir alumno_id, dias y hora; anon no tiene nada", async () => {
    const cols = await db.query<{ p: string; c: string }>(
      `SELECT privilege_type AS p, column_name AS c FROM information_schema.column_privileges
       WHERE table_schema = 'public' AND table_name = 'alumno_dias_entreno' AND grantee = 'authenticated'
         AND privilege_type IN ('INSERT', 'UPDATE') ORDER BY 1, 2`,
    );
    expect(cols.rows).toEqual([
      { p: "INSERT", c: "alumno_id" },
      { p: "INSERT", c: "dias" },
      { p: "INSERT", c: "hora" },
      { p: "UPDATE", c: "alumno_id" },
      { p: "UPDATE", c: "dias" },
      { p: "UPDATE", c: "hora" },
    ]);
    const tabla = await db.query<{ g: string; p: string }>(
      `SELECT grantee AS g, privilege_type AS p FROM information_schema.role_table_grants
       WHERE table_schema = 'public' AND table_name = 'alumno_dias_entreno' AND grantee IN ('anon', 'authenticated', 'PUBLIC')
       ORDER BY 1, 2`,
    );
    expect(tabla.rows).toEqual([
      { g: "authenticated", p: "DELETE" },
      { g: "authenticated", p: "SELECT" },
    ]);
  });

  it("no hay política de escritura para el staff: las de INSERT, UPDATE y DELETE atan la fila a quien llama", async () => {
    const r = await db.query<{ cmd: string; q: string }>(
      `SELECT cmd, coalesce(qual, '') || ' ' || coalesce(with_check, '') AS q FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'alumno_dias_entreno' AND permissive = 'PERMISSIVE' AND roles = '{authenticated}'
       ORDER BY 1`,
    );
    expect(r.rows.map((x) => x.cmd)).toEqual(["DELETE", "INSERT", "SELECT", "UPDATE"]);
    for (const { cmd, q } of r.rows) {
      if (cmd === "SELECT") continue;
      expect(q, cmd).toContain("alumno_id = ( SELECT auth.uid()");
      expect(q, cmd).not.toMatch(/mis_alumnos|es_admin|es_entrenador/);
    }
  });

});

describe("alumno_dias_entreno · el alumno escribe solo lo suyo", () => {
  it("guarda sus días (la organización la pone la base) y los vuelve a guardar sin duplicar", async () => {
    await guardar(A1, A1, [5, 1, 3, 1], "19:00");
    expect(await leer(A1, A1)).toEqual([{ dias: [1, 3, 5], hora: "19:00" }]);
    const org = await db.query<{ o: string }>(`SELECT organizacion_id::text AS o FROM public.alumno_dias_entreno WHERE alumno_id = $1`, [A1]);
    expect(org.rows).toEqual([{ o: ORG_GOZS }]);

    // Mismo envío otra vez (reintento de la cola): una sola fila, mismo contenido.
    await guardar(A1, A1, [5, 1, 3, 1], "19:00");
    await guardar(A1, A1, [2, 4], "07:30");
    expect(await leer(A1, A1)).toEqual([{ dias: [2, 4], hora: "07:30" }]);
    const n = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM public.alumno_dias_entreno WHERE alumno_id = $1`, [A1]);
    expect(n.rows[0]!.n).toBe(1);
  });

  it("no puede escribir la fila de otro alumno, ni siendo su coach o el head coach", async () => {
    await guardar(A2, A2, [2, 4], "18:00");
    expect(await codigoDe(guardar(A1, A2, [1], "19:00"))).toBe("42501");
    expect(await codigoDe(guardar(CO2_G, A2, [1], "19:00"))).toBe("42501");
    expect(await codigoDe(guardar(HC_G, A2, [1], "19:00"))).toBe("42501");
    // Un alumno sin fila tampoco recibe una ajena.
    expect(await codigoDe(guardar(CO_G, A6, [1], "19:00"))).toBe("42501");
    expect(await leer(A2, A2)).toEqual([{ dias: [2, 4], hora: "18:00" }]);

    const upd = await como(CO2_G, `UPDATE public.alumno_dias_entreno SET hora = '06:00' WHERE alumno_id = $1 RETURNING 1`, [A2]);
    expect(upd.rows).toHaveLength(0);
    const del = await como(HC_G, `DELETE FROM public.alumno_dias_entreno WHERE alumno_id = $1 RETURNING 1`, [A2]);
    expect(del.rows).toHaveLength(0);
    expect(await leer(A2, A2)).toEqual([{ dias: [2, 4], hora: "18:00" }]);
  });

  it("rechaza días que no existen, listas vacías y horas que no son en punto o y media", async () => {
    expect(await codigoDe(guardar(A3, A3, [0, 1], "19:00"))).toBe("23514");
    expect(await codigoDe(guardar(A3, A3, [8], "19:00"))).toBe("23514");
    expect(await codigoDe(guardar(A3, A3, [], "19:00"))).toBe("23514");
    expect(await codigoDe(guardar(A3, A3, [1], "19:15"))).toBe("23514");
    expect(await leer(A3, A3)).toEqual([]);
  });

  it("no puede tocar la organización de su fila", async () => {
    expect(
      await codigoDe(como(A1, `UPDATE public.alumno_dias_entreno SET organizacion_id = $2 WHERE alumno_id = $1`, [A1, ORG_PIRULO])),
    ).toBe("42501");
    // Tampoco al crearla: lo que mande se rechaza por columna.
    expect(
      await codigoDe(
        como(A3, `INSERT INTO public.alumno_dias_entreno (alumno_id, organizacion_id, dias, hora) VALUES ($1, $2, '{1}', '19:00')`, [A3, ORG_PIRULO]),
      ),
    ).toBe("42501");
  });

  it("organizacion_id es inmutable también para quien sí tiene permiso sobre la columna (org_definer con usuario en sesión)", async () => {
    let error: { code?: string; message?: string } = {};
    try {
      await db.transaction(async (tx: Transaction) => {
        await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: HC_G, role: "authenticated" })]);
        await tx.query(`SET LOCAL ROLE org_definer`);
        return tx.query(`UPDATE public.alumno_dias_entreno SET organizacion_id = $2 WHERE alumno_id = $1`, [A1, ORG_PIRULO]);
      });
    } catch (e) {
      error = e as { code?: string; message?: string };
    }
    expect(error.code).toBe("42501");
    expect(error.message).toContain("no se cambia");
    const org = await db.query<{ o: string }>(`SELECT organizacion_id::text AS o FROM public.alumno_dias_entreno WHERE alumno_id = $1`, [A1]);
    expect(org.rows).toEqual([{ o: ORG_GOZS }]);
  });

  it("puede borrar su fila, y volver a guardarla", async () => {
    await guardar(A3, A3, [6], "10:00");
    const del = await como(A3, `DELETE FROM public.alumno_dias_entreno WHERE alumno_id = $1 RETURNING 1`, [A3]);
    expect(del.rows).toHaveLength(1);
    // Borrar otra vez (reintento) no falla.
    const otra = await como(A3, `DELETE FROM public.alumno_dias_entreno WHERE alumno_id = $1 RETURNING 1`, [A3]);
    expect(otra.rows).toHaveLength(0);
    await guardar(A3, A3, [6, 7], "10:00");
    expect(await leer(A3, A3)).toEqual([{ dias: [6, 7], hora: "10:00" }]);
  });

  it("updated_at cambia cuando el alumno cambia sus días, no cuando guarda lo mismo", async () => {
    const antes = (await db.query<{ u: string }>(`SELECT updated_at::text AS u FROM public.alumno_dias_entreno WHERE alumno_id = $1`, [A3])).rows[0]!.u;
    await guardar(A3, A3, [6, 7], "10:00");
    const igual = (await db.query<{ u: string }>(`SELECT updated_at::text AS u FROM public.alumno_dias_entreno WHERE alumno_id = $1`, [A3])).rows[0]!.u;
    expect(igual).toBe(antes);
    await db.query(`UPDATE public.alumno_dias_entreno SET updated_at = now() - interval '1 day' WHERE alumno_id = $1`, [A3]);
    await guardar(A3, A3, [6], "10:30");
    const r = await db.query<{ reciente: boolean }>(
      `SELECT updated_at > now() - interval '1 hour' AS reciente FROM public.alumno_dias_entreno WHERE alumno_id = $1`,
      [A3],
    );
    expect(r.rows[0]!.reciente).toBe(true);
  });
});

describe("alumno_dias_entreno · quién lee", () => {
  beforeAll(async () => {
    await guardar(A1, A1, [1, 3, 5], "19:00");
    await guardar(A_P, A_P, [2], "08:00");
  });

  it("el coach asignado (titular o de apoyo) y el head coach leen", async () => {
    expect(await leer(CO_G, A1)).toEqual([{ dias: [1, 3, 5], hora: "19:00" }]);
    expect(await leer(HC_G, A1)).toEqual([{ dias: [1, 3, 5], hora: "19:00" }]);
    // CO_G es apoyo de A3.
    expect(await leer(CO_G, A3)).toHaveLength(1);
    expect(await leer(CO2_G, A3)).toHaveLength(1);
  });

  it("un coach no asignado y otro alumno no leen", async () => {
    expect(await leer(CO2_G, A1)).toEqual([]);
    expect(await leer(A2, A1)).toEqual([]);
    const todo = await como<{ a: string }>(A2, `SELECT alumno_id::text AS a FROM public.alumno_dias_entreno`);
    expect(todo.rows.map((r) => r.a)).toEqual([A2]);
  });

  it("otra organización no lee ni con su head coach ni con su coach, y al revés", async () => {
    expect(await leer(HC_P, A1)).toEqual([]);
    expect(await leer(CO_P, A1)).toEqual([]);
    expect(await leer(HC_G, A_P)).toEqual([]);
    expect(await leer(CO_G, A_P)).toEqual([]);
    expect(await leer(CO_P, A_P)).toEqual([{ dias: [2], hora: "08:00" }]);
    const vistoPorPirulo = await como<{ o: string }>(HC_P, `SELECT DISTINCT organizacion_id::text AS o FROM public.alumno_dias_entreno`);
    expect(vistoPorPirulo.rows).toEqual([{ o: ORG_PIRULO }]);
  });

  it("anon no lee", async () => {
    const codigo = await codigoDe(
      db.transaction(async (tx: Transaction) => {
        await tx.query(`SET LOCAL ROLE anon`);
        return tx.query(`SELECT 1 FROM public.alumno_dias_entreno`);
      }),
    );
    expect(codigo).toBe("42501");
  });
});

describe("sync_alumno · bloque diasEntreno", () => {
  it("un cliente que no pide la clave recibe lo mismo que antes", async () => {
    for (const versiones of [null, { plan: null, sesiones: null, clases: null, racha: null }]) {
      const r = await sync(A1, versiones);
      expect(Object.keys(r).sort()).toEqual(["plan", "racha", "sesiones"]);
    }
  });

  it("con la clave, trae los días y la hora del alumno y nada más de la fila", async () => {
    const r = await sync(A1, { diasEntreno: null });
    expect(r.diasEntreno).toEqual({ version: expect.any(String), elegidos: { dias: [1, 3, 5], hora: "19:00" } });
  });

  it("con la versión al día responde sinCambios, y vuelve a mandar el bloque cuando el alumno cambia sus días", async () => {
    const v1 = (await sync(A1, { diasEntreno: null })).diasEntreno!.version;
    expect((await sync(A1, { diasEntreno: v1 })).diasEntreno).toEqual({ version: v1, sinCambios: true });

    await guardar(A1, A1, [1, 3], "19:00");
    const r2 = (await sync(A1, { diasEntreno: v1 })).diasEntreno!;
    expect(r2.version).not.toBe(v1);
    expect(r2.elegidos).toEqual({ dias: [1, 3], hora: "19:00" });
    await guardar(A1, A1, [1, 3, 5], "19:00");
    expect((await sync(A1, { diasEntreno: null })).diasEntreno!.version).toBe(v1);
  });

  it("sin días elegidos, el bloque llega con elegidos en null", async () => {
    const r = (await sync(A6, { diasEntreno: null })).diasEntreno!;
    expect(r.elegidos).toBeNull();
    expect((await sync(A6, { diasEntreno: r.version })).diasEntreno).toEqual({ version: r.version, sinCambios: true });
  });

  it("cada uno recibe solo lo suyo: el coach que sincroniza como alumno no recibe los días de su alumno", async () => {
    expect((await sync(CO_G, { diasEntreno: null })).diasEntreno!.elegidos).toBeNull();
    expect((await sync(A2, { diasEntreno: null })).diasEntreno!.elegidos).toEqual({ dias: [2, 4], hora: "18:00" });
  });

  it("la función sigue siendo INVOKER, STABLE y sin referencia directa a auth.", async () => {
    const r = await db.query<{ definer: boolean; vol: string; def: string }>(
      `SELECT prosecdef AS definer, provolatile AS vol, pg_get_functiondef(oid) AS def
       FROM pg_proc WHERE oid = 'public.sync_alumno(jsonb)'::regprocedure`,
    );
    expect(r.rows[0]!.definer).toBe(false);
    expect(r.rows[0]!.vol).toBe("s");
    expect(r.rows[0]!.def.replace(/--[^\n]*/g, "")).not.toMatch(/\bauth\./);
    expect(r.rows[0]!.def).toContain("private.uid_actual()");
  });
});
