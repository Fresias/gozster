import * as fs from "node:fs";
import * as path from "node:path";
import { gzipSync } from "node:zlib";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import { MIGRATIONS_DIR, aplicarMigracion, crearDbMigrada } from "./helpers/pglite-migrada";
import { ocupaCupo } from "@/lib/clases";
import type { Reserva } from "@/types/database.types";

// GOZS-1670 · `obtener_agenda_rango` con `p_detalle:false` (vista Mes) en Postgres real (PGlite) con todas
// las migraciones y un mes de volumen realista: 180 clases (6 por día, lunes a sábado) y 7 reservas cada una.

const COACH = "00000000-0000-4000-8000-0000000000a0";
const DESDE = "2026-11-30T03:00:00.000Z";
const HASTA = "2027-01-04T03:00:00.000Z";
const VIGENTE = "20261212000000_rpc_agenda_rango_y_dataset_studio.sql";
const NUEVA = "20261231231000_agenda_rango_sin_detalle.sql";

const leer = (archivo: string) => fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8");

/** La función de 2 argumentos tal como estaba en su migración, con otro nombre para poder compararlas. */
function definicionPrevia(): string {
  const sql = leer(VIGENTE);
  const desde = sql.indexOf("CREATE OR REPLACE FUNCTION public.obtener_agenda_rango");
  const hasta = sql.indexOf("$$;", desde) + 3;
  return sql.slice(desde, hasta).replace("public.obtener_agenda_rango", "public.agenda_rango_previa");
}

// Estados repartidos: de cada 10 reservas, 6 ANOTADO, 1 AUSENTE, 1 CANCELADO, 1 ANULADO y 1 EN_ESPERA.
const SEED = `
  INSERT INTO auth.users (id, email) SELECT '${COACH}', 'coach@t'
    UNION ALL SELECT ('00000000-0000-4000-8000-1' || lpad(n::text, 11, '0'))::uuid, 'al' || n || '@t' FROM generate_series(1, 60) n;
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id)
    SELECT '${COACH}'::uuid, 'coach@t', 'Coach de prueba', 'ENTRENADOR'::public.rol_usuario, NULL::uuid
    UNION ALL
    SELECT ('00000000-0000-4000-8000-1' || lpad(n::text, 11, '0'))::uuid, 'al' || n || '@t', 'Alumno de prueba ' || n, 'ALUMNO', '${COACH}'::uuid
    FROM generate_series(1, 60) n
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id;

  INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad)
    SELECT gen_random_uuid(), CASE WHEN h % 2 = 0 THEN 'FUNCIONAL' ELSE 'BOXEO' END,
           '2026-11-30T11:00:00Z'::timestamptz + d * interval '1 day' + h * interval '2 hours', 60, 10
    FROM generate_series(0, 34) d, generate_series(0, 5) h
    WHERE d % 7 <> 6;
  INSERT INTO public.clases_profesores (clase_id, profesor_id)
    SELECT id, '${COACH}' FROM public.clases ON CONFLICT DO NOTHING;

  ALTER TABLE public.reservas DISABLE TRIGGER USER;
  INSERT INTO public.reservas (clase_id, alumno_id, estado)
    SELECT c.id, ('00000000-0000-4000-8000-1' || lpad((((c.n * 7 + k) % 60) + 1)::text, 11, '0'))::uuid,
           (ARRAY['ANOTADO','ANOTADO','ANOTADO','AUSENTE','ANOTADO','ANULADO','ANOTADO','EN_ESPERA','ANOTADO','CANCELADO'])
             [((c.n * 7 + k) % 10) + 1]
    FROM (SELECT id, row_number() OVER (ORDER BY inicio) AS n FROM public.clases) c, generate_series(0, 6) k
    WHERE c.n % 9 <> 0;
  ALTER TABLE public.reservas ENABLE TRIGGER USER;
  -- Una clase con reservas que no ocupan cupo: no tiene que aparecer en la ocupación.
  ALTER TABLE public.reservas DISABLE TRIGGER USER;
  INSERT INTO public.reservas (clase_id, alumno_id, estado)
    SELECT c.id, '00000000-0000-4000-8000-100000000001', 'EN_ESPERA'
    FROM (SELECT id, row_number() OVER (ORDER BY inicio) AS n FROM public.clases) c WHERE c.n = 9;
  ALTER TABLE public.reservas ENABLE TRIGGER USER;

  ALTER TABLE public.feedback_clase DISABLE TRIGGER USER;
  INSERT INTO public.feedback_clase (reserva_id, sensacion)
    SELECT id, 3 FROM public.reservas WHERE estado = 'ANOTADO' AND abs(hashtext(id::text)) % 2 = 0;
  ALTER TABLE public.feedback_clase ENABLE TRIGGER USER;
`;

type Respuesta = {
  clases: Array<{ id: string }>;
  reservas: Array<Pick<Reserva, "id" | "clase_id" | "estado">>;
  profesores: unknown[];
  feedbacks: unknown[];
  ocupacion?: Array<{ clase_id: string; ocupados: number }>;
};

