import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1439 (T-06): chat del alumno acotado al abrir y canales Realtime del alumno con `filter`.
// El cliente Supabase simulado registra cada `from(tabla)` con su cadena de operaciones y responde
// `conversaciones` como PostgREST: embeds por alias, `order`/`limit` y filtros sobre la tabla
// referenciada. El Realtime simulado entrega un cambio solo a los canales cuyo `filter` lo acepta.

type Op = [string, unknown[]];
type Llamada = { tabla: string; ops: Op[] };
type Registro = { canal: string; tipo: string; cfg: Record<string, string>; cb: (p: unknown) => void };

const red = vi.hoisted(() => {
  const estado = {
    llamadas: [] as Llamada[],
    rpc: [] as string[],
    conversaciones: [] as Array<Record<string, unknown>>,
    mensajes: [] as Array<Record<string, unknown>>,
    registros: [] as Registro[],
    canales: [] as string[],
    removidos: [] as string[],
  };

  const cumple = (fila: Record<string, unknown>, col: string, metodo: string, valor: unknown) => {
    if (metodo === "eq") return fila[col] === valor;
    if (metodo === "neq") return fila[col] !== valor;
    return true;
  };

  const ordenar = (filas: Array<Record<string, unknown>>, orden: Array<{ col: string; asc: boolean }>) =>
    [...filas].sort((a, b) => {
      for (const { col, asc } of orden) {
        const c = String(a[col]).localeCompare(String(b[col]));
        if (c !== 0) return asc ? c : -c;
      }
      return 0;
    });

  /** Responde `mensajes` (página de «anteriores»): eq, `or` keyset `(created_at, id)`, orden y límite. */
  const responderMensajes = (ops: Op[]) => {
    let ms = estado.mensajes.map((m) => ({ ...m }));
    const orden: Array<{ col: string; asc: boolean }> = [];
    let limite: number | null = null;
    for (const [n, args] of ops) {
      if (n === "eq") ms = ms.filter((m) => m[String(args[0])] === args[1]);
      if (n === "lt") ms = ms.filter((m) => String(m[String(args[0])]) < String(args[1]));
      if (n === "or") {
        const k = /^created_at\.lt\."([^"]+)",and\(created_at\.eq\."([^"]+)",id\.lt\.([^)]+)\)$/.exec(String(args[0]));
        if (!k) throw new Error(`or() no soportado por el simulador: ${String(args[0])}`);
        const [, ts, ts2, id] = k;
        ms = ms.filter((m) => String(m.created_at) < ts! || (String(m.created_at) === ts2 && String(m.id) < id!));
      }
      if (n === "order") orden.push({ col: String(args[0]), asc: (args[1] as { ascending?: boolean })?.ascending !== false });
      if (n === "limit") limite = Number(args[0]);
    }
    ms = ordenar(ms, orden);
    return limite === null ? ms : ms.slice(0, limite);
  };

  /** Responde `conversaciones` como PostgREST: cada embed `alias:mensajes(...)` con sus filtros, orden y límite. */
  const responderConversaciones = (ops: Op[]) => {
    const select = String(ops.find(([n]) => n === "select")?.[1][0] ?? "");
    const embeds = [...select.matchAll(/(?:(\w+):)?mensajes\s*\(/g)].map((m) => m[1] ?? "mensajes");
    let filas = estado.conversaciones.map((c) => ({ ...c }));
    for (const [n, args] of ops) {
      if ((n === "eq" || n === "neq") && !String(args[0]).includes(".")) {
        filas = filas.filter((c) => cumple(c, String(args[0]), n, args[1]));
      }
    }
    return filas.map((c) => {
      const out: Record<string, unknown> = { ...c };
      for (const alias of embeds) {
        let ms = estado.mensajes.filter((m) => m.conversacion_id === c.id);
        const orden: Array<{ col: string; asc: boolean }> = [];
        let limite: number | null = null;
        for (const [n, args] of ops) {
          const opciones = (args[1] ?? {}) as { referencedTable?: string; ascending?: boolean };
          if ((n === "eq" || n === "neq") && String(args[0]).startsWith(`${alias}.`)) {
            const col = String(args[0]).slice(alias.length + 1);
            ms = ms.filter((m) => cumple(m, col, n, args[1]));
          }
          if (n === "order" && opciones.referencedTable === alias) {
            orden.push({ col: String(args[0]), asc: opciones.ascending !== false });
          }
          if (n === "limit" && opciones.referencedTable === alias) limite = Number(args[0]);
        }
        ms = ordenar(ms, orden);
        if (limite !== null) ms = ms.slice(0, limite);
        out[alias] = ms.map((m) => ({ ...m }));
      }
      return out;
    });
  };

  const builder = (tabla: string) => {
    const llamada: Llamada = { tabla, ops: [] };
    estado.llamadas.push(llamada);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            const data =
              tabla === "conversaciones"
                ? responderConversaciones(llamada.ops)
                : tabla === "mensajes"
                  ? responderMensajes(llamada.ops)
                  : [];
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data, error: null }).then(res, rej);
          }
          return (...args: unknown[]) => {
            llamada.ops.push([String(prop), args]);
            return b;
          };
        },
      },
    );
    return b;
  };

  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (nombre: string) => {
      estado.rpc.push(nombre);
      return Promise.resolve({ data: null, error: null });
    },
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
    },
    channel: (nombre: string) => {
      estado.canales.push(nombre);
      const ch: any = {
        __nombre: nombre,
        on: (tipo: string, cfg: Record<string, string>, cb: (p: unknown) => void) => {
          estado.registros.push({ canal: nombre, tipo, cfg, cb });
          return ch;
        },
        subscribe: () => ch,
      };
      return ch;
    },
    removeChannel: (ch: { __nombre: string }) => {
      estado.removidos.push(ch.__nombre);
      estado.registros = estado.registros.filter((r) => r.canal !== ch.__nombre);
      return Promise.resolve("ok");
    },
  };

  /** Entrega un cambio como Realtime: solo a las suscripciones de esa tabla cuyo `filter` acepta la fila. */
  const emitir = (tabla: string, evento: "INSERT" | "UPDATE", fila: Record<string, unknown>) => {
    const destinos = estado.registros.filter((r) => {
      if (r.cfg.table !== tabla) return false;
      if (r.cfg.event !== "*" && r.cfg.event !== evento) return false;
      if (!r.cfg.filter) return true;
      const m = /^(\w+)=eq\.(.+)$/.exec(r.cfg.filter);
      return Boolean(m && String(fila[m[1]!]) === m[2]);
    });
    for (const d of destinos) d.cb({ eventType: evento, new: fila, old: {} });
    return destinos.map((d) => d.canal);
  };

  return { estado, cliente, emitir };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));

