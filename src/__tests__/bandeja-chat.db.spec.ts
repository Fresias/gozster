import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1659 (OPT-04): bandeja del chat con límite, cursor y versión; staff con rol y nombres del
// staff dado de baja. SECURITY INVOKER: la RLS de conversaciones/mensajes decide qué se ve.

const MIGRACION = "20261231121659_opt04_chat_bandeja_version_y_staff.sql";

const COACH = "00000000-0000-0000-0000-00000000c0ac";
const OTRO_COACH = "00000000-0000-0000-0000-0000000000c2";
const COACH_BAJA = "00000000-0000-0000-0000-0000000000cb";
const AJENO = "00000000-0000-0000-0000-0000000000a5";
const CONV_AJENO = "40000000-0000-0000-0000-0000000000a5";
const N = 140;

const alumno = (i: number) => `10000000-0000-0000-0000-${String(i).padStart(12, "0")}`;
const conv = (i: number) => `20000000-0000-0000-0000-${String(i).padStart(12, "0")}`;
// Tres conversaciones con no leídos del alumno y sin actividad reciente (las más viejas).
const CON_NO_LEIDOS = [1, 2, 3];
const TRUNCADA = 10; // último mensaje de 900 caracteres
const STAFF_SIN_LEER = 20; // último mensaje del staff, sin leer por el alumno

type Rol = "anon" | "authenticated" | "service_role";
type Conv = {
  id: string;
  alumno_id: string;
  ultimo_contenido: string | null;
  ultimo_truncado: boolean;
  ultimo_leido: boolean | null;
  no_leidos: number;
};
type Bandeja = {
  version: string;
  sin_cambios?: boolean;
  total: number;
  no_leidos_total: number;
  siguiente: { con_no_leidos: boolean; updated_at: string; id: string } | null;
  conversaciones: Conv[];
  staff_baja: Array<{ id: string; nombre_completo: string; rol: string }>;
};

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

async function bandeja(sub: string, limite = 30, cursor: unknown = null, version: string | null = null) {
  const { rows } = await como<{ b: Bandeja }>(
    "authenticated",
    sub,
    `SELECT public.bandeja_chat($1, $2::jsonb, $3) AS b`,
    [limite, cursor === null ? null : JSON.stringify(cursor), version],
  );
  return rows[0]!.b;
}

async function todas(sub: string): Promise<Conv[]> {
  const b = await bandeja(sub, 100);
  return b.siguiente ? [...b.conversaciones, ...(await bandeja(sub, 100, b.siguiente)).conversaciones] : b.conversaciones;
}

