import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1256: listar_conversaciones_chat (SECURITY INVOKER) y la lectura paginada de mensajes, sobre
// Postgres real (PGlite). Escenario trampa: un coach no ve conversaciones ni mensajes de los alumnos
// de otro coach. Datos inventados.

const COACH_1 = "00000000-0000-4000-8000-0000012560c1";
const COACH_2 = "00000000-0000-4000-8000-0000012560c2";
const A1 = "00000000-0000-4000-8000-0000012560a1";
const A2 = "00000000-0000-4000-8000-0000012560a2";
const B1 = "00000000-0000-4000-8000-0000012560b1";
const CONV_A1 = "60000000-0000-4000-8000-0000012560a1";
const CONV_A2 = "60000000-0000-4000-8000-0000012560a2";
const CONV_B1 = "60000000-0000-4000-8000-0000012560b1";

let db: PGlite;

type Rol = "anon" | "authenticated";

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: rol } : { role: rol })]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

type FilaResumen = {
  id: string; alumno_id: string; no_leidos: number; ultimo_mensaje_id: string | null; ultimo_contenido: string | null;
  ultimo_remitente_id: string | null;
};
const resumen = (sub: string) => como<FilaResumen>("authenticated", sub, `SELECT * FROM public.listar_conversaciones_chat()`);

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH_1}','c1@c1256'),('${COACH_2}','c2@c1256'),('${A1}','a1@c1256'),('${A2}','a2@c1256'),('${B1}','b1@c1256');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${COACH_1}','c1@c1256','Coach Uno','ENTRENADOR',NULL),
      ('${COACH_2}','c2@c1256','Coach Dos','ENTRENADOR',NULL),
      ('${A1}','a1@c1256','Alumno A1','ALUMNO','${COACH_1}'),
      ('${A2}','a2@c1256','Alumno A2','ALUMNO','${COACH_1}'),
      ('${B1}','b1@c1256','Alumno B1','ALUMNO','${COACH_2}')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.conversaciones (id, alumno_id, responsable_id) VALUES
      ('${CONV_A1}','${A1}','${COACH_1}'),('${CONV_A2}','${A2}','${COACH_1}'),('${CONV_B1}','${B1}','${COACH_2}');
    -- A1: 40 mensajes; los del alumno (impares) sin leer cada 4; el último es del coach.
    INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, leido, created_at)
      SELECT '${CONV_A1}', CASE WHEN g % 2 = 1 THEN '${A1}'::uuid ELSE '${COACH_1}'::uuid END,
             'A1 mensaje ' || g, NOT (g % 2 = 1 AND g % 4 = 1),
             timestamptz '2026-11-01 10:00+00' + make_interval(mins => g)
      FROM generate_series(1, 40) g;
    INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, leido, created_at) VALUES
      ('${CONV_B1}','${B1}','Secreto de B1',false, timestamptz '2026-11-02 10:00+00');
  `);
}, 120_000);

describe("GOZS-1256: listar_conversaciones_chat", () => {
  it("es SECURITY INVOKER, STABLE y anon no la puede ejecutar", async () => {
    const r = await db.query<{ prosecdef: boolean; provolatile: string }>(
      `SELECT prosecdef, provolatile FROM pg_proc WHERE oid = 'public.listar_conversaciones_chat()'::regprocedure`,
    );
    expect(r.rows[0]).toEqual({ prosecdef: false, provolatile: "s" });
    await expect(como("anon", null, `SELECT * FROM public.listar_conversaciones_chat()`)).rejects.toThrow(/permission denied/);
  });

  it("devuelve el último mensaje y los no leídos con la misma cuenta que el store sobre el hilo completo", async () => {
    const { rows } = await resumen(COACH_1);
    const a1 = rows.find((r) => r.id === CONV_A1)!;
    expect(a1.ultimo_contenido).toBe("A1 mensaje 40");
    expect(a1.ultimo_remitente_id).toBe(COACH_1);

    // Cuenta de hoy: mensajes del alumno sin leer, sobre todos los mensajes de la conversación.
    const todos = await como<{ remitente_id: string; leido: boolean }>(
      "authenticated", COACH_1, `SELECT remitente_id, leido FROM public.mensajes WHERE conversacion_id = $1`, [CONV_A1],
    );
    const hoy = todos.rows.filter((m) => !m.leido && m.remitente_id === A1).length;
    expect(hoy).toBe(10);
    expect(a1.no_leidos).toBe(hoy);

    // Conversación sin mensajes: aparece, con 0 no leídos y sin último mensaje.
    const a2 = rows.find((r) => r.id === CONV_A2)!;
    expect(a2).toMatchObject({ no_leidos: 0, ultimo_mensaje_id: null });
  });

  it("escenario trampa: el coach 1 no ve la conversación ni los mensajes de los alumnos del coach 2", async () => {
    const uno = (await resumen(COACH_1)).rows;
    expect(uno.map((r) => r.alumno_id).sort()).toEqual([A1, A2].sort());
    expect(uno.some((r) => r.ultimo_contenido === "Secreto de B1")).toBe(false);

    // La página de mensajes (misma consulta que el store al abrir) tampoco trae nada ajeno.
    const pagina = `SELECT id, contenido FROM public.mensajes WHERE conversacion_id = $1 ORDER BY created_at DESC, id DESC LIMIT 31`;
    expect((await como("authenticated", COACH_1, pagina, [CONV_B1])).rows).toHaveLength(0);
    expect((await como("authenticated", COACH_1, pagina, [CONV_A1])).rows).toHaveLength(31);

    const dos = (await resumen(COACH_2)).rows;
    expect(dos.map((r) => r.alumno_id)).toEqual([B1]);
    expect(dos[0]).toMatchObject({ no_leidos: 1, ultimo_contenido: "Secreto de B1" });

    // El alumno solo ve su propia conversación.
    expect((await resumen(A1)).rows.map((r) => r.id)).toEqual([CONV_A1]);
  });
});