import { useChatStore, MENSAJES_POR_PAGINA } from "@/store/use-chat-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { abrirRealtimeDiferido, instalarIdleManual } from "@/__tests__/helpers/supabase-diferido";

const ALUMNO_A = "11111111-1111-4111-8111-1111111111aa";
const ALUMNO_B = "11111111-1111-4111-8111-1111111111bb";
const CONV_A = "40000000-0000-4000-8000-0000000000aa";
const CONV_B = "40000000-0000-4000-8000-0000000000bb";
const COACH = "00000000-0000-4000-8000-00000000c0ac";

const idMensaje = (i: number, conv = "a") => `50000000-0000-4000-8${conv}00-${String(i).padStart(12, "0")}`;
const minuto = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, 0) + i * 60_000).toISOString();

/** 500 mensajes de A: pares del alumno, impares del coach; todos leídos salvo los que se indiquen. */
function sembrarHistorial(opciones: { noLeidosStaff?: number[]; avisoInicio?: number } = {}) {
  const noLeidos = new Set(opciones.noLeidosStaff ?? []);
  red.estado.mensajes = Array.from({ length: 500 }, (_, i) => {
    const delCoach = i % 2 === 1;
    return {
      id: idMensaje(i),
      conversacion_id: CONV_A,
      remitente_id: delCoach ? COACH : ALUMNO_A,
      contenido: `m${i}`,
      leido: !(delCoach && noLeidos.has(i)),
      requiere_lectura_inicio: delCoach && opciones.avisoInicio === i,
      created_at: minuto(i),
    };
  });
}

