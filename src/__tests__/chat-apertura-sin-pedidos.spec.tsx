import * as React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1659 (OPT-04): abrir el chat de Studio no pide staff, enviar es un solo viaje, la bandeja con
// la versión vigente no se vuelve a bajar y una vista previa cortada no pisa el mensaje completo.

const red = vi.hoisted(() => {
  const estado = {
    pedidos: [] as string[],
    respuestas: {} as Record<string, unknown>,
    respuestasRpc: {} as Record<string, unknown>,
    getUser: 0,
  };
  const builder = (tabla: string) => {
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: estado.respuestas[tabla] ?? [], error: null }).then(res, rej);
          }
          return (..._args: unknown[]) => {
            if (prop === "insert") estado.pedidos.push(`POST:${tabla}`);
            if (prop === "select" && !estado.pedidos.at(-1)?.startsWith(`POST:${tabla}`)) {
              estado.pedidos.push(`GET:${tabla}`);
            }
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
      estado.pedidos.push(`rpc:${nombre}`);
      return Promise.resolve({ data: estado.respuestasRpc[nombre] ?? null, error: null });
    },
    auth: {
      getUser: async () => {
        estado.getUser++;
        estado.pedidos.push("GET:/auth/v1/user");
        return { data: { user: { id: "22222222-2222-4222-8222-22222222c0ac" } }, error: null };
      },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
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
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => red.cliente,
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

// SSR / React 19: los hooks Zustand se resuelven vía getState() (AGENTS.md).
vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState()),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});
vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState()),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});
vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState()),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

import { ChatFab } from "@/components/coach/chat-fab";
import { useChatStore, type ChatConversation, type ChatMessage } from "@/store/use-chat-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import { setStorageUser } from "@/lib/user-storage";
import { publicarIdentidadValidada, olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { precargarSupabaseDiferido } from "@/__tests__/helpers/supabase-diferido";
import { render } from "@/test-utils/no-demo-literals";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Perfil } from "@/types/database.types";

const COACH = "22222222-2222-4222-8222-22222222c0ac";
const OTRA = "22222222-2222-4222-8222-22222222c0a2";
const RETIRADA = "22222222-2222-4222-8222-22222222c0bb";
const ALUMNO = "11111111-1111-4111-8111-111111111659";
const CONV = "33333333-3333-4333-8333-333333331659";
const LARGO = "Rutina completa: ".padEnd(900, "x");

function mensaje(over: Partial<ChatMessage>): ChatMessage {
  return {
    id: "44444444-4444-4444-8444-444444441659",
    conversacion_id: CONV,
    remitente_id: ALUMNO,
    remitente_nombre: "Alumna Prueba",
    remitente_rol: "ALUMNO",
    contenido: LARGO,
    leido: false,
    created_at: "2026-12-18T10:00:00.000Z",
    hora: "10:00",
    es_staff: false,
    estado_envio: "enviado",
    ...over,
  };
}

function conversacion(over: Partial<ChatConversation> = {}): ChatConversation {
  return {
    id: CONV,
    alumno_id: ALUMNO,
    alumno_nombre: "Alumna Prueba",
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-18T10:00:00.000Z",
    mensajes: [mensaje({})],
    unreadCount: 1,
    estado: "ABIERTA",
    mensajesCargados: true,
    hayMasMensajes: false,
    cursorAnteriores: null,
    noLeidosSinCargar: 0,
    ...over,
  };
}

function filaBandeja(over: Record<string, unknown> = {}) {
  return {
    id: CONV,
    alumno_id: ALUMNO,
    responsable_id: COACH,
    estado: "ABIERTA",
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-18T10:00:00.000Z",
    ultimo_mensaje_id: mensaje({}).id,
    ultimo_remitente_id: ALUMNO,
    ultimo_contenido: LARGO.slice(0, 280),
    ultimo_truncado: true,
    ultimo_leido: true,
    ultimo_requiere_lectura_inicio: false,
    ultimo_created_at: mensaje({}).created_at,
    no_leidos: 0,
    ...over,
  };
}