let db: PGlite;

function comoCoach(expresion: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: COACH, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    const r = await tx.query<{ a: Respuesta; texto: string }>(`SELECT a, a::text AS texto FROM (SELECT ${expresion} AS a) x`);
    return r.rows[0]!;
  });
}

const RANGO = `'${DESDE}'::timestamptz, '${HASTA}'::timestamptz`;
/** Tamaño del cuerpo que manda PostgREST: JSON sin espacios. */
const kB = (r: Respuesta) => Buffer.byteLength(JSON.stringify(r)) / 1000;
const kBGzip = (r: Respuesta) => gzipSync(JSON.stringify(r)).length / 1000;

describe("GOZS-1670 · obtener_agenda_rango con p_detalle", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(definicionPrevia());
    await db.exec(SEED);
  }, 120_000);

  it("con 2 argumentos (y con p_detalle:true) responde byte a byte lo mismo que la versión anterior", async () => {
    const antes = await comoCoach(`public.agenda_rango_previa(${RANGO})`);
    expect(antes.a.reservas.length).toBeGreaterThan(900);
    expect(antes.a.feedbacks.length).toBeGreaterThan(100);
    expect((await comoCoach(`public.obtener_agenda_rango(${RANGO})`)).texto).toBe(antes.texto);
    expect((await comoCoach(`public.obtener_agenda_rango(${RANGO}, true)`)).texto).toBe(antes.texto);
  });

  it("con p_detalle:false no viajan reservas ni feedbacks y `ocupacion` coincide con el conteo del navegador (ocupaCupo)", async () => {
    const { a: completa } = await comoCoach(`public.obtener_agenda_rango(${RANGO})`);
    const { a: mes } = await comoCoach(`public.obtener_agenda_rango(${RANGO}, false)`);
    expect(mes.reservas).toEqual([]);
    expect(mes.feedbacks).toEqual([]);
    expect(mes.clases).toEqual(completa.clases);

    const delNavegador = new Map<string, number>();
    for (const r of completa.reservas) {
      if (ocupaCupo(r)) delNavegador.set(r.clase_id, (delNavegador.get(r.clase_id) ?? 0) + 1);
    }
    // El escenario tiene filas que el filtro `<> 'CANCELADO'` contaría de más.
    expect(completa.reservas.some((r) => r.estado === "ANULADO")).toBe(true);
    expect(completa.reservas.some((r) => r.estado === "EN_ESPERA")).toBe(true);
    expect(mes.ocupacion).toHaveLength(delNavegador.size);
    expect(new Map(mes.ocupacion!.map((o) => [o.clase_id, o.ocupados]))).toEqual(delNavegador);
  });

  it("sin clases en el rango devuelve listas vacías, no null", async () => {
    const { a } = await comoCoach(`public.obtener_agenda_rango('2030-01-01'::timestamptz, '2030-02-01'::timestamptz, false)`);
    expect(a).toEqual({ clases: [], reservas: [], profesores: [], feedbacks: [], ocupacion: [] });
  });

  it("trampa del DROP: queda una sola función, INVOKER, sin anon, también al reaplicar la migración", async () => {
    await aplicarMigracion(db, leer(NUEVA));
    const r = await db.query(
      `SELECT pg_get_function_identity_arguments(oid) AS args, prosecdef, proconfig,
              has_function_privilege('anon', oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', oid, 'EXECUTE') AS authenticated,
              has_function_privilege('service_role', oid, 'EXECUTE') AS service_role
         FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'obtener_agenda_rango'`,
    );
    expect(r.rows).toEqual([
      {
        args: "p_desde timestamp with time zone, p_hasta timestamp with time zone, p_detalle boolean",
        prosecdef: false,
        proconfig: ['search_path=""'],
        anon: false,
        authenticated: true,
        service_role: true,
      },
    ]);
  });

  it("el mes sin detalle pesa menos de un tercio que el completo", async () => {
    const { a: completa } = await comoCoach(`public.obtener_agenda_rango(${RANGO})`);
    const { a: mes } = await comoCoach(`public.obtener_agenda_rango(${RANGO}, false)`);
    const medida = `${completa.clases.length} clases, ${completa.reservas.length} reservas, ${completa.feedbacks.length} feedbacks: ` +
      `${kB(completa).toFixed(1)} kB → ${kB(mes).toFixed(1)} kB (gzip ${kBGzip(completa).toFixed(1)} → ${kBGzip(mes).toFixed(1)})`;
    if (process.env.MEDIR_AGENDA) {
      const partes = Object.entries(mes).map(([k, v]) => `${k} ${(JSON.stringify(v).length / 1000).toFixed(1)}`);
      console.info(medida, partes.join(", "));
    }
    expect(kB(mes), medida).toBeLessThan(kB(completa) / 3);
  });
});