const llamadasA = (tabla: string) => red.estado.llamadas.filter((l) => l.tabla === tabla);

beforeEach(() => {

  instalarIdleManual();
  red.estado.llamadas = [];
  red.estado.rpc = [];
  red.estado.registros = [];
  red.estado.canales = [];
  red.estado.removidos = [];
  red.estado.conversaciones = [
    { id: CONV_A, alumno_id: ALUMNO_A, responsable_id: COACH, estado: "ABIERTA", created_at: minuto(0), updated_at: minuto(499) },
    { id: CONV_B, alumno_id: ALUMNO_B, responsable_id: COACH, estado: "ABIERTA", created_at: minuto(0), updated_at: minuto(0) },
  ];
  sembrarHistorial();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useChatStore.setState({ conversations: {}, alumnoConversacionId: null, chatSyncError: null, staffCoaches: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GOZS-1439 · Alcance 1 · el alumno abre la app con 500 mensajes", () => {
  it("GIVEN 500 mensajes WHEN abre la app THEN 1 request y como máximo 50 mensajes en la página", async () => {
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);

    expect(red.estado.llamadas).toHaveLength(1);
    expect(red.estado.rpc).toHaveLength(0);
    const [lectura] = llamadasA("conversaciones");
    expect(lectura).toBeDefined();
    const conv = useChatStore.getState().conversations[ALUMNO_A]!;
    expect(conv.id).toBe(CONV_A);
    expect(conv.mensajes.length).toBeLessThanOrEqual(MENSAJES_POR_PAGINA);
    // La página es la más reciente: del 450 al 499, en orden cronológico.
    expect(conv.mensajes[0]!.contenido).toBe("m450");
    expect(conv.mensajes.at(-1)!.contenido).toBe("m499");
    expect(llamadasA("mensajes")).toHaveLength(0);
  });
});

describe("GOZS-1439 · Alcance 2 · no leídos y aviso fuera de la página", () => {
  it("GIVEN no leídos del coach más viejos que la página WHEN abre la app THEN el contador es el correcto", async () => {
    // 3 no leídos viejos (fuera de la página de 50) y 2 dentro.
    sembrarHistorial({ noLeidosStaff: [11, 101, 201, 481, 499] });
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);

    expect(red.estado.llamadas).toHaveLength(1);
    expect(useChatStore.getState().getUnreadStaffCount(ALUMNO_A)).toBe(5);
    const conv = useChatStore.getState().conversations[ALUMNO_A]!;
    // Solo baja la página más los no leídos del coach que quedaron afuera.
    expect(conv.mensajes.length).toBeLessThanOrEqual(MENSAJES_POR_PAGINA + 3);
  });

  it("GIVEN un aviso de lectura obligatoria fuera de la página WHEN abre la app THEN se muestra el aviso", async () => {
    sembrarHistorial({ noLeidosStaff: [33], avisoInicio: 33 });
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);

    const aviso = useChatStore.getState().getLatestUnreadPushStaffMessage(ALUMNO_A);
    expect(aviso?.contenido).toBe("m33");
    expect(aviso?.requiere_lectura_inicio).toBe(true);
  });
});