describe("GOZS-1659 (OPT-04): bandeja_chat, versión y staff (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    const usuarios = [
      `('${COACH}','c1@opt04.test')`,
      `('${OTRO_COACH}','c2@opt04.test')`,
      `('${COACH_BAJA}','cb@opt04.test')`,
      `('${AJENO}','ajeno@opt04.test')`,
      ...Array.from({ length: N }, (_, k) => `('${alumno(k + 1)}','a${k + 1}@opt04.test')`),
    ];
    const perfiles = [
      `('${COACH}','c1@opt04.test','Coach Uno','ENTRENADOR',NULL)`,
      `('${OTRO_COACH}','c2@opt04.test','Coach Dos','ENTRENADOR',NULL)`,
      `('${COACH_BAJA}','cb@opt04.test','Coach Retirada','ENTRENADOR',NULL)`,
      `('${AJENO}','ajeno@opt04.test','Ajeno','ALUMNO','${OTRO_COACH}')`,
      ...Array.from({ length: N }, (_, k) => `('${alumno(k + 1)}','a${k + 1}@opt04.test','Alumno ${k + 1}','ALUMNO','${COACH}')`),
    ];
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES ${usuarios.join(",")};
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES ${perfiles.join(",")}
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
        profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      UPDATE public.perfiles SET estado_cuenta = 'BAJA_ADMINISTRATIVA', fecha_baja = now() WHERE id = '${COACH_BAJA}';
    `);
    // Conversación i: updated_at más reciente cuanto mayor es i (las 1..3 son las más viejas).
    const convs = Array.from(
      { length: N },
      (_, k) => `('${conv(k + 1)}','${alumno(k + 1)}','${COACH}', now() - interval '${N - k} hours')`,
    );
    convs.push(`('${CONV_AJENO}','${AJENO}','${OTRO_COACH}', now())`);
    await db.exec(
      `INSERT INTO public.conversaciones (id, alumno_id, responsable_id, created_at) VALUES ${convs.join(",")};`,
    );
    const msgs: string[] = [];
    for (let i = 1; i <= N; i++) {
      const t = `now() - interval '${N - i + 1} hours'`;
      msgs.push(`('${conv(i)}','${COACH}','hola ${i}',true, ${t} - interval '10 minutes')`);
      if (CON_NO_LEIDOS.includes(i)) {
        msgs.push(`('${conv(i)}','${alumno(i)}','sin leer A ${i}',false, ${t} - interval '5 minutes')`);
        msgs.push(`('${conv(i)}','${alumno(i)}','sin leer B ${i}',false, ${t})`);
      } else if (i === TRUNCADA) {
        msgs.push(`('${conv(i)}','${alumno(i)}','${"x".repeat(900)}',true, ${t})`);
      } else if (i === STAFF_SIN_LEER) {
        msgs.push(`('${conv(i)}','${COACH_BAJA}','mensaje de la coach retirada',false, ${t})`);
      } else {
        msgs.push(`('${conv(i)}','${alumno(i)}','gracias ${i}',true, ${t})`);
      }
    }
    msgs.push(`('${CONV_AJENO}','${AJENO}','ajeno sin leer',false, now())`);
    await db.exec(
      `INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, leido, created_at) VALUES ${msgs.join(",")};`,
    );
    // El trigger de mensajes sube updated_at; se fija el orden de actividad de forma determinista.
    await db.exec(
      `ALTER TABLE public.conversaciones DISABLE TRIGGER trg_conversaciones_updated_at;
       UPDATE public.conversaciones c SET updated_at = now() - make_interval(hours => ${N} - (right(c.id::text, 12))::int + 1)
        WHERE c.responsable_id = '${COACH}';
       ALTER TABLE public.conversaciones ENABLE TRIGGER trg_conversaciones_updated_at;`,
    );
  }, 120_000);

  it("la migración es idempotente; bandeja y versión son SECURITY INVOKER, anon no ejecuta", async () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await db.exec(sql);
    await db.exec(sql);
    const { rows } = await db.query<{ f: string; prosecdef: boolean }>(
      `SELECT p.oid::regprocedure::text AS f, p.prosecdef FROM pg_proc p
        WHERE p.oid IN ('public.bandeja_chat(integer,jsonb,text)'::regprocedure,
                        'private.version_bandeja_chat()'::regprocedure,
                        'private.staff_dado_de_baja_chat()'::regprocedure,
                        'public.listar_entrenadores_staff()'::regprocedure)`,
    );
    const def = Object.fromEntries(rows.map((r) => [r.f, r.prosecdef]));
    expect(def["bandeja_chat(integer,jsonb,text)"]).toBe(false);
    expect(def["private.version_bandeja_chat()"]).toBe(false);
    expect(def["private.staff_dado_de_baja_chat()"]).toBe(true);
    expect(def["listar_entrenadores_staff()"]).toBe(true);
    await expect(como("anon", null, `SELECT public.bandeja_chat()`)).rejects.toThrow(/permission denied/i);
  });

  it("listar_entrenadores_staff suma rol y sigue sin el staff dado de baja", async () => {
    const { rows } = await como<{ id: string; nombre_completo: string; rol: string }>(
      "authenticated",
      COACH,
      `SELECT * FROM public.listar_entrenadores_staff()`,
    );
    const ids = rows.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining([COACH, OTRO_COACH]));
    expect(ids).not.toContain(COACH_BAJA);
    expect(rows.find((r) => r.id === COACH)?.rol).toBe("ENTRENADOR");
    expect(rows.every((r) => r.rol === "ENTRENADOR" || r.rol === "ADMIN")).toBe(true);
  });

  it("el límite se respeta y los no leídos van primero", async () => {
    const b = await bandeja(COACH, 30);
    expect(b.conversaciones).toHaveLength(30);
    expect(b.total).toBe(N);
    expect(b.siguiente).not.toBeNull();
    expect(b.no_leidos_total).toBe(6);
    const primeras = b.conversaciones.slice(0, 3).map((c) => c.alumno_id).sort();
    expect(primeras).toEqual(CON_NO_LEIDOS.map(alumno).sort());
    expect(b.conversaciones[0]!.no_leidos).toBe(2);
    // Después, por actividad reciente: la 140 es la más nueva.
    expect(b.conversaciones[3]!.alumno_id).toBe(alumno(N));
    // RLS: nada de otro entrenador.
    expect(b.conversaciones.map((c) => c.alumno_id)).not.toContain(AJENO);
  });

  it("el cursor recorre todas las conversaciones una sola vez", async () => {
    const vistas: string[] = [];
    let cursor: Bandeja["siguiente"] = null;
    let paginas = 0;
    do {
      const b: Bandeja = await bandeja(COACH, 30, cursor);
      vistas.push(...b.conversaciones.map((c) => c.alumno_id));
      cursor = b.siguiente;
      paginas++;
    } while (cursor && paginas < 10);
    expect(paginas).toBe(5);
    expect(new Set(vistas).size).toBe(N);
    expect(vistas).toHaveLength(N);
  });

  it("límite fuera de rango se acota a 1..100 y un cursor roto da 22023", async () => {
    expect((await bandeja(COACH, 0)).conversaciones).toHaveLength(1);
    expect((await bandeja(COACH, 500)).conversaciones).toHaveLength(100);
    await expect(bandeja(COACH, 30, { id: "x" })).rejects.toThrow(/Cursor de bandeja inválido/);
  });

  it("con la versión vigente responde sin cambios y sin conversaciones", async () => {
    const b = await bandeja(COACH);
    const sinCambios = await bandeja(COACH, 30, null, b.version);
    expect(sinCambios).toEqual({ version: b.version, sin_cambios: true });
  });

  it("marcar leído cambia la versión y baja no_leidos_total en 2", async () => {
    const antes = await bandeja(COACH);
    await como("authenticated", COACH, `SELECT public.marcar_mensajes_leidos($1)`, [conv(1)]);
    const despues = await bandeja(COACH, 30, null, antes.version);
    expect(despues.sin_cambios).toBeUndefined();
    expect(despues.version).not.toBe(antes.version);
    expect(despues.no_leidos_total).toBe(antes.no_leidos_total - 2);
  });

  it("la lectura del alumno cambia la versión aunque no haya mensajes nuevos", async () => {
    const antes = await bandeja(COACH);
    const filaAntes = (await todas(COACH)).find((c) => c.alumno_id === alumno(STAFF_SIN_LEER));
    expect(filaAntes?.ultimo_leido).toBe(false);
    await como("authenticated", alumno(STAFF_SIN_LEER), `SELECT public.marcar_mensajes_leidos($1)`, [
      conv(STAFF_SIN_LEER),
    ]);
    const despues = await bandeja(COACH, 30, null, antes.version);
    expect(despues.version).not.toBe(antes.version);
    expect(despues.no_leidos_total).toBe(antes.no_leidos_total);
    const fila = (await todas(COACH)).find((c) => c.alumno_id === alumno(STAFF_SIN_LEER));
    expect(fila?.ultimo_leido).toBe(true);
  });

  it("un mensaje nuevo cambia la versión", async () => {
    const antes = await bandeja(COACH);
    await db.exec(
      `INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, leido) VALUES ('${conv(50)}','${COACH}','nuevo',true);`,
    );
    const despues = await bandeja(COACH, 30, null, antes.version);
    expect(despues.version).not.toBe(antes.version);
    expect(despues.conversaciones.find((c) => c.alumno_id === alumno(50))?.ultimo_contenido).toBe("nuevo");
  });

  it("la vista previa se corta a 280 caracteres y lo marca", async () => {
    const filas = await todas(COACH);
    const fila = filas.find((c) => c.alumno_id === alumno(TRUNCADA));
    expect(fila?.ultimo_contenido).toHaveLength(280);
    expect(fila?.ultimo_truncado).toBe(true);
    expect(filas.find((c) => c.alumno_id === alumno(50))?.ultimo_truncado).toBe(false);
  });

  it("el staff dado de baja llega con nombre para staff; un alumno no lo recibe", async () => {
    const b = await bandeja(COACH);
    expect(b.staff_baja).toEqual([{ id: COACH_BAJA, nombre_completo: "Coach Retirada", rol: "ENTRENADOR" }]);
    const delAlumno = await bandeja(alumno(5));
    expect(delAlumno.staff_baja).toEqual([]);
    expect(delAlumno.conversaciones.map((c) => c.alumno_id)).toEqual([alumno(5)]);
  });

  it("dar de baja a un entrenador cambia la versión (su nombre entra en staff_baja)", async () => {
    const antes = await bandeja(COACH);
    await db.exec(`UPDATE public.perfiles SET fecha_baja = now() WHERE id = '${OTRO_COACH}';`);
    const despues = await bandeja(COACH, 30, null, antes.version);
    expect(despues.version).not.toBe(antes.version);
    expect(despues.staff_baja.map((s) => s.id)).toContain(OTRO_COACH);
    await db.exec(`UPDATE public.perfiles SET fecha_baja = NULL WHERE id = '${OTRO_COACH}';`);
  });
});
