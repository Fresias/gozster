import * as fs from "node:fs";
import * as path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1256: bandeja del chat de Studio = 1 fila por conversación con su último mensaje y los
// no leídos del staff, sin bajar todos los mensajes. SECURITY INVOKER: RLS aísla coaches.

const MIGRACION = "20261208010100_rpc_listar_conversaciones_resumen.sql";

const COACH = "00000000-0000-0000-0000-00000000c0ac";
const OTRO_COACH = "00000000-0000-0000-0000-0000000000c2";
const A1 = "00000000-0000-0000-0000-0000000000a1";
const A2 = "00000000-0000-0000-0000-0000000000a2";
const AJENO = "00000000-0000-0000-0000-0000000000a5";
const CONV_A1 = "40000000-0000-0000-0000-0000000000a1";
const CONV_A2 = "40000000-0000-0000-0000-0000000000a2";
const CONV_AJENO = "40000000-0000-0000-0000-0000000000a5";

type Rol = "anon" | "authenticated" | "service_role";
type Fila = {
  id: string;
  alumno_id: string;
  ultimo_mensaje_id: string | null;
  ultimo_contenido: string | null;
  no_leidos: number;
};

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql);
  });
}

describe("GOZS-1256: RPC listar_conversaciones_resumen (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH}','c1@t'),('${OTRO_COACH}','c2@t'),('${A1}','a1@t'),('${A2}','a2@t'),('${AJENO}','a5@t');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
        ('${COACH}','c1@t','Coach','ENTRENADOR',NULL),
        ('${OTRO_COACH}','c2@t','Otro','ENTRENADOR',NULL),
        ('${A1}','a1@t','Uno','ALUMNO','${COACH}'),
        ('${A2}','a2@t','Dos','ALUMNO','${COACH}'),
        ('${AJENO}','a5@t','Ajeno','ALUMNO','${OTRO_COACH}')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.conversaciones (id, alumno_id, responsable_id) VALUES
        ('${CONV_A1}','${A1}','${COACH}'),
        ('${CONV_A2}','${A2}','${COACH}'),
        ('${CONV_AJENO}','${AJENO}','${OTRO_COACH}');
    `);
    // A1: 120 mensajes alternados; los del alumno con i >= 100 sin leer (10 no leídos).
    const filas: string[] = [];
    for (let i = 0; i < 120; i++) {
      const delAlumno = i % 2 === 0;
      const leido = !(delAlumno && i >= 100);
      filas.push(
        `('${CONV_A1}','${delAlumno ? A1 : COACH}','m${i}',${leido}, now() - interval '${120 - i} minutes')`,
      );
    }
    // A2: sin mensajes. AJENO: 3 sin leer.
    for (let i = 0; i < 3; i++) {
      filas.push(`('${CONV_AJENO}','${AJENO}','x${i}',false, now() - interval '${10 - i} minutes')`);
    }
    // Un mensaje del staff sin leer por el alumno no cuenta como no leído del staff.
    filas.push(`('${CONV_A1}','${COACH}','staff-sin-leer',false, now() - interval '30 seconds')`);
    await db.exec(
      `INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, leido, created_at) VALUES ${filas.join(",")};`,
    );
  }, 120_000);

  it("la migración es idempotente y la función es SECURITY INVOKER", async () => {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await db.exec(sql);
    await db.exec(sql);
    const { rows } = await db.query<{ prosecdef: boolean }>(
      `SELECT prosecdef FROM pg_proc WHERE oid = 'public.listar_conversaciones_resumen()'::regprocedure`,
    );
    expect(rows[0]?.prosecdef).toBe(false);
  });

  it("devuelve 1 fila por conversación con el último mensaje y los no leídos del staff", async () => {
    const { rows } = await como<Fila>("authenticated", COACH, `SELECT * FROM public.listar_conversaciones_resumen()`);
    const porAlumno = new Map(rows.map((r) => [r.alumno_id, r]));
    expect(rows).toHaveLength(2);
    expect(porAlumno.get(A1)?.ultimo_contenido).toBe("staff-sin-leer");
    expect(porAlumno.get(A1)?.no_leidos).toBe(10);
    expect(porAlumno.get(A2)?.ultimo_mensaje_id).toBeNull();
    expect(porAlumno.get(A2)?.no_leidos).toBe(0);

    // Mismo conteo que la regla del store (mensajes del alumno con leido = false).
    const { rows: ref } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.mensajes WHERE conversacion_id = $1 AND NOT leido AND remitente_id = $2`,
      [CONV_A1, A1],
    );
    expect(porAlumno.get(A1)?.no_leidos).toBe(ref[0]?.n);
  });

  it("escenario trampa: RLS no deja ver conversaciones de otro coach", async () => {
    const coach = await como<Fila>("authenticated", COACH, `SELECT * FROM public.listar_conversaciones_resumen()`);
    expect(coach.rows.map((r) => r.alumno_id)).not.toContain(AJENO);

    const otro = await como<Fila>("authenticated", OTRO_COACH, `SELECT * FROM public.listar_conversaciones_resumen()`);
    expect(otro.rows.map((r) => r.alumno_id)).toEqual([AJENO]);
    expect(otro.rows[0]?.no_leidos).toBe(3);
  });

  it("anon no puede ejecutarla", async () => {
    await expect(como("anon", null, `SELECT * FROM public.listar_conversaciones_resumen()`)).rejects.toThrow(
      /permission denied/i,
    );
  });
});