describe("GOZS-1439 · Alcance 3 · canales del alumno con filter", () => {
  it("GIVEN A conectado WHEN el coach le escribe a B THEN el canal de A no recibe el evento ni dispara lecturas", async () => {
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);
    const unsubscribe = useChatStore.getState().subscribeToRealtime(ALUMNO_A);
    await abrirRealtimeDiferido();
    red.estado.llamadas = [];

    const destinos = red.emitir("mensajes", "INSERT", {
      id: idMensaje(1, "b"),
      conversacion_id: CONV_B,
      remitente_id: COACH,
      contenido: "solo para B",
      leido: false,
      requiere_lectura_inicio: false,
      created_at: minuto(600),
    });

    expect(destinos).toEqual([]);
    expect(red.estado.llamadas).toHaveLength(0);
    expect(useChatStore.getState().conversations[ALUMNO_A]!.mensajes.some((m) => m.contenido === "solo para B")).toBe(false);
    unsubscribe();
  });

  it("GIVEN A conectado WHEN el coach le escribe THEN el mensaje aparece sin recargar", async () => {
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);
    const unsubscribe = useChatStore.getState().subscribeToRealtime(ALUMNO_A);
    await abrirRealtimeDiferido();

    const nuevo = {
      id: idMensaje(900),
      conversacion_id: CONV_A,
      remitente_id: COACH,
      contenido: "¿Cómo te fue hoy?",
      leido: false,
      requiere_lectura_inicio: false,
      created_at: minuto(900),
    };
    expect(red.emitir("mensajes", "INSERT", nuevo)).toEqual([`chat-mensajes-${ALUMNO_A}`]);
    expect(useChatStore.getState().conversations[ALUMNO_A]!.mensajes.at(-1)!.contenido).toBe("¿Cómo te fue hoy?");
    expect(useChatStore.getState().getUnreadStaffCount(ALUMNO_A)).toBe(1);

    red.emitir("mensajes", "UPDATE", { ...nuevo, leido: true });
    expect(useChatStore.getState().getUnreadStaffCount(ALUMNO_A)).toBe(0);
    unsubscribe();
    expect(red.estado.removidos).toContain(`chat-mensajes-${ALUMNO_A}`);
  });

  it("GIVEN A sin conversación al suscribirse WHEN la sincronización la trae THEN el canal pasa a filtrar por ella", async () => {
    const unsubscribe = useChatStore.getState().subscribeToRealtime(ALUMNO_A);
    await abrirRealtimeDiferido();
    // Mientras no conoce su conversación, A no escucha la tabla mensajes entera.
    expect(red.estado.registros.filter((r) => r.cfg.table === "mensajes" && !r.cfg.filter)).toEqual([]);
    expect(red.emitir("mensajes", "INSERT", { id: idMensaje(2, "b"), conversacion_id: CONV_B, remitente_id: COACH })).toEqual([]);

    await useChatStore.getState().syncWithSupabase(ALUMNO_A);

    const mensajes = red.estado.registros.filter((r) => r.cfg.table === "mensajes");
    expect(mensajes.length).toBeGreaterThan(0);
    expect(mensajes.every((r) => r.cfg.filter === `conversacion_id=eq.${CONV_A}`)).toBe(true);
    unsubscribe();
    expect(red.estado.registros).toEqual([]);
  });

  it("GIVEN A sin conversación WHEN el coach la crea THEN A sincroniza y queda escuchando su conversación", async () => {
    red.estado.conversaciones = red.estado.conversaciones.filter((c) => c.id !== CONV_A);
    const unsubscribe = useChatStore.getState().subscribeToRealtime(ALUMNO_A);
    await abrirRealtimeDiferido();
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);
    expect(useChatStore.getState().conversations[ALUMNO_A]).toBeUndefined();

    // Otra conversación nueva (de B) no le llega a A.
    expect(red.emitir("conversaciones", "INSERT", { id: CONV_B, alumno_id: ALUMNO_B })).toEqual([]);

    const convA = { id: CONV_A, alumno_id: ALUMNO_A, responsable_id: COACH, estado: "ABIERTA", created_at: minuto(1), updated_at: minuto(1) };
    red.estado.conversaciones.push(convA);
    expect(red.emitir("conversaciones", "INSERT", convA).length).toBe(1);
    await vi.waitFor(() => expect(useChatStore.getState().conversations[ALUMNO_A]?.id).toBe(CONV_A));

    const mensajes = red.estado.registros.filter((r) => r.cfg.table === "mensajes");
    expect(mensajes.length).toBeGreaterThan(0);
    expect(mensajes.every((r) => r.cfg.filter === `conversacion_id=eq.${CONV_A}`)).toBe(true);
    unsubscribe();
  });

  it("GIVEN el canal de clases del alumno THEN reservas filtra por alumno_id y no escucha feedback_clase", async () => {
    const unsubscribe = useClasesStore.getState().subscribeToRealtime(ALUMNO_A);
    await abrirRealtimeDiferido();
    // OPT-18: topic único por suscripción (`clases-reservas-<alumno>-<n>`).
    const delAlumno = red.estado.registros.filter((r) => r.canal.startsWith(`clases-reservas-${ALUMNO_A}-`));
    const porTabla = Object.fromEntries(delAlumno.map((r) => [r.cfg.table, r.cfg.filter]));

    expect(porTabla.reservas).toBe(`alumno_id=eq.${ALUMNO_A}`);
    // clases es el calendario común (sin columna de alumno): todos los alumnos necesitan sus cambios.
    expect("clases" in porTabla).toBe(true);
    // feedback_clase solo lo escribe el propio alumno y no tiene columna para filtrar.
    expect("feedback_clase" in porTabla).toBe(false);
    expect(red.emitir("reservas", "INSERT", { id: "r-b", alumno_id: ALUMNO_B, clase_id: "c1" })).toEqual([]);
    unsubscribe();
  });

  it("Studio queda como está: canales globales sin filter", async () => {
    const offChat = useChatStore.getState().subscribeToRealtime();
    const offClases = useClasesStore.getState().subscribeToRealtime();
    await abrirRealtimeDiferido();
    const studio = red.estado.registros.filter(
      (r) => r.canal === "chat-mensajes-studio" || r.canal.startsWith("clases-reservas-global-"),
    );
    expect(studio.map((r) => r.cfg.table).sort()).toEqual(["clases", "feedback_clase", "mensajes", "mensajes", "reservas"]);
    expect(studio.every((r) => r.cfg.filter === undefined)).toBe(true);
    offChat();
    offClases();
  });
});

