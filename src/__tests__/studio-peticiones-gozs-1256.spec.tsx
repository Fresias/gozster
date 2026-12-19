import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from "vitest";

// GOZS-1256: cantidad de peticiones de Studio. Un cliente Supabase simulado registra cada
// `from(tabla)` con su cadena de filtros y cada `rpc(nombre)`.

type Llamada = { tabla: string; ops: Array<[string, unknown[]]> };

const red = vi.hoisted(() => {
  const estado = {
    llamadas: [] as Array<{ tabla: string; ops: Array<[string, unknown[]]> }>,
    respuestas: {} as Record<string, unknown[]>,
    rpc: [] as Array<[string, unknown]>,
    respuestasRpc: {} as Record<string, unknown>,
    erroresRpc: {} as Record<string, { code: string; message: string }>,
  };
  const builder = (tabla: string) => {
    const llamada = { tabla, ops: [] as Array<[string, unknown[]]> };
    estado.llamadas.push(llamada);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: estado.respuestas[tabla] ?? [], error: null }).then(res, rej);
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
    rpc: (nombre: string, args?: unknown) => {
      estado.rpc.push([nombre, args]);
      const error = estado.erroresRpc[nombre] ?? null;
      return Promise.resolve({ data: error ? null : (estado.respuestasRpc[nombre] ?? []), error });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }),
    },
    channel: () => {
      const ch: any = { on: () => ch, subscribe: () => ch };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { estado, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { useChatStore, MENSAJES_POR_PAGINA } from "@/store/use-chat-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { claseSolapaRango, inicioMinimoConsultaAgenda } from "@/lib/clases";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";

const ALUMNO = "11111111-1111-4111-8111-111111111101";
const CONV = "40000000-0000-4000-8000-0000000000a1";

function llamadasA(tabla: string): Llamada[] {
  return red.estado.llamadas.filter((l) => l.tabla === tabla);
}

function op(l: Llamada | undefined, nombre: string): unknown[][] {
  return (l?.ops ?? []).filter(([n]) => n === nombre).map(([, a]) => a);
}

// ADR-007 T07 (GOZS-1545): el cliente de Supabase llega por `import()` diferido; se carga una vez
// antes de los relojes falsos para que cada pedido salga en el mismo tick que antes.
beforeAll(async () => {
  await precargarSupabaseDiferido();
});

beforeEach(() => {
  red.estado.llamadas = [];
  red.estado.respuestas = {};
  red.estado.rpc = [];
  red.estado.respuestasRpc = {};
  red.estado.erroresRpc = {};
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GOZS-1256 · Chat: bandeja por resumen y mensajes paginados al abrir", () => {
  const mensaje = (i: number, delAlumno: boolean, leido: boolean) => ({
    id: `50000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    conversacion_id: CONV,
    remitente_id: delAlumno ? ALUMNO : "00000000-0000-4000-8000-00000000c0ac",
    contenido: `m${i}`,
    leido,
    requiere_lectura_inicio: false,
    created_at: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
  });

  beforeEach(() => {
    useChatStore.setState({
      conversations: {},
      alumnoConversacionId: null,
      chatSyncError: null,
      staffCoaches: [],
      versionBandeja: null,
      siguienteBandeja: null,
      noLeidosFueraDePagina: 0,
    });
    // GOZS-1659 (OPT-04): la bandeja sale de `bandeja_chat` (página con versión).
    const conversaciones = [
      {
        id: CONV,
        alumno_id: ALUMNO,
        responsable_id: null,
        estado: "ABIERTA",
        created_at: "2026-11-01T00:00:00.000Z",
        updated_at: "2026-12-01T02:00:00.000Z",
        ultimo_mensaje_id: mensaje(119, true, false).id,
        ultimo_remitente_id: ALUMNO,
        ultimo_contenido: "m119",
        ultimo_leido: false,
        ultimo_requiere_lectura_inicio: false,
        ultimo_created_at: mensaje(119, true, false).created_at,
        no_leidos: 10,
      },
    ];
    red.estado.respuestasRpc.bandeja_chat = {
      version: "v1",
      total: 1,
      no_leidos_total: 10,
      siguiente: null,
      conversaciones,
      staff_baja: [],
    };
  });

  it("GIVEN N conversaciones WHEN Studio sincroniza THEN 1 RPC y no se descargan mensajes; los no leídos son los del servidor", async () => {
    await useChatStore.getState().syncWithSupabase();

    expect(red.estado.rpc.map(([n]) => n)).toEqual(["bandeja_chat"]);
    expect(llamadasA("mensajes")).toHaveLength(0);
    expect(llamadasA("conversaciones")).toHaveLength(0);

    const conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes.map((m) => m.contenido)).toEqual(["m119"]);
    expect(conv.unreadCount).toBe(10);
    expect(conv.mensajesCargados).toBe(false);
  });

  it("WHEN se abre la conversación THEN pide 1 página de mensajes y conserva los no leídos; «anteriores» pagina hacia atrás", async () => {
    await useChatStore.getState().syncWithSupabase();
    // Página más reciente: 70..119; del alumno los pares, sin leer los >= 100 (10 en total en el servidor).
    red.estado.respuestas.mensajes = Array.from({ length: MENSAJES_POR_PAGINA }, (_, k) => {
      const i = 119 - k;
      return mensaje(i, i % 2 === 1, !(i % 2 === 1 && i >= 100));
    });

    useChatStore.getState().setAlumnoConversacionId(ALUMNO);
    await vi.waitFor(() => expect(useChatStore.getState().conversations[ALUMNO]?.mensajesCargados).toBe(true));

    const pedidos = llamadasA("mensajes");
    expect(pedidos).toHaveLength(1);
    expect(op(pedidos[0], "eq")).toEqual([["conversacion_id", CONV]]);
    expect(op(pedidos[0], "limit")).toEqual([[MENSAJES_POR_PAGINA]]);
    expect(op(pedidos[0], "order")[0]).toEqual(["created_at", { ascending: false }]);

    const conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes).toHaveLength(MENSAJES_POR_PAGINA);
    expect(conv.unreadCount).toBe(10);
    expect(conv.hayMasMensajes).toBe(true);

    red.estado.respuestas.mensajes = [mensaje(10, true, true)];
    await useChatStore.getState().cargarMensajesConversacion(ALUMNO, { anteriores: true });
    const anteriores = llamadasA("mensajes")[1];
    // GOZS-1439: keyset (created_at, id) desde el más viejo de la página, sin OFFSET.
    const borde = mensaje(70, false, true);
    expect(op(anteriores, "or")).toEqual([
      [`created_at.lt."${borde.created_at}",and(created_at.eq."${borde.created_at}",id.lt.${borde.id})`],
    ]);
    expect(useChatStore.getState().conversations[ALUMNO]!.mensajes[0]!.contenido).toBe("m10");
    expect(useChatStore.getState().conversations[ALUMNO]!.hayMasMensajes).toBe(false);
  });

  it("WHEN el staff marca leído THEN los no leídos fuera de lo bajado también quedan en 0", async () => {
    await useChatStore.getState().syncWithSupabase();
    useChatStore.getState().markAsRead(ALUMNO, "STAFF");
    expect(useChatStore.getState().conversations[ALUMNO]!.unreadCount).toBe(0);
    expect(red.estado.rpc.map(([n]) => n)).toContain("marcar_mensajes_leidos");
  });
});

describe("GOZS-1256 · Agenda: lectura acotada al rango visible", () => {
  // Semana visible: lunes 7 a lunes 14 de diciembre 2026 (AR = UTC-3).
  const rango = { desde: "2026-12-07T03:00:00.000Z", hasta: "2026-12-14T03:00:00.000Z" };
  const clase = (id: string, inicio: string, duracion = 60) => ({
    id,
    horario_id: null,
    actividad: "FUNCIONAL",
    inicio,
    duracion_minutos: duracion,
    capacidad: 10,
    estado: "PROGRAMADA",
    motivo_cancelacion: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
  });
  const CRUZA = "60000000-0000-4000-8000-000000000001"; // 23:30 a 00:30 del borde
  const DENTRO = "60000000-0000-4000-8000-000000000002";
  const ANTES = "60000000-0000-4000-8000-000000000003"; // termina antes del rango

  beforeEach(() => {
    // actualizadoAt: null marca el store como reiniciado: la caché LRU del caso anterior no se reusa.
    useClasesStore.setState({ clases: [], agendaReservas: [], profesoresPorClase: {}, rangoAgenda: null, actualizadoAt: null, error: null });
    red.estado.respuestas.clases = [
      clase(ANTES, "2026-12-07T01:00:00.000Z"),
      clase(CRUZA, "2026-12-07T02:30:00.000Z"),
      clase(DENTRO, "2026-12-09T13:00:00.000Z"),
    ];
    red.estado.respuestas.reservas = [
      { id: "r1", clase_id: ANTES, alumno_id: ALUMNO, estado: "CONFIRMADO", created_at: "x", updated_at: "x", perfiles: null },
      { id: "r2", clase_id: CRUZA, alumno_id: ALUMNO, estado: "CONFIRMADO", created_at: "x", updated_at: "x", perfiles: null },
    ];
  });

  it("GIVEN una clase que empieza antes del rango y termina dentro THEN solapa; la que termina antes no", () => {
    expect(claseSolapaRango(clase(CRUZA, "2026-12-07T02:30:00.000Z"), rango)).toBe(true);
    expect(claseSolapaRango(clase(ANTES, "2026-12-07T01:00:00.000Z"), rango)).toBe(false);
    expect(claseSolapaRango(clase("x", "2026-12-14T03:00:00.000Z"), rango)).toBe(false);
  });

  // GOZS-1407: clases, reservas, profesores y feedback salen en 1 llamada a `obtener_agenda_rango`
  // con el mismo rango (desde − margen, hasta); el recorte por solapamiento sigue en el cliente.
  it("GIVEN la Agenda en una semana WHEN carga THEN la grilla se pide 1 vez, con filtro de rango", async () => {
    red.estado.respuestasRpc.obtener_agenda_rango = {
      clases: red.estado.respuestas.clases,
      reservas: red.estado.respuestas.reservas,
      profesores: [],
      feedbacks: [],
    };
    await useClasesStore.getState().cargarAgenda(rango);

    const minimo = inicioMinimoConsultaAgenda(rango);
    const agenda = () => red.estado.rpc.filter(([n]) => n === "obtener_agenda_rango");
    expect(agenda()).toEqual([["obtener_agenda_rango", { p_desde: minimo, p_hasta: rango.hasta }]]);
    for (const tabla of ["clases", "reservas", "clases_profesores", "feedback_clase"]) {
      expect(llamadasA(tabla), tabla).toHaveLength(0);
    }

    const s = useClasesStore.getState();
    expect(s.clases.map((c) => c.id)).toEqual([CRUZA, DENTRO]);
    expect(s.agendaReservas.map((r) => r.id)).toEqual(["r2"]);
    expect(s.rangoAgenda).toEqual(rango);

    // Las recargas sin argumento (Realtime) reusan el último rango.
    await useClasesStore.getState().cargarAgenda();
    expect(agenda()[1]).toEqual(["obtener_agenda_rango", { p_desde: minimo, p_hasta: rango.hasta }]);
  });

  // GOZS-1407 (respaldo): si la RPC todavía no está desplegada (PGRST202), la grilla se lee tabla
  // por tabla como en develop, con el mismo filtro de rango en clases, reservas y profesores.
  it("GIVEN la RPC sin desplegar (PGRST202) WHEN carga la semana THEN clases, reservas y profesores llevan filtro de rango y se piden 1 vez", async () => {
    red.estado.erroresRpc.obtener_agenda_rango = { code: "PGRST202", message: "Could not find the function" };
    await useClasesStore.getState().cargarAgenda(rango);

    const minimo = inicioMinimoConsultaAgenda(rango);
    expect(red.estado.rpc.filter(([n]) => n === "obtener_agenda_rango")).toHaveLength(1);
    for (const [tabla, columna] of [
      ["clases", "inicio"],
      ["reservas", "clases.inicio"],
      ["clases_profesores", "clases.inicio"],
    ] as const) {
      const pedidos = llamadasA(tabla);
      expect(pedidos, tabla).toHaveLength(1);
      expect(op(pedidos[0], "gte"), tabla).toEqual([[columna, minimo]]);
      expect(op(pedidos[0], "lt"), tabla).toEqual([[columna, rango.hasta]]);
    }
    expect(String(op(llamadasA("reservas")[0], "select")[0]?.[0])).toContain("clases!inner(inicio)");
    expect(String(op(llamadasA("clases_profesores")[0], "select")[0]?.[0])).toContain("clases!inner(inicio)");

    const s = useClasesStore.getState();
    expect(s.clases.map((c) => c.id)).toEqual([CRUZA, DENTRO]);
    expect(s.agendaReservas.map((r) => r.id)).toEqual(["r2"]);
    expect(s.error).toBeNull();
  });
});

describe("GOZS-1256 · Inicio: v_dolor_activo y obtener_kpis_negocio 1 vez por carga", () => {
  it("GIVEN un coach con dataset SSR WHEN abre /studio en frío y el store se hidrata THEN cada una se pide 1 vez", async () => {
    const { render } = await import("@/test-utils/no-demo-literals");
    const { CoachStudioView } = await import("@/components/coach/coach-studio-view");
    const { useCoachStudioStore } = await import("@/store/use-coach-studio");
    useCoachStudioStore.setState({ isLiveDatabase: false });

    const dataset = { alumnos: [], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] };
    const { unmount } = render(
      <CoachStudioView initialDataset={dataset} userRole="ENTRENADOR" userId="00000000-0000-4000-8000-00000000c0ac" />,
    );
    // Hidratación del store con el dataset SSR (setTimeout 0 → isLiveDatabase: true) y re-render;
    // después se vacían las microtareas de los efectos re-ejecutados antes de contar.
    await vi.waitFor(() => expect(useCoachStudioStore.getState().isLiveDatabase).toBe(true));
    await vi.waitFor(() => expect(red.estado.rpc.some(([n]) => n === "obtener_kpis_negocio")).toBe(true));
    for (let i = 0; i < 20; i++) await Promise.resolve();

    expect(llamadasA("v_dolor_activo")).toHaveLength(1);
    expect(red.estado.rpc.filter(([n]) => n === "obtener_kpis_negocio")).toHaveLength(1);
    unmount();
  });
});

// ADR-007 T05b (GOZS-1543): el arranque de Studio es 1 única RPC incremental (`sync_studio`)
// que consolida perfil, staff, membresías y directorio p1. GOZS-1437: estancados salió del layout.
describe("GOZS-1256 · Inicio en el servidor: peticiones en ≤ 2 tandas en fila", () => {
  it("GIVEN un coach con rol en app_metadata WHEN se renderiza /studio THEN getUser → sync_studio (1 RPC, 0 perfiles)", async () => {
    // Simulador de red por tandas: cada petición queda pendiente; cuando no se lanza nada más,
    // se resuelven todas las pendientes juntas (1 tanda = 1 ida y vuelta en fila).
    let tanda = 1;
    let pendientes: Array<() => void> = [];
    const log: Array<{ quien: string; tanda: number }> = [];
    const pedir = (quien: string, valor: unknown) => {
      log.push({ quien, tanda });
      return new Promise<unknown>((res) => pendientes.push(() => res(valor)));
    };
    const coachId = "00000000-0000-4000-8000-00000000c0ac";
    const builder = (tabla: string): any => {
      let select = "";
      let sola = false;
      const b: any = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              const dato =
                tabla === "perfiles" && sola
                  ? { rol: "ENTRENADOR", nombre_completo: "Coach" }
                  : tabla === "perfiles"
                    ? [{ id: "a1", nombre_completo: "Ana" }]
                    : [];
              const p = pedir(`${tabla}${sola ? "#propio" : ""}:${select}`, { data: dato, error: null });
              return p.then.bind(p);
            }
            return (...args: unknown[]) => {
              if (prop === "select") select = String(args[0]);
              if (prop === "maybeSingle") sola = true;
              return b;
            };
          },
        },
      );
      return b;
    };
    const servidor = {
      auth: {
        getUser: () =>
          pedir("getUser", { data: { user: { id: coachId, app_metadata: { rol: "ENTRENADOR" } } }, error: null }),
      },
      from: (t: string) => builder(t),
      rpc: (n: string) =>
        pedir(`rpc:${n}`, {
          data:
            n === "sync_studio"
              ? {
                  sin_cambios: false,
                  versiones: { perfil: "v1", staff: "v1", planes_membresia: "v1", directorio: "v1", catalogo: "v1" },
                  bloques: {
                    perfil: { user_id: coachId, rol: "ENTRENADOR", nombre_completo: "Coach", acceso_financiero: false },
                    staff: [],
                    planes_membresia: [],
                    directorio_p1: { filas: [{ id: "a1", nombre_completo: "Ana" }], siguiente: null },
                    contadores: { todos: 1, activos: 1, nuevos: 0, al_dia: 0, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
                  },
                }
              : [],
          error: null,
        }),
    };
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => servidor }));
    vi.doMock("@/components/coach/coach-studio-view", () => ({ CoachStudioView: () => null }));
    vi.stubGlobal("React", React); // page.tsx usa JSX sin importar React (runtime clásico en vitest)
    vi.resetModules();
    // ADR-007 T06: la carga inicial de Studio es 1 única RPC `sync_studio` desde cliente (sin SSR).
    const { syncStudioDesdeSupabase } = await import("@/services/alumnos-service");

    let terminado = false;
    const render = Promise.resolve(
      syncStudioDesdeSupabase(servidor as any, { versiones: null, currentUserId: coachId }),
    ).finally(() => {
      terminado = true;
    });
    while (!terminado) {
      for (let i = 0; i < 50; i++) await Promise.resolve();
      if (pendientes.length === 0) continue;
      const lote = pendientes;
      pendientes = [];
      tanda += 1;
      lote.forEach((resolver) => resolver());
    }
    const datos = await render;

    expect(datos.userRole).toBe("ENTRENADOR");
    expect(datos.coachName).toBe("Coach");
    expect(Math.max(...log.map((l) => l.tanda)), JSON.stringify(log)).toBeLessThanOrEqual(1);
    expect(log.filter((l) => l.quien.startsWith("perfiles"))).toHaveLength(0);
    expect(log.filter((l) => l.quien === "rpc:sync_studio").map((l) => l.tanda)).toEqual([1]);
    expect(datos.dataset.alumnos.map((a) => a.id)).toEqual(["a1"]);
    expect(log.some((l) => l.quien.startsWith("dias_rutina") || l.quien.startsWith("ejercicios_en_rutina"))).toBe(false);
    expect(log.some((l) => l.quien.startsWith("registro_series"))).toBe(false);
    // GOZS-1437: `obtener_alumnos_estancados` ya no se espera en el layout (la piden Inicio y Dashboard).
    expect(log.some((l) => l.quien === "rpc:obtener_alumnos_estancados")).toBe(false);
    vi.doUnmock("@/lib/supabase/server");
    vi.doUnmock("@/components/coach/coach-studio-view");
    vi.unstubAllGlobals();
  });
});