const alumno = { id: ALUMNO, nombre_completo: "Alumna Prueba", rol: "ALUMNO" } as Perfil;

beforeAll(async () => {
  await precargarSupabaseDiferido();
});

beforeEach(() => {
  red.estado.pedidos = [];
  red.estado.respuestas = {};
  red.estado.respuestasRpc = {};
  red.estado.getUser = 0;
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useChatStore.setState({
    conversations: {},
    staffCoaches: [],
    staffBaja: [],
    versionBandeja: null,
    siguienteBandeja: null,
    noLeidosFueraDePagina: 0,
    chatSyncError: null,
  });
  // Lo que `sync_studio` dejó en memoria al arrancar: staff activo con rol y el usuario.
  useRestoDatasetStudio.setState({
    resto: {
      currentUserId: COACH,
      entrenadoresStaff: [
        { id: COACH, nombre_completo: "Coach Uno", rol: "ENTRENADOR" },
        { id: OTRA, nombre_completo: "Admin Dos", rol: "ADMIN" },
      ],
    } as unknown as LiveSupabaseDataset,
  });
});

afterEach(() => {
  useRestoDatasetStudio.setState({ resto: null });
  setStorageUser(null);
  olvidarIdentidadAlumno();
  vi.restoreAllMocks();
});

describe("GOZS-1659 · OPT-04: chat de Studio sin viajes extra", () => {
  it("abrir el chat tres veces no pide staff (ni la ruta ni perfiles) y usa el rol del arranque", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (let i = 0; i < 3; i++) await useChatStore.getState().loadStaffCoaches();
    vi.unstubAllGlobals();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(red.estado.pedidos).toEqual([]);
    const { staffCoaches, activeCoachSender } = useChatStore.getState();
    expect(staffCoaches.map((c) => [c.id, c.rol])).toEqual([
      [COACH, "ENTRENADOR"],
      [OTRA, "ADMIN"],
    ]);
    expect(activeCoachSender.id).toBe(COACH);
  });

  it("sin staff del arranque usa la ruta de respaldo una sola vez", async () => {
    useRestoDatasetStudio.setState({ resto: null });
    const ruta = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ entrenadores: [{ id: COACH, nombre_completo: "Coach Uno", rol: "ENTRENADOR" }] }),
    });
    vi.stubGlobal("fetch", ruta);
    publicarIdentidadValidada(red.cliente, COACH);
    await useChatStore.getState().loadStaffCoaches();
    await useChatStore.getState().loadStaffCoaches();
    vi.unstubAllGlobals();
    expect(ruta).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().staffCoaches.map((c) => c.id)).toEqual([COACH]);
  });

  it("enviar un mensaje con la identidad ya validada es 1 POST a mensajes y ningún GET /auth/v1/user", async () => {
    setStorageUser(COACH);
    useChatStore.setState({ conversations: { [ALUMNO]: conversacion() } });
    red.estado.respuestas.mensajes = {
      id: "55555555-5555-4555-8555-555555551659",
      conversacion_id: CONV,
      remitente_id: COACH,
      contenido: "Bien ahí",
      leido: false,
      requiere_lectura_inicio: false,
      created_at: "2026-12-18T11:00:00.000Z",
    };
    useChatStore.getState().sendMessage({
      alumnoId: ALUMNO,
      remitente: { id: COACH, nombre: "Coach Uno", rol: "ENTRENADOR", esStaff: true },
      contenido: "Bien ahí",
    });
    await vi.waitFor(() => expect(red.estado.pedidos).toContain("POST:mensajes"));
    await vi.waitFor(() =>
      expect(useChatStore.getState().conversations[ALUMNO]!.mensajes.at(-1)?.estado_envio).toBe("enviado"),
    );
    expect(red.estado.pedidos).toEqual(["POST:mensajes"]);
    expect(red.estado.getUser).toBe(0);
  });

  it("con la versión vigente, recargar, abrir y reconectar no bajan la bandeja", async () => {
    red.estado.respuestasRpc.bandeja_chat = {
      version: "v1",
      total: 1,
      no_leidos_total: 0,
      siguiente: null,
      conversaciones: [filaBandeja({ ultimo_truncado: false, ultimo_contenido: "hola" })],
      staff_baja: [],
    };
    await useChatStore.getState().syncWithSupabase();
    expect(useChatStore.getState().versionBandeja).toBe("v1");

    red.estado.respuestasRpc.bandeja_chat = { version: "v1", sin_cambios: true };
    const antes = useChatStore.getState().conversations;
    for (let i = 0; i < 3; i++) await useChatStore.getState().syncWithSupabase();
    expect(red.estado.pedidos).toEqual(["rpc:bandeja_chat", "rpc:bandeja_chat", "rpc:bandeja_chat", "rpc:bandeja_chat"]);
    // Sin cambios: el store no se toca.
    expect(useChatStore.getState().conversations).toBe(antes);
  });

  it("una vista previa truncada no pisa el mensaje completo ya cargado", async () => {
    useChatStore.setState({ conversations: { [ALUMNO]: conversacion() }, versionBandeja: "v0" });
    red.estado.respuestasRpc.bandeja_chat = {
      version: "v2",
      total: 1,
      no_leidos_total: 0,
      siguiente: null,
      conversaciones: [filaBandeja()],
      staff_baja: [],
    };
    await useChatStore.getState().syncWithSupabase();

    const conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes).toHaveLength(1);
    expect(conv.mensajes[0]!.contenido).toHaveLength(900);
    // La lectura sí se actualiza.
    expect(conv.mensajes[0]!.leido).toBe(true);
    // Sin pedir la página: el mensaje ya estaba entero.
    expect(red.estado.pedidos).toEqual(["rpc:bandeja_chat"]);

    const { container } = render(<ChatFab alumno={alumno} isOpen onToggle={vi.fn()} isLiveMode />);
    expect(container.textContent).toContain(LARGO);
  });

  it("los mensajes viejos de una entrenadora dada de baja conservan su nombre", async () => {
    red.estado.respuestasRpc.bandeja_chat = {
      version: "v3",
      total: 1,
      no_leidos_total: 0,
      siguiente: null,
      conversaciones: [
        filaBandeja({
          ultimo_remitente_id: RETIRADA,
          ultimo_contenido: "Nos vemos el lunes",
          ultimo_truncado: false,
        }),
      ],
      staff_baja: [{ id: RETIRADA, nombre_completo: "Coach Retirada", rol: "ENTRENADOR" }],
    };
    await useChatStore.getState().loadStaffCoaches();
    await useChatStore.getState().syncWithSupabase();
    const conv = useChatStore.getState().conversations[ALUMNO]!;
    expect(conv.mensajes[0]!.remitente_nombre).toBe("Coach Retirada");
    // No aparece para elegir (transferir o escribir como).
    expect(useChatStore.getState().staffCoaches.map((c) => c.id)).not.toContain(RETIRADA);
  });

  it("con más páginas, la bandeja ofrece «Ver más conversaciones» y el globo suma los no leídos de afuera", async () => {
    red.estado.respuestasRpc.bandeja_chat = {
      version: "v4",
      total: 45,
      no_leidos_total: 7,
      siguiente: { con_no_leidos: false, updated_at: "2026-12-01T00:00:00.000Z", id: CONV },
      conversaciones: [filaBandeja({ no_leidos: 3, ultimo_truncado: false, ultimo_contenido: "hola" })],
      staff_baja: [],
    };
    await useChatStore.getState().syncWithSupabase();
    expect(useChatStore.getState().noLeidosFueraDePagina).toBe(4);

    const { getByTestId } = render(<ChatFab alumno={null} isOpen onToggle={vi.fn()} isLiveMode />);
    expect(getByTestId("chat-inbox-ver-mas").textContent).toContain("Ver más conversaciones");
    expect(getByTestId("chat-inbox-unread-count-badge").textContent).toContain("7");

    red.estado.respuestasRpc.bandeja_chat = {
      version: "v4",
      total: 45,
      no_leidos_total: 7,
      siguiente: null,
      conversaciones: [],
      staff_baja: [],
    };
    await useChatStore.getState().cargarMasConversaciones();
    expect(useChatStore.getState().siguienteBandeja).toBeNull();
    expect(useChatStore.getState().versionBandeja).toBe("v4");
  });

  describe("globo de no leídos con la bandeja paginada (CHANGES_REQUESTED 1/2)", () => {
    const OTRO_ALUMNO = "11111111-1111-4111-8111-111111112659";
    const OTRA_CONV = "33333333-3333-4333-8333-333333332659";
    const globo = () => {
      const { queryByTestId } = render(<ChatFab alumno={null} isOpen onToggle={vi.fn()} isLiveMode />);
      return queryByTestId("chat-inbox-unread-count-badge")?.textContent ?? null;
    };

    it("una conversación leída en otro lado que no vuelve en la página deja de contar", async () => {
      // Snapshot previo: X con 2 no leídos (p. ej. de la bandeja completa anterior al deploy).
      useChatStore.setState({
        conversations: {
          [OTRO_ALUMNO]: conversacion({
            id: OTRA_CONV,
            alumno_id: OTRO_ALUMNO,
            mensajesCargados: false,
            mensajes: [],
            unreadCount: 2,
            noLeidosSinCargar: 2,
          }),
        },
        versionBandeja: "v-vieja",
      });
      expect(globo()).toContain("2");

      red.estado.respuestasRpc.bandeja_chat = {
        version: "v-nueva",
        total: 31,
        no_leidos_total: 0,
        siguiente: { con_no_leidos: false, updated_at: "2026-12-01T00:00:00.000Z", id: CONV },
        conversaciones: [filaBandeja({ no_leidos: 0, ultimo_truncado: false, ultimo_contenido: "hola" })],
        staff_baja: [],
      };
      await useChatStore.getState().syncWithSupabase();

      expect(useChatStore.getState().conversations[OTRO_ALUMNO]!.unreadCount).toBe(0);
      expect(globo()).toBeNull();
    });

    it("una recarga después de «Ver más» no cuenta dos veces los no leídos de la página 2", async () => {
      const pagina1 = {
        version: "v1",
        total: 45,
        no_leidos_total: 5,
        siguiente: { con_no_leidos: true, updated_at: "2026-12-01T00:00:00.000Z", id: CONV },
        conversaciones: [filaBandeja({ no_leidos: 3, ultimo_truncado: false, ultimo_contenido: "hola" })],
        staff_baja: [],
      };
      red.estado.respuestasRpc.bandeja_chat = pagina1;
      await useChatStore.getState().syncWithSupabase();
      expect(globo()).toContain("5 sin leer");

      red.estado.respuestasRpc.bandeja_chat = {
        ...pagina1,
        siguiente: null,
        conversaciones: [
          filaBandeja({
            id: OTRA_CONV,
            alumno_id: OTRO_ALUMNO,
            no_leidos: 2,
            ultimo_remitente_id: OTRO_ALUMNO,
            ultimo_truncado: false,
            ultimo_contenido: "¿mañana hay clase?",
          }),
        ],
      };
      await useChatStore.getState().cargarMasConversaciones();
      expect(globo()).toContain("5 sin leer");

      // Llega un mensaje nuevo: cambia la versión y la recarga trae solo la página 1.
      red.estado.respuestasRpc.bandeja_chat = { ...pagina1, version: "v2" };
      await useChatStore.getState().syncWithSupabase();
      expect(globo()).toContain("5 sin leer");
      expect(globo()).not.toContain("7");
    });
  });
});