describe("GOZS-1439 · Escenario trampa · cola offline y eco de Realtime", () => {
  it("GIVEN un mensaje enviado sin señal WHEN vuelve la señal, sincroniza y llega su eco THEN aparece una sola vez", async () => {
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);
    const unsubscribe = useChatStore.getState().subscribeToRealtime(ALUMNO_A);
    await abrirRealtimeDiferido();

    useOfflineQueueStore.setState({ isOnline: false });
    useChatStore.getState().sendMessage({
      alumnoId: ALUMNO_A,
      remitente: { id: ALUMNO_A, nombre: "A", rol: "ALUMNO", esStaff: false },
      contenido: "Llegué al gym",
    });
    expect(useChatStore.getState().conversations[ALUMNO_A]!.mensajes.filter((m) => m.contenido === "Llegué al gym")).toHaveLength(1);

    // Vuelve la señal: la cola inserta el mensaje en el servidor y la app resincroniza.
    useOfflineQueueStore.setState({ isOnline: true });
    const enServidor = {
      id: idMensaje(950),
      conversacion_id: CONV_A,
      remitente_id: ALUMNO_A,
      contenido: "Llegué al gym",
      leido: false,
      requiere_lectura_inicio: false,
      created_at: new Date(Date.now() + 1_000).toISOString(),
    };
    red.estado.mensajes.push(enServidor);
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);
    red.emitir("mensajes", "INSERT", enServidor);

    const copias = useChatStore.getState().conversations[ALUMNO_A]!.mensajes.filter((m) => m.contenido === "Llegué al gym");
    expect(copias).toHaveLength(1);
    expect(copias[0]!.id).toBe(enServidor.id);
    unsubscribe();
  });

  it("GIVEN un mensaje pendiente que el servidor aún no tiene WHEN sincroniza con la página recortada THEN no se pierde", async () => {
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);
    useOfflineQueueStore.setState({ isOnline: false });
    useChatStore.getState().sendMessage({
      alumnoId: ALUMNO_A,
      remitente: { id: ALUMNO_A, nombre: "A", rol: "ALUMNO", esStaff: false },
      contenido: "Todavía sin señal",
    });
    useOfflineQueueStore.setState({ isOnline: true });
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);

    const pendiente = useChatStore.getState().conversations[ALUMNO_A]!.mensajes.filter((m) => m.contenido === "Todavía sin señal");
    expect(pendiente).toHaveLength(1);
    expect(pendiente[0]!.estado_envio).toBe("pendiente");
  });
});

