import { beforeAll, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import type { PGlite, Transaction } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { diasSinPR, estaEstancado } from "@/lib/estancamiento";
import type { SerieHistorica } from "@/lib/historial-ejercicio";
import { fetchAlumnosEstancados, type AlumnoEstancado } from "@/services/alumnos-service";
import { fetchMensajesConversacion, fetchResumenConversaciones } from "@/services/chat-service";
import type { Database } from "@/types/database.types";

// GOZS-1256: RPC alumnos_estancados y resumen_conversaciones (SECURITY INVOKER) + mensajes paginados,
// sobre Postgres real (PGlite) con RLS. Un cliente PostgREST falso ejecuta cada petición como el
// usuario y CUENTA las peticiones: así se mide antes/después con el mismo fixture. Datos inventados.

const MIG = "20261209120000_estancados_y_resumen_chat.sql";
const SQL_MIG = fs.readFileSync(path.join(MIGRATIONS_DIR, MIG), "utf-8");

const uuid = (prefijo: number, n: number) =>
  `${prefijo.toString(16).padStart(8, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const COACH_1 = uuid(0x1256c, 1);
const COACH_2 = uuid(0x1256c, 2);
const ALUMNOS_C1 = Array.from({ length: 8 }, (_, i) => uuid(0x1256a, i + 1));
const ALUMNOS_C2 = Array.from({ length: 2 }, (_, i) => uuid(0x1256b, i + 1));
const EJERCICIOS = Array.from({ length: 3 }, (_, i) => uuid(0x1256e, i + 1));
const MENSAJES_POR_CONV = 45;

const AHORA_ISO = "2026-12-01T12:00:00.000Z";
const AHORA = Date.parse(AHORA_ISO);
const DIA = 86_400_000;

let db: PGlite;
let totalSeriesCompletadasC1 = 0;

type Rol = "anon" | "authenticated";

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify(sub ? { sub, role: rol } : { role: rol })]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

// PRNG determinista (mulberry32): el fixture es siempre el mismo.
function prng(semilla: number) {
  let a = semilla;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Perfil = "estancado" | "progresa" | "nuevo" | "inactivo" | "sin_pr";
const PERFILES: Perfil[] = ["estancado", "progresa", "nuevo", "inactivo", "sin_pr", "estancado", "progresa", "estancado"];

/** Sesiones y series de un alumno según su perfil, con ruido (warmups, incompletas, 0 reps, peso corporal). */
function generarAlumno(alumnoId: string, idx: number, perfil: Perfil, rnd: () => number) {
  const sesiones: string[] = [];
  const series: string[] = [];
  const [desdeDias, hastaDias] =
    perfil === "nuevo" ? [20, 1] : perfil === "inactivo" ? [120, 40] : [120, 1];
  let completadas = 0;
  let n = 0;
  for (let d = desdeDias; d >= hastaDias; d -= 2 + Math.floor(rnd() * 2)) {
    n++;
    const sesionId = uuid(0x5e5000 + idx, n);
    const fecha = new Date(AHORA - d * DIA + Math.floor(rnd() * 3_600_000)).toISOString();
    sesiones.push(`('${sesionId}','${alumnoId}','${fecha}','COMPLETADA')`);
    // Progresión: sube hasta un tope; "estancado" se planta a 60 días; "sin_pr" nunca sube.
    const progreso =
      perfil === "sin_pr" ? 0 : perfil === "estancado" ? Math.min(120 - d, 60) : 120 - d;
    EJERCICIOS.forEach((ej, e) => {
      const corporal = e === 2;
      for (let s = 1; s <= 5; s++) {
        const ruido = Math.floor(rnd() * 3) - 2; // -2..0: nunca supera la tendencia por ruido
        let peso = corporal ? 0 : 40 + e * 20 + Math.floor(progreso / 6) * 2.5 + ruido * 2.5;
        let reps = corporal ? 5 + Math.floor(progreso / 10) + ruido : 8;
        let tipo = rnd() < 0.15 ? "DROPSET" : rnd() < 0.1 ? "FAILURE" : "NORMAL";
        let completada = true;
        const r = rnd();
        if (r < 0.05) { tipo = "WARMUP"; peso = 300; } // calentamiento pesado: no cuenta
        else if (r < 0.08) { tipo = "W"; peso = 300; }
        else if (r < 0.11) { completada = false; peso = 300; } // incompleta: no cuenta
        else if (r < 0.13) { reps = 0; peso = 300; } // 0 reps: no cuenta
        if (reps < 0) reps = 0;
        if (completada) completadas++;
        series.push(`('${sesionId}','${ej}',${s},${peso},${reps},${completada},'${tipo}')`);
      }
    });
  }
  return { sesiones, series, completadas };
}

async function sembrar() {
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ${[COACH_1, COACH_2, ...ALUMNOS_C1, ...ALUMNOS_C2].map((id, i) => `('${id}','u${i}-1256@t')`).join(",")};
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
      ('${COACH_1}','u0-1256@t','Coach Uno','ENTRENADOR',NULL),
      ('${COACH_2}','u1-1256@t','Coach Dos','ENTRENADOR',NULL),
      ${ALUMNOS_C1.map((id, i) => `('${id}','a${i}-1256@t','Alumno C1 ${i}','ALUMNO','${COACH_1}')`).join(",")},
      ${ALUMNOS_C2.map((id, i) => `('${id}','b${i}-1256@t','Alumno C2 ${i}','ALUMNO','${COACH_2}')`).join(",")}
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
    INSERT INTO public.ejercicios (id, nombre, musculos_principales, creado_por) VALUES
      ${EJERCICIOS.map((id, i) => `('${id}','Ejercicio 1256 ${i}','{PIERNAS}','${COACH_1}')`).join(",")}
    ON CONFLICT (id) DO NOTHING;
  `);
  const rnd = prng(1256);
  const todos = [
    ...ALUMNOS_C1.map((id, i) => ({ id, idx: i, perfil: PERFILES[i]!, coach: 1 })),
    // Los alumnos de C2 están estancados: si se filtraran a C1 aparecerían en su lista.
    ...ALUMNOS_C2.map((id, i) => ({ id, idx: 100 + i, perfil: "estancado" as Perfil, coach: 2 })),
  ];
  for (const a of todos) {
    const { sesiones, series, completadas } = generarAlumno(a.id, a.idx, a.perfil, rnd);
    if (a.coach === 1) totalSeriesCompletadasC1 += completadas;
    await db.exec(`
      INSERT INTO public.registro_sesiones (id, alumno_id, fecha, estado) VALUES ${sesiones.join(",")};
      INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
        VALUES ${series.join(",")};
    `);
  }

  // Chat: una conversación por alumno con MENSAJES_POR_CONV mensajes alternados; los del alumno
  // de índice par quedan sin leer. Dos mensajes con la misma hora prueban el cursor (created_at, id).
  const convs: string[] = [];
  const msgs: string[] = [];
  [...ALUMNOS_C1, ...ALUMNOS_C2].forEach((alumno, i) => {
    const conv = uuid(0xc0a000, i + 1);
    const coach = i < ALUMNOS_C1.length ? COACH_1 : COACH_2;
    convs.push(`('${conv}','${alumno}','${coach}')`);
    for (let m = 1; m <= MENSAJES_POR_CONV; m++) {
      const delAlumno = m % 2 === 1;
      const leido = !(delAlumno && m % 4 === 1);
      const minuto = m === MENSAJES_POR_CONV ? MENSAJES_POR_CONV - 1 : m; // empate de hora al final
      const creado = new Date(AHORA - 3 * DIA + i * 3_600_000 + minuto * 60_000).toISOString();
      msgs.push(
        `('${uuid(0x3e5000 + i, m)}','${conv}','${delAlumno ? alumno : coach}','Mensaje ${m}',${leido},'${creado}')`,
      );
    }
  });
  await db.exec(`
    INSERT INTO public.conversaciones (id, alumno_id, responsable_id) VALUES ${convs.join(",")};
    INSERT INTO public.mensajes (id, conversacion_id, remitente_id, contenido, leido, created_at) VALUES ${msgs.join(",")};
  `);
}

