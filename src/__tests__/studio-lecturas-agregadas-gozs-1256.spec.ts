import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { diasSinPR, estaEstancado } from "@/lib/estancamiento";
import type { SerieHistorica } from "@/lib/historial-ejercicio";
import { fetchAlumnosEstancados } from "@/services/alumnos-service";
import { fetchMensajesConversacion, fetchResumenConversaciones } from "@/services/chat-service";
import type { Database } from "@/types/database.types";

// GOZS-1256: estancados en 1 RPC agregada y chat paginado (lista + mensajes por conversación).
// RPC reales sobre PGlite con RLS de Supabase simulada; el cliente falso cuenta peticiones.

const MIGRACION = "20261209120000_lecturas_agregadas_studio.sql";

const COACH_A = "00000000-0000-0000-0000-0000000000ca";
const COACH_B = "00000000-0000-0000-0000-0000000000cb";
const A1 = "00000000-0000-0000-0000-0000000000a1"; // se estanca hace ~60 días (con warmups y no completadas pesadas)
const A2 = "00000000-0000-0000-0000-0000000000a2"; // progresa hasta hoy
const A3 = "00000000-0000-0000-0000-0000000000a3"; // empezó hace 10 días
const A4 = "00000000-0000-0000-0000-0000000000a4"; // dejó de entrenar hace 40 días
const A5 = "00000000-0000-0000-0000-0000000000a5"; // peso corporal, reps estancadas hace ~90 días
const A6 = "00000000-0000-0000-0000-0000000000a6"; // pseudoaleatorio (frontera de Pareto)
const A7 = "00000000-0000-0000-0000-0000000000a7"; // nunca PR; serie con más reps pero < 80% del máximo
const B1 = "00000000-0000-0000-0000-0000000000b1"; // alumno de COACH_B, también estancado
const ALUMNOS_A = [A1, A2, A3, A4, A5, A6, A7];
const E1 = "30000000-0000-0000-0000-000000000001";
const E2 = "30000000-0000-0000-0000-000000000002";
const E3 = "30000000-0000-0000-0000-000000000003";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH_A}','ca@t'),('${COACH_B}','cb@t'),
    ${[...ALUMNOS_A, B1].map((id, i) => `('${id}','al${i}@t')`).join(",")};
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH_A}','ca@t','Coach A','ENTRENADOR',NULL,'ACTIVA'),
    ('${COACH_B}','cb@t','Coach B','ENTRENADOR',NULL,'ACTIVA'),
    ${ALUMNOS_A.map((id, i) => `('${id}','al${i}@t','Alumno ${i}','ALUMNO','${COACH_A}','ACTIVA')`).join(",")},
    ('${B1}','al7@t','Alumno B','ALUMNO','${COACH_B}','ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol,
    profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
  INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
    ('${E1}','Sentadilla','{CUADRICEPS}','${COACH_A}'),
    ('${E2}','Press banca','{PECTORAL}','${COACH_A}'),
    ('${E3}','Dominadas','{DORSAL}','${COACH_A}');
`;

/** Sesiones cada `paso` días entre `desde` y `hasta` días atrás; 3 ejercicios × 4 series por sesión. */
function sembrarSeries(alumno: string, desde: number, hasta: number, paso: number, peso: string, reps: string, extra = { completada: "true", setType: "'NORMAL'" }) {
  return `
    WITH s AS (
      INSERT INTO public.registro_sesiones (alumno_id, fecha)
      SELECT '${alumno}', now() - make_interval(days => d, hours => 3)
      FROM generate_series(${desde}, ${hasta}, -${paso}) AS d
      RETURNING id, fecha
    )
    INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
    SELECT s.id, e.id, n, ${peso}, ${reps}, ${extra.completada}, ${extra.setType}
    FROM s
    CROSS JOIN (VALUES ('${E1}'::uuid, 1), ('${E2}'::uuid, 2), ('${E3}'::uuid, 3)) AS e(id, k)
    CROSS JOIN generate_series(1, 4) AS n
    CROSS JOIN LATERAL (SELECT extract(day FROM now() - s.fecha)::int AS d) x;
  `;
}

const SERIES = [
  sembrarSeries(A1, 120, 2, 2, "CASE WHEN n = 1 THEN 200 WHEN n = 4 THEN 300 ELSE 50 + LEAST(120 - x.d, 60) END", "5", {
    completada: "n <> 4",
    setType: "CASE WHEN n = 1 THEN 'W' ELSE 'NORMAL' END",
  }),
  sembrarSeries(A2, 120, 2, 2, "50 + (120 - x.d)", "5"),
  sembrarSeries(A3, 10, 1, 1, "60 + (10 - x.d)", "5"),
  sembrarSeries(A4, 120, 40, 2, "40", "5 + (120 - x.d) / 10"),
  sembrarSeries(A5, 120, 3, 3, "0", "10 + LEAST(120 - x.d, 30) / 10"),
  sembrarSeries(A6, 120, 2, 2, "40 + ((x.d * 7 + e.k * 13 + n * 5) % 17)", "3 + ((x.d * 11 + n * 3) % 7)"),
  sembrarSeries(A7, 90, 14, 4, "100", "5"),
  sembrarSeries(A7, 10, 10, 1, "70", "20"),
  sembrarSeries(B1, 120, 2, 2, "50 + LEAST(120 - x.d, 60)", "5"),
].join("\n");

const C_A1 = "40000000-0000-0000-0000-0000000000a1";
const C_A2 = "40000000-0000-0000-0000-0000000000a2";
const C_A3 = "40000000-0000-0000-0000-0000000000a3";
const C_B1 = "40000000-0000-0000-0000-0000000000b1";
const MENSAJES_A1 = 120;

// A1: 120 mensajes alternando alumno/coach (de a pares con el mismo created_at para probar el cursor),
// los 30 últimos sin leer. A2: 3 mensajes. A3: sin mensajes. B1: conversación de otro coach.
const CHAT = `
  INSERT INTO public.conversaciones (id, alumno_id) VALUES
    ('${C_A1}','${A1}'),('${C_A2}','${A2}'),('${C_A3}','${A3}'),('${C_B1}','${B1}');
  INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, leido, created_at)
  SELECT '${C_A1}', CASE WHEN i % 2 = 0 THEN '${A1}'::uuid ELSE '${COACH_A}'::uuid END, 'm' || i, i <= 90,
         now() - make_interval(mins => 200 - i / 2)
  FROM generate_series(1, ${MENSAJES_A1}) AS i;
  INSERT INTO public.mensajes (conversacion_id, remitente_id, contenido, leido, created_at) VALUES
    ('${C_A2}','${A2}','hola',false, now() - interval '3 hours'),
    ('${C_A2}','${COACH_A}','respuesta',false, now() - interval '2 hours'),
    ('${C_A2}','${A2}','gracias',false, now() - interval '1 hour'),
    ('${C_B1}','${B1}','secreto de B',false, now() - interval '1 hour');