describe("GOZS-1439 · Alcance 4 · «anteriores» por keyset desde la página contigua", () => {
  it("GIVEN 500 mensajes y un no leído viejo en m101 WHEN pide anteriores hasta el principio THEN no queda ningún hueco", async () => {
    sembrarHistorial({ noLeidosStaff: [101] });
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);
    let conv = useChatStore.getState().conversations[ALUMNO_A]!;
    expect(conv.hayMasMensajes).toBe(true);
    expect(conv.mensajes[0]!.contenido).toBe("m101");

    // Primera página de anteriores: sigue justo antes de m450 (no del no leído m101).
    await useChatStore.getState().cargarMensajesConversacion(ALUMNO_A, { anteriores: true });
    conv = useChatStore.getState().conversations[ALUMNO_A]!;
    const contenidos = new Set(conv.mensajes.map((m) => m.contenido));
    for (let i = 400; i < 500; i++) expect(contenidos.has(`m${i}`), `m${i}`).toBe(true);
    const [pedido] = llamadasA("mensajes");
    const cursor = red.estado.mensajes[450]!;
    expect(pedido!.ops.find(([n]) => n === "or")?.[1][0]).toBe(
      `created_at.lt."${cursor.created_at}",and(created_at.eq."${cursor.created_at}",id.lt.${cursor.id})`,
    );
    expect(pedido!.ops.some(([n]) => n === "offset" || n === "range")).toBe(false);

    // Hasta el principio: los 500, una vez cada uno y en orden.
    for (let vuelta = 0; vuelta < 20 && useChatStore.getState().conversations[ALUMNO_A]!.hayMasMensajes; vuelta++) {
      await useChatStore.getState().cargarMensajesConversacion(ALUMNO_A, { anteriores: true });
    }
    conv = useChatStore.getState().conversations[ALUMNO_A]!;
    expect(conv.hayMasMensajes).toBe(false);
    expect(conv.mensajes.map((m) => m.contenido)).toEqual(Array.from({ length: 500 }, (_, i) => `m${i}`));
    expect(useChatStore.getState().getUnreadStaffCount(ALUMNO_A)).toBe(1);
  });

  it("GIVEN mensajes con el mismo created_at en el borde de la página WHEN pide anteriores THEN no se pierde ninguno", async () => {
    // m440…m459 comparten created_at: el borde de la página (m450) cae en medio del empate.
    red.estado.mensajes = red.estado.mensajes.map((m, i) => (i >= 440 && i < 460 ? { ...m, created_at: minuto(440) } : m));
    await useChatStore.getState().syncWithSupabase(ALUMNO_A);
    await useChatStore.getState().cargarMensajesConversacion(ALUMNO_A, { anteriores: true });

    const contenidos = new Set(useChatStore.getState().conversations[ALUMNO_A]!.mensajes.map((m) => m.contenido));
    for (let i = 400; i < 500; i++) expect(contenidos.has(`m${i}`), `m${i}`).toBe(true);
  });
});