// ---------------------------------------------------------------------------------------------
// Cliente PostgREST falso sobre PGlite: cada petición corre como `sub` (RLS real) y se cuenta.
// Solo cubre las formas de consulta que usan estas lecturas (antes y después).
// ---------------------------------------------------------------------------------------------
interface Peticion { tipo: "from" | "rpc"; recurso: string; filas: number }

function clienteFalso(sub: string) {
  const peticiones: Peticion[] = [];
  const registrar = (tipo: Peticion["tipo"], recurso: string, filas: number) => peticiones.push({ tipo, recurso, filas });

  function from(tabla: string) {
    const estado: { eq: [string, unknown][]; or?: string; range?: [number, number]; limit?: number; select?: string } = { eq: [] };
    const b: any = {
      select(cols: string) { estado.select = cols; return b; },
      eq(col: string, v: unknown) { estado.eq.push([col, v]); return b; },
      or(f: string) { estado.or = f; return b; },
      order() { return b; },
      range(a: number, z: number) { estado.range = [a, z]; return b; },
      limit(n: number) { estado.limit = n; return b; },
      then(ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) { return ejecutar().then(ok, ko); },
    };
    async function ejecutar() {
      if (tabla === "registro_series") {
        // Versión anterior de fetchAlumnosEstancados: series completadas con fecha y alumno, por id.
        const [a, z] = estado.range ?? [0, 999];
        const { rows } = await como<any>(
          "authenticated", sub,
          `SELECT rs.ejercicio_id, rs.sesion_id, rs.numero_serie, rs.peso_kg::float8 AS peso_kg, rs.reps_hechas,
                  rs.rpe_real, rs.completada, rs.set_type,
                  json_build_object('fecha', to_char(s.fecha AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'alumno_id', s.alumno_id) AS registro_sesiones
           FROM public.registro_series rs JOIN public.registro_sesiones s ON s.id = rs.sesion_id
           WHERE rs.completada ORDER BY rs.id OFFSET $1 LIMIT $2`,
          [a, z - a + 1],
        );
        registrar("from", tabla, rows.length);
        return { data: rows, error: null };
      }
      if (tabla === "conversaciones") {
        // Versión anterior del chat: todas las conversaciones con todos sus mensajes embebidos.
        const { rows } = await como<any>(
          "authenticated", sub,
          `SELECT c.id, c.alumno_id, c.responsable_id, c.estado,
                  COALESCE((SELECT json_agg(json_build_object('id', m.id, 'remitente_id', m.remitente_id, 'leido', m.leido))
                            FROM public.mensajes m WHERE m.conversacion_id = c.id), '[]'::json) AS mensajes
           FROM public.conversaciones c`,
        );
        registrar("from", tabla, rows.reduce((n: number, c: any) => n + 1 + c.mensajes.length, 0));
        return { data: rows, error: null };
      }
      if (tabla === "mensajes") {
        const conv = estado.eq.find(([c]) => c === "conversacion_id")?.[1];
        let cursor: { created_at: string; id: string } | null = null;
        if (estado.or) {
          const m = /^created_at\.lt\."([^"]+)",and\(created_at\.eq\."([^"]+)",id\.lt\.([0-9a-f-]+)\)$/.exec(estado.or);
          if (!m) throw new Error(`filtro or no soportado: ${estado.or}`);
          cursor = { created_at: m[1]!, id: m[3]! };
        }
        const { rows } = await como<any>(
          "authenticated", sub,
          `SELECT id, conversacion_id, remitente_id, contenido, leido, requiere_lectura_inicio,
                  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at
           FROM public.mensajes
           WHERE conversacion_id = $1
             AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
           ORDER BY created_at DESC, id DESC LIMIT $4`,
          [conv, cursor?.created_at ?? null, cursor?.id ?? null, estado.limit ?? 1000],
        );
        registrar("from", tabla, rows.length);
        return { data: rows, error: null };
      }
      throw new Error(`tabla no soportada: ${tabla}`);
    }
    return b;
  }

  async function rpc(nombre: string, args: Record<string, unknown> = {}) {
    const claves = Object.keys(args);
    const { rows } = await como<any>(
      "authenticated", sub,
      `SELECT * FROM public.${nombre}(${claves.map((k, i) => `${k} => $${i + 1}`).join(", ")})`,
      claves.map((k) => args[k]),
    );
    registrar("rpc", nombre, rows.length);
    return { data: rows, error: null };
  }

  return { client: { from, rpc } as unknown as SupabaseClient<Database>, peticiones };
}