`;

type Fila = Record<string, unknown>;
let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

/** PostgREST devuelve timestamptz como texto ISO. */
function comoJson(fila: Fila): Fila {
  return Object.fromEntries(Object.entries(fila).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v]));
}

/** Cliente falso: `rpc` ejecuta la función real en PGlite como `sub`; cuenta cada petición. `from` cuenta y falla. */
function clienteContado(sub: string) {
  const peticiones: string[] = [];
  const client = {
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      peticiones.push(`rpc/${fn}`);
      const nombres = Object.keys(args);
      const sql = `SELECT * FROM public.${fn}(${nombres.map((n, i) => `${n} => $${i + 1}`).join(", ")})`;
      const r = await como<Fila>(sub, sql, nombres.map((n) => args[n]));
      return { data: r.rows.map(comoJson), error: null };
    },
    from: (tabla: string) => {
      peticiones.push(tabla);
      throw new Error(`lectura directa de ${tabla} no esperada`);
    },
  };
  return { client: client as unknown as SupabaseClient<Database>, peticiones };
}

/** Implementación anterior (JS sobre las filas que bajaba de a 1000): resultado y páginas pedidas. */
async function estancadosVersionAnterior(sub: string) {
  const r = await como<Fila>(
    sub,
    `SELECT rs.ejercicio_id, rs.sesion_id, rs.numero_serie, rs.peso_kg::float8 AS peso_kg, rs.reps_hechas,
            rs.rpe_real::float8 AS rpe_real, rs.completada, rs.set_type, s.fecha, s.alumno_id
     FROM public.registro_series rs JOIN public.registro_sesiones s ON s.id = rs.sesion_id
     WHERE rs.completada ORDER BY rs.id`,
  );
  const porAlumno = new Map<string, SerieHistorica[]>();
  for (const { alumno_id, ...s } of r.rows.map(comoJson)) {
    const lista = porAlumno.get(alumno_id as string) ?? [];
    lista.push(s as unknown as SerieHistorica);
    porAlumno.set(alumno_id as string, lista);
  }
  const ahora = Date.now();
  const resultado = [...porAlumno]
    .filter(([, series]) => estaEstancado(series, ahora))
    .map(([alumnoId, series]) => ({ alumnoId, diasSinPR: diasSinPR(series, ahora) }));
  return { resultado, filas: r.rows.length, paginas: Math.floor(r.rows.length / 1000) + 1 };
}

const ordenar = (xs: { alumnoId: string; diasSinPR: number }[]) =>
  [...xs].sort((a, b) => b.diasSinPR - a.diasSinPR || a.alumnoId.localeCompare(b.alumnoId));

describe("GOZS-1256: lecturas agregadas de /studio (PGlite + RLS)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: la migración ya aplicada se puede volver a aplicar sin error.
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8"));
    await db.exec(SEED);
    await db.exec(SERIES);
    await db.exec(CHAT);
  }, 120_000);

  describe("Estancados: 1 RPC agregada", () => {
    it("GIVEN más de 1000 series completadas WHEN se calculan los estancados THEN hay 1 llamada RPC, ninguna a registro_series, y el resultado es igual al de la versión anterior", async () => {
      const antes = await estancadosVersionAnterior(COACH_A);
      expect(antes.filas).toBe(3324);
      expect(antes.paginas).toBe(4);

      const { client, peticiones } = clienteContado(COACH_A);
      const despues = await fetchAlumnosEstancados(client);

      expect(peticiones).toEqual(["rpc/obtener_alumnos_estancados"]);
      expect(ordenar(despues)).toEqual(ordenar(antes.resultado));
      // Sanidad del fixture: los casos armados a mano dan lo esperado.
      const ids = despues.map((e) => e.alumnoId);
      expect(ids).toEqual(expect.arrayContaining([A1, A5, A7]));
      for (const id of [A2, A3, A4]) expect(ids).not.toContain(id);
      expect(despues.find((e) => e.alumnoId === A1)!.diasSinPR).toBe(60);
      expect(despues.find((e) => e.alumnoId === A7)!.diasSinPR).toBe(90);
    });

    it("devuelve los resultados ordenados por días sin PR (mayor primero)", async () => {
      const { client } = clienteContado(COACH_A);
      const r = await fetchAlumnosEstancados(client);
      expect(r.map((e) => e.diasSinPR)).toEqual([...r.map((e) => e.diasSinPR)].sort((a, b) => b - a));
    });

    it("TRAMPA: con dos coaches, cada uno ve solo sus alumnos estancados (lo bloquea RLS)", async () => {
      const a = await fetchAlumnosEstancados(clienteContado(COACH_A).client);
      const b = await fetchAlumnosEstancados(clienteContado(COACH_B).client);
      expect(a.map((e) => e.alumnoId)).not.toContain(B1);
      expect(b.map((e) => e.alumnoId)).toEqual([B1]);
      expect(ordenar(b)).toEqual(ordenar((await estancadosVersionAnterior(COACH_B)).resultado));
    });

    it("es SECURITY INVOKER y anon no puede ejecutarla", async () => {
      const r = await db.query<{ prosecdef: boolean; provolatile: string }>(
        `SELECT prosecdef, provolatile FROM pg_proc WHERE proname = 'obtener_alumnos_estancados'`,
      );
      expect(r.rows).toEqual([{ prosecdef: false, provolatile: "s" }]);
      await expect(
        db.transaction(async (tx) => {
          await tx.query(`SET LOCAL ROLE anon`);
          return tx.query(`SELECT * FROM public.obtener_alumnos_estancados()`);
        }),
      ).rejects.toMatchObject({ code: "42501" });
    });
  });

  describe("Chat: lista con último mensaje y no leídos; mensajes paginados", () => {
    it("GIVEN N conversaciones de M mensajes WHEN se abre Studio THEN 1 petición trae la lista sin los mensajes y los no leídos coinciden con el cálculo actual", async () => {
      // Cálculo actual (use-chat-store.syncWithSupabase): baja todos los mensajes y cuenta !leido && remitente = alumno.
      const todos = await como<{ conversacion_id: string; remitente_id: string; leido: boolean; alumno_id: string }>(
        COACH_A,
        `SELECT m.conversacion_id, m.remitente_id, m.leido, c.alumno_id
         FROM public.conversaciones c JOIN public.mensajes m ON m.conversacion_id = c.id`,
      );
      expect(todos.rows.length).toBe(MENSAJES_A1 + 3);

      const { client, peticiones } = clienteContado(COACH_A);
      const lista = await fetchResumenConversaciones(undefined, client);

      expect(peticiones).toEqual(["rpc/listar_conversaciones_chat"]);
      expect(lista!.map((c) => c.id).sort()).toEqual([C_A1, C_A2, C_A3].sort());
      for (const c of lista!) {
        const suyos = todos.rows.filter((m) => m.conversacion_id === c.id);
        expect(c.no_leidos_alumno).toBe(suyos.filter((m) => !m.leido && m.remitente_id === m.alumno_id).length);
        expect(c.no_leidos_staff).toBe(suyos.filter((m) => !m.leido && m.remitente_id !== m.alumno_id).length);
        expect(Object.keys(c)).not.toContain("mensajes");
      }
      const a1 = lista!.find((c) => c.id === C_A1)!;
      expect(a1.no_leidos_alumno).toBe(15);
      expect(a1.ultimo_mensaje_contenido).toBe(`m${MENSAJES_A1}`);
      const a3 = lista!.find((c) => c.id === C_A3)!;
      expect(a3.ultimo_mensaje_id).toBeNull();
      expect(a3.no_leidos_alumno).toBe(0);
    });

    it("abrir una conversación pide sus mensajes paginados: 3 páginas de 50/50/20 sin repetidos ni huecos", async () => {
      const { client, peticiones } = clienteContado(COACH_A);
      const vistos: string[] = [];
      let pagina = await fetchMensajesConversacion(C_A1, null, 50, client);
      const tamanos = [pagina!.mensajes.length];
      vistos.unshift(...pagina!.mensajes.map((m) => m.contenido));
      while (pagina!.cursor) {
        pagina = await fetchMensajesConversacion(C_A1, pagina!.cursor, 50, client);
        tamanos.push(pagina!.mensajes.length);
        vistos.unshift(...pagina!.mensajes.map((m) => m.contenido));
      }
      expect(tamanos).toEqual([50, 50, 20]);
      expect(peticiones).toEqual(Array(3).fill("rpc/listar_mensajes_conversacion"));
      expect(new Set(vistos).size).toBe(MENSAJES_A1);
      // Orden cronológico (created_at, id): el cursor no pierde mensajes con created_at repetido.
      const orden = await db.query<{ contenido: string }>(
        `SELECT contenido FROM public.mensajes WHERE conversacion_id = '${C_A1}' ORDER BY created_at, id`,
      );
      expect(vistos).toEqual(orden.rows.map((r) => r.contenido));
    });

    it("p_alumno_id acota la lista (vista del alumno: 1 conversación)", async () => {
      const lista = await fetchResumenConversaciones(A2, clienteContado(A2).client);
      expect(lista!.map((c) => [c.id, c.no_leidos_staff, c.ultimo_mensaje_contenido])).toEqual([[C_A2, 1, "gracias"]]);
    });

    it("TRAMPA: con dos coaches, ni la lista ni los mensajes paginados devuelven conversaciones del otro (lo bloquea RLS)", async () => {
      const deB = await fetchResumenConversaciones(undefined, clienteContado(COACH_B).client);
      expect(deB!.map((c) => c.id)).toEqual([C_B1]);
      const deA = await fetchResumenConversaciones(undefined, clienteContado(COACH_A).client);
      expect(deA!.map((c) => c.id)).not.toContain(C_B1);
      // Pedir por id o por alumno ajeno tampoco amplía.
      expect((await fetchMensajesConversacion(C_B1, null, 50, clienteContado(COACH_A).client))!.mensajes).toEqual([]);
      expect((await fetchMensajesConversacion(C_A1, null, 50, clienteContado(COACH_B).client))!.mensajes).toEqual([]);
      expect(await fetchResumenConversaciones(B1, clienteContado(COACH_A).client)).toEqual([]);
      // Un alumno solo ve la suya.
      const deA1 = await fetchResumenConversaciones(undefined, clienteContado(A1).client);
      expect(deA1!.map((c) => c.id)).toEqual([C_A1]);
    });
  });
});
