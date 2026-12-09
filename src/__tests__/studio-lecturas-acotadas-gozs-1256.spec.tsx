// GOZS-1256: cantidad de peticiones de /studio (Inicio, chat, Agenda y estancados).
// Cada prueba cuenta las llamadas a un cliente Supabase falso que registra tabla/RPC y filtros.
import * as React from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";

interface Llamada {
  tipo: "from" | "rpc";
  nombre: string;
  filtros: string[];
}

type Respuestas = Record<string, { data: unknown; error: unknown }>;

/** Cliente Supabase falso: registra cada `from`/`rpc` con sus filtros y responde por nombre. */
function crearClienteContador(respuestas: Respuestas = {}) {
  const llamadas: Llamada[] = [];
  const builder = (llamada: Llamada) => {
    const res = respuestas[llamada.nombre] ?? { data: [], error: null };
    const b: any = {
      then: (ok: (r: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(res).then(ok, ko),
    };
    for (const m of ["select", "eq", "neq", "in", "is", "or", "order", "limit", "range", "gte", "lt", "lte", "gt", "maybeSingle", "single"]) {
      b[m] = (...args: unknown[]) => {
        llamada.filtros.push(`${m}:${args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a))).join(",")}`);
        return b;
      };
    }
    return b;
  };
  const client: any = {
    llamadas,
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "00000000-0000-4000-8000-0000000000c1" } }, error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from(nombre: string) {
      const llamada: Llamada = { tipo: "from", nombre, filtros: [] };
      llamadas.push(llamada);
      return builder(llamada);
    },
    rpc(nombre: string, args?: unknown) {
      const llamada: Llamada = { tipo: "rpc", nombre, filtros: args ? [JSON.stringify(args)] : [] };
      llamadas.push(llamada);
      return builder(llamada);
    },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: vi.fn(),
  };
  return client;
}

const mocks = vi.hoisted(() => ({ client: null as any, server: null as any }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => mocks.client }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => mocks.server }));
vi.mock("@/lib/supabase/client", () => ({
  supabase: new Proxy({}, { get: (_t, k) => mocks.client?.[k as string] }),
}));

import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { useChatStore, MENSAJES_POR_PAGINA } from "@/store/use-chat-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { fetchAlumnosEstancados } from "@/services/alumnos-service";
import { claseSolapaRango, rangoAgendaDias } from "@/lib/clases";
import StudioAgendaPage from "@/app/(coach)/studio/agenda/page";

// Las páginas de servidor usan el runtime JSX clásico en Vitest.
(globalThis as any).React = React;

const contar = (nombre: string) => (mocks.client.llamadas as Llamada[]).filter((l) => l.nombre === nombre).length;

beforeEach(() => {
  mocks.client = crearClienteContador();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GOZS-1256 · Inicio: v_dolor_activo y obtener_kpis_negocio 1 vez por carga", () => {
  it("GIVEN un coach con sesión WHEN abre /studio en frío (dataset SSR + hidratación del store) THEN cada una se pide 1 vez", async () => {
    useCoachStudioStore.setState({ isLiveDatabase: false });
    const dataset = { alumnos: [], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] };
    await act(async () => {
      render(<CoachStudioView initialDataset={dataset} userRole="ENTRENADOR" userId="00000000-0000-4000-8000-0000000000c1" />);
    });
    // La hidratación del store (isLiveDatabase false → true) corre en un setTimeout(0).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(useCoachStudioStore.getState().isLiveDatabase).toBe(true);
    expect(contar("v_dolor_activo")).toBe(1);
    expect(contar("obtener_kpis_negocio")).toBe(1);
  });
});