/** Copia literal de fetchAlumnosEstancados ANTES de GOZS-1256 (referencia de resultado y de peticiones). */
async function fetchAlumnosEstancadosAnterior(client: SupabaseClient<Database>, ahora: number): Promise<AlumnoEstancado[]> {
  const porAlumno = new Map<string, SerieHistorica[]>();
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await client
      .from("registro_series")
      .select("ejercicio_id, sesion_id, numero_serie, peso_kg, reps_hechas, rpe_real, completada, set_type, registro_sesiones!inner(fecha, alumno_id)")
      .eq("completada", true)
      .order("id")
      .range(desde, desde + 999);
    if (error || !data) return [];
    for (const { registro_sesiones, ...s } of data as any[]) {
      const lista = porAlumno.get(registro_sesiones.alumno_id) ?? [];
      lista.push({ ...s, fecha: registro_sesiones.fecha });
      porAlumno.set(registro_sesiones.alumno_id, lista);
    }
    if (data.length < 1000) break;
  }
  return [...porAlumno]
    .filter(([, series]) => estaEstancado(series, ahora))
    .map(([alumnoId, series]) => ({ alumnoId, diasSinPR: diasSinPR(series, ahora) }))
    .sort((a, b) => b.diasSinPR - a.diasSinPR);
}