describe("GOZS-1256 · Chat del staff: lista con resumen y mensajes paginados al abrir", () => {
  const ALUMNO = "11111111-1111-4111-8111-111111111111";
  const CONV = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const COACH = "00000000-0000-4000-8000-000000000001";

  beforeEach(() => {
    useChatStore.setState({ conversations: {}, chatSyncError: null, staffCoaches: [] });
  });

  it("GIVEN N conversaciones de M mensajes WHEN Studio sincroniza THEN 1 RPC de resumen y ninguna lectura de mensajes", async () => {
    mocks.client = crearClienteContador({
      listar_conversaciones_resumen: {
        data: [
          {
            id: CONV,
            alumno_id: ALUMNO,
            responsable_id: COACH,
            estado: "ABIERTA",
            created_at: "2026-12-01T10:00:00Z",
            updated_at: "2026-12-08T10:00:00Z",
            ultimo_mensaje_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9",
            ultimo_remitente_id: ALUMNO,
            ultimo_contenido: "¿Mañana entreno?",
            ultimo_leido: false,
            ultimo_requiere_lectura_inicio: false,
            ultimo_created_at: "2026-12-08T10:00:00Z",
            no_leidos: 3,
            total_mensajes: 120,
          },
        ],
        error: null,
      },
    });

    await useChatStore.getState().syncWithSupabase();

    expect(contar("listar_conversaciones_resumen")).toBe(1);
    expect(contar("conversaciones")).toBe(0);
    expect(contar("mensajes")).toBe(0);
    const conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes).toHaveLength(1);
    expect(conv.mensajes[0]!.contenido).toBe("¿Mañana entreno?");
    expect(conv.unreadCount).toBe(3);
    expect(conv.totalMensajes).toBe(120);
  });

  it("GIVEN una conversación del resumen WHEN se abre THEN pide 1 página de mensajes (límite y orden) y luego la anterior", async () => {
    const pagina = (desde: number) =>
      Array.from({ length: MENSAJES_POR_PAGINA }, (_, i) => {
        const n = desde - i;
        return {
          id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(n).padStart(12, "0")}`,
          conversacion_id: CONV,
          remitente_id: n % 2 ? ALUMNO : COACH,
          contenido: `m${n}`,
          leido: true,
          requiere_lectura_inicio: false,
          created_at: new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(),
        };
      });
    useChatStore.setState({
      conversations: {
        [ALUMNO]: {
          id: CONV,
          alumno_id: ALUMNO,
          alumno_nombre: "Alumna",
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
          mensajes: [],
          unreadCount: 0,
        },
      },
    });

    mocks.client = crearClienteContador({ mensajes: { data: pagina(100), error: null } });
    await useChatStore.getState().cargarMensajesConversacion(ALUMNO);
    const [primera] = mocks.client.llamadas as Llamada[];
    expect(contar("mensajes")).toBe(1);
    expect(primera!.filtros).toContain(`eq:conversacion_id,${CONV}`);
    expect(primera!.filtros).toContain(`limit:${MENSAJES_POR_PAGINA}`);
    expect(primera!.filtros.some((f) => f.startsWith("order:created_at"))).toBe(true);
    let conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes).toHaveLength(MENSAJES_POR_PAGINA);
    expect(conv.mensajesCargados).toBe(true);
    expect(conv.hayMensajesAnteriores).toBe(true);
    // Orden cronológico ascendente para la vista.
    expect(conv.mensajes[0]!.contenido).toBe("m71");

    mocks.client = crearClienteContador({ mensajes: { data: pagina(70).slice(0, 5), error: null } });
    await useChatStore.getState().cargarMensajesConversacion(ALUMNO, { anteriores: true });
    const [segunda] = mocks.client.llamadas as Llamada[];
    expect(segunda!.filtros.some((f) => f.startsWith("lt:created_at,"))).toBe(true);
    conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes).toHaveLength(MENSAJES_POR_PAGINA + 5);
    expect(conv.hayMensajesAnteriores).toBe(false);
  });

  it("GIVEN no leídos fuera de la página cargada WHEN el staff abre la conversación THEN se marcan con la RPC y el contador queda en 0", async () => {
    useChatStore.setState({
      conversations: {
        [ALUMNO]: {
          id: CONV,
          alumno_id: ALUMNO,
          alumno_nombre: "Alumna",
          created_at: "2026-12-01T00:00:00Z",
          updated_at: "2026-12-01T00:00:00Z",
          // Solo el último mensaje (del staff) en memoria; los 2 no leídos del alumno son anteriores.
          mensajes: [
            {
              id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
              conversacion_id: CONV,
              remitente_id: COACH,
              remitente_nombre: "Coach",
              remitente_rol: "ENTRENADOR",
              contenido: "ok",
              leido: false,
              created_at: "2026-12-08T10:00:00Z",
              hora: "07:00",
              es_staff: true,
            },
          ],
          unreadCount: 2,
        },
      },
    });
    useChatStore.getState().markAsRead(ALUMNO, "STAFF");
    expect(contar("marcar_mensajes_leidos")).toBe(1);
    expect(useChatStore.getState().conversations[ALUMNO]!.unreadCount).toBe(0);
  });
});

describe("GOZS-1256 · Agenda: lectura acotada al rango visible, una sola vez", () => {
  const CLASE_CRUZA = "22222222-2222-4222-8222-222222222201";
  const CLASE_DENTRO = "22222222-2222-4222-8222-222222222202";
  const CLASE_ANTES = "22222222-2222-4222-8222-222222222203";
  // Semana visible: lunes 23/11 a domingo 29/11 (hora del gimnasio, UTC-3).
  const { desde, hasta } = rangoAgendaDias("2026-11-23", "2026-11-29");

  it("rangoAgendaDias cubre de la medianoche del primer día a la del día siguiente al último (hora del gimnasio)", () => {
    expect(desde.toISOString()).toBe("2026-11-23T03:00:00.000Z");
    expect(hasta.toISOString()).toBe("2026-11-30T03:00:00.000Z");
  });

  it("GIVEN la semana visible WHEN carga THEN clases, reservas y clases_profesores llevan filtro de rango sobre la fecha, 1 vez cada una", async () => {
    mocks.client = crearClienteContador({
      clases: {
        data: [
          // Empieza el domingo 22/11 23:30 y termina el lunes 23/11 00:30: cruza el borde.
          { id: CLASE_CRUZA, actividad: "FUNCIONAL", inicio: "2026-11-23T02:30:00Z", duracion_minutos: 60, capacidad: 10, estado: "PROGRAMADA" },
          { id: CLASE_DENTRO, actividad: "FUNCIONAL", inicio: "2026-11-25T22:00:00Z", duracion_minutos: 60, capacidad: 10, estado: "PROGRAMADA" },
          // Del margen hacia atrás, pero termina antes del rango: no se muestra.
          { id: CLASE_ANTES, actividad: "FUNCIONAL", inicio: "2026-11-22T20:00:00Z", duracion_minutos: 60, capacidad: 10, estado: "PROGRAMADA" },
        ],
        error: null,
      },
      reservas: {
        data: [
          { id: "r1", clase_id: CLASE_CRUZA, alumno_id: "a1", estado: "ANOTADO", created_at: "x", updated_at: "x", perfiles: { nombre_completo: "Ana" } },
          { id: "r2", clase_id: CLASE_ANTES, alumno_id: "a2", estado: "ANOTADO", created_at: "x", updated_at: "x", perfiles: { nombre_completo: "Beto" } },
        ],
        error: null,
      },
    });

    await useClasesStore.getState().cargarAgenda({ desde: desde.toISOString(), hasta: hasta.toISOString() });

    const llamadas = mocks.client.llamadas as Llamada[];
    const clases = llamadas.filter((l) => l.nombre === "clases");
    const reservas = llamadas.filter((l) => l.nombre === "reservas");
    const profes = llamadas.filter((l) => l.nombre === "clases_profesores");
    expect(clases).toHaveLength(1);
    expect(reservas).toHaveLength(1);
    expect(profes).toHaveLength(1);
    expect(clases[0]!.filtros).toContain(`lt:inicio,${hasta.toISOString()}`);
    expect(clases[0]!.filtros.some((f) => f.startsWith("gte:inicio,"))).toBe(true);
    expect(reservas[0]!.filtros).toContain(`lt:clases.inicio,${hasta.toISOString()}`);
    expect(reservas[0]!.filtros.some((f) => f.startsWith("gte:clases.inicio,"))).toBe(true);
    expect(profes[0]!.filtros).toContain(`lt:clases.inicio,${hasta.toISOString()}`);

    const estado = useClasesStore.getState();
    expect(estado.clases.map((c) => c.id).sort()).toEqual([CLASE_CRUZA, CLASE_DENTRO].sort());
    expect(estado.agendaReservas.map((r) => r.id)).toEqual(["r1"]);
    expect(estado.rangoAgenda).toEqual({ desde: desde.toISOString(), hasta: hasta.toISOString() });
  });

  it("GIVEN una clase que empieza antes del rango y termina dentro WHEN se filtra THEN aparece; una que termina antes no", () => {
    expect(claseSolapaRango({ inicio: "2026-11-23T02:30:00Z", duracion_minutos: 60 }, desde, hasta)).toBe(true);
    expect(claseSolapaRango({ inicio: "2026-11-22T20:00:00Z", duracion_minutos: 60 }, desde, hasta)).toBe(false);
    expect(claseSolapaRango({ inicio: "2026-11-30T03:00:00Z", duracion_minutos: 60 }, desde, hasta)).toBe(false);
    expect(claseSolapaRango({ inicio: "2026-11-29T23:00:00Z", duracion_minutos: 120 }, desde, hasta)).toBe(true);
  });

  it("GIVEN la página SSR de la Agenda THEN no pide clases, reservas ni clases_profesores (las lee solo el navegador)", async () => {
    mocks.server = crearClienteContador();
    await StudioAgendaPage();
    const tablas = (mocks.server.llamadas as Llamada[]).map((l) => l.nombre);
    expect(tablas.length).toBeGreaterThan(0);
    expect(tablas).not.toContain("clases");
    expect(tablas).not.toContain("reservas");
    expect(tablas).not.toContain("clases_profesores");
    expect(tablas).not.toContain("clases_fijas");
  });
});

describe("GOZS-1256 · Estancados: 1 RPC agregada, sin paginar registro_series", () => {
  it("GIVEN alumnos con más de 1000 series WHEN se calcula «estancados» THEN 1 llamada RPC y 0 lecturas de registro_series", async () => {
    mocks.client = crearClienteContador({
      obtener_alumnos_estancados: {
        data: [
          { alumno_id: "a-1", dias_sin_pr: 31 },
          { alumno_id: "a-2", dias_sin_pr: 45 },
        ],
        error: null,
      },
    });
    const res = await fetchAlumnosEstancados(mocks.client);
    expect(contar("obtener_alumnos_estancados")).toBe(1);
    expect(contar("registro_series")).toBe(0);
    expect(res).toEqual([
      { alumnoId: "a-2", diasSinPR: 45 },
      { alumnoId: "a-1", diasSinPR: 31 },
    ]);
  });

  it("GIVEN la RPC falla THEN devuelve [] sin inventar datos", async () => {
    mocks.client = crearClienteContador({ obtener_alumnos_estancados: { data: null, error: { message: "x" } } });
    expect(await fetchAlumnosEstancados(mocks.client)).toEqual([]);
  });
});