const ordenar = (xs: AlumnoEstancado[]) =>
  [...xs].sort((a, b) => b.diasSinPR - a.diasSinPR || a.alumnoId.localeCompare(b.alumnoId));

/** La RPC con un `ahora` fijo, por el mismo camino que el servicio (cliente que fija p_ahora). */
function conAhora(client: SupabaseClient<Database>) {
  const c = client as any;
  return { ...c, rpc: (n: string, a: Record<string, unknown> = {}) => c.rpc(n, { ...a, p_ahora: AHORA_ISO }) } as SupabaseClient<Database>;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  // Idempotencia: la migración se puede volver a aplicar sobre una base que ya la tiene.
  await aplicarMigracion(db, SQL_MIG);
  await sembrar();
}, 180_000);

describe("GOZS-1256: alumnos_estancados (RPC agregada)", () => {
  it("es SECURITY INVOKER, de solo lectura, y anon no la puede ejecutar", async () => {
    const r = await db.query<{ prosecdef: boolean; provolatile: string }>(
      `SELECT prosecdef, provolatile FROM pg_proc WHERE oid = 'public.alumnos_estancados(timestamptz)'::regprocedure`,
    );
    expect(r.rows[0]).toEqual({ prosecdef: false, provolatile: "s" });
    await expect(como("anon", null, `SELECT * FROM public.alumnos_estancados()`)).rejects.toThrow(/permission denied/);
  });

  it("fixture con más de 1000 series completadas: 1 llamada RPC (antes paginaba registro_series) y mismo resultado", async () => {
    expect(totalSeriesCompletadasC1).toBeGreaterThan(1000);

    const antes = clienteFalso(COACH_1);
    const esperado = await fetchAlumnosEstancadosAnterior(antes.client, AHORA);
    const paginas = antes.peticiones.filter((p) => p.recurso === "registro_series");
    expect(paginas.length).toBe(Math.floor(totalSeriesCompletadasC1 / 1000) + 1);
    expect(paginas.reduce((n, p) => n + p.filas, 0)).toBe(totalSeriesCompletadasC1);

    const despues = clienteFalso(COACH_1);
    const obtenido = await fetchAlumnosEstancados(conAhora(despues.client));
    expect(despues.peticiones).toEqual([{ tipo: "rpc", recurso: "alumnos_estancados", filas: obtenido.length }]);

    // El fixture discrimina: hay estancados y no estancados.
    expect(esperado.length).toBeGreaterThanOrEqual(2);
    expect(esperado.length).toBeLessThan(ALUMNOS_C1.length);
    expect(ordenar(obtenido)).toEqual(ordenar(esperado));
    // Orden de salida: más días sin PR primero.
    expect(obtenido.map((e) => e.diasSinPR)).toEqual([...obtenido.map((e) => e.diasSinPR)].sort((a, b) => b - a));
  });

  it("el mismo resultado que la versión anterior en otros instantes (bordes de la ventana de 30 días)", async () => {
    for (const offsetDias of [-45, -30, -10, 0, 0.5, 20]) {
      const ahora = AHORA + offsetDias * DIA;
      const esperado = await fetchAlumnosEstancadosAnterior(clienteFalso(COACH_1).client, ahora);
      const { rows } = await como<{ alumno_id: string; dias_sin_pr: number }>(
        "authenticated", COACH_1, `SELECT * FROM public.alumnos_estancados($1)`, [new Date(ahora).toISOString()],
      );
      expect(ordenar(rows.map((r) => ({ alumnoId: r.alumno_id, diasSinPR: r.dias_sin_pr })))).toEqual(ordenar(esperado));
    }
  });

  it("escenario trampa: dos coaches con alumnos distintos; cada uno ve solo los suyos (RLS)", async () => {
    const c1 = await fetchAlumnosEstancados(conAhora(clienteFalso(COACH_1).client));
    const c2 = await fetchAlumnosEstancados(conAhora(clienteFalso(COACH_2).client));
    expect(c1.every((e) => ALUMNOS_C1.includes(e.alumnoId))).toBe(true);
    expect(c2.length).toBeGreaterThan(0);
    expect(c2.every((e) => ALUMNOS_C2.includes(e.alumnoId))).toBe(true);
    // Un alumno no ve a nadie más que a sí mismo.
    const { rows } = await como<{ alumno_id: string }>("authenticated", ALUMNOS_C2[0]!, `SELECT * FROM public.alumnos_estancados($1)`, [AHORA_ISO]);
    expect(rows.every((r) => r.alumno_id === ALUMNOS_C2[0])).toBe(true);
  });
});

describe("GOZS-1256: chat (lista con último mensaje y no leídos + mensajes paginados)", () => {
  it("las RPC del chat son SECURITY INVOKER y anon no las puede ejecutar", async () => {
    const r = await db.query<{ prosecdef: boolean }>(
      `SELECT prosecdef FROM pg_proc WHERE oid = 'public.resumen_conversaciones(uuid)'::regprocedure`,
    );
    expect(r.rows[0]?.prosecdef).toBe(false);
    await expect(como("anon", null, `SELECT * FROM public.resumen_conversaciones()`)).rejects.toThrow(/permission denied/);
  });

  it("al entrar: 1 llamada sin mensajes (antes 1 petición con N×M mensajes); no leídos y último mensaje iguales a hoy", async () => {
    const antes = clienteFalso(COACH_1);
    const { data: viejo } = (await (antes.client as any).from("conversaciones").select("…, mensajes(…)")) as { data: any[] };
    expect(antes.peticiones).toHaveLength(1);
    expect(antes.peticiones[0]!.filas).toBe(ALUMNOS_C1.length * (1 + MENSAJES_POR_CONV));

    const despues = clienteFalso(COACH_1);
    const resumen = await fetchResumenConversaciones(undefined, despues.client);
    expect(despues.peticiones).toEqual([{ tipo: "rpc", recurso: "resumen_conversaciones", filas: ALUMNOS_C1.length }]);
    expect(resumen).toHaveLength(ALUMNOS_C1.length);

    for (const c of viejo) {
      const r = resumen!.find((x) => x.id === c.id)!;
      // Misma cuenta que use-chat-store: !leido && !es_staff (remitente = alumno).
      const noLeidosHoy = c.mensajes.filter((m: any) => !m.leido && m.remitente_id === c.alumno_id).length;
      expect(r.no_leidos).toBe(noLeidosHoy);
      expect(r.no_leidos).toBeGreaterThan(0);
      expect(r.ultimo_contenido).toBe(`Mensaje ${MENSAJES_POR_CONV}`);
    }
  });

  it("al abrir una conversación: mensajes paginados (1 petición por página), sin saltear ni repetir con empate de hora", async () => {
    const conv = uuid(0xc0a000, 1);
    const { client, peticiones } = clienteFalso(COACH_1);
    const vistos: string[] = [];
    let pagina = await fetchMensajesConversacion(conv, { limite: 20 }, client);
    expect(pagina!.mensajes).toHaveLength(20);
    expect(pagina!.mensajes.at(-1)!.contenido).toBe(`Mensaje ${MENSAJES_POR_CONV}`);
    vistos.push(...pagina!.mensajes.map((m) => m.id));
    while (pagina!.cursor) {
      pagina = await fetchMensajesConversacion(conv, { limite: 20, antesDe: pagina!.cursor }, client);
      vistos.unshift(...pagina!.mensajes.map((m) => m.id));
    }
    expect(peticiones.map((p) => p.recurso)).toEqual(["mensajes", "mensajes", "mensajes"]);
    expect(peticiones.every((p) => p.filas <= 21)).toBe(true);
    expect(new Set(vistos).size).toBe(MENSAJES_POR_CONV);
    expect(vistos).toEqual(Array.from({ length: MENSAJES_POR_CONV }, (_, i) => uuid(0x3e5000, i + 1)));
  });

  it("escenario trampa: dos coaches; la lista y los mensajes del otro no se ven (RLS), aunque se pida su id", async () => {
    const r1 = await fetchResumenConversaciones(undefined, clienteFalso(COACH_1).client);
    const r2 = await fetchResumenConversaciones(undefined, clienteFalso(COACH_2).client);
    expect(r1!.every((c) => ALUMNOS_C1.includes(c.alumno_id))).toBe(true);
    expect(r2!.map((c) => c.alumno_id).sort()).toEqual([...ALUMNOS_C2].sort());
    // p_alumno_id solo acota: con un alumno del otro coach, nada.
    expect(await fetchResumenConversaciones(ALUMNOS_C2[0], clienteFalso(COACH_1).client)).toEqual([]);
    // Mensajes de una conversación ajena, por id directo: nada.
    const convAjena = uuid(0xc0a000, ALUMNOS_C1.length + 1);
    const pagina = await fetchMensajesConversacion(convAjena, {}, clienteFalso(COACH_1).client);
    expect(pagina).toEqual({ mensajes: [], cursor: null });
    // El alumno ve solo su conversación.
    const propio = await fetchResumenConversaciones(undefined, clienteFalso(ALUMNOS_C1[0]!).client);
    expect(propio!.map((c) => c.alumno_id)).toEqual([ALUMNOS_C1[0]]);
  });
});
