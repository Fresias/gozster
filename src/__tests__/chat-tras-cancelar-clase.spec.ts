import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * OPT-11 (e3) (GOZS-1646): cancelar o reactivar una clase ya no baja la bandeja entera del chat
 * cuando el canal de Realtime del chat está suscripto y la conversación de cada alumno ya está en el
 * store: el aviso llega por ahí. Si falta el canal o alguna conversación, se sincroniza como antes.
 */

const COACH = "00000000-0000-4000-8000-00000000c646";
const ALU = "00000000-0000-4000-8000-00000000a646";
const CONV = "00000000-0000-4000-8000-00000000d646";
const CLASE = "00000000-0000-4000-8000-00000000e646";

const mocks = vi.hoisted(() => ({ cliente: null as any }));
vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => mocks.cliente,
  obtenerSupabase: async () => mocks.cliente,
  clienteNavegadorSiCargado: () => mocks.cliente,
  obtenerClienteNavegador: async () => mocks.cliente,
}));

import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { useChatStore } from "@/store/use-chat-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

function crearCliente() {
  const canal: any = {
    on: () => canal,
    subscribe: (cb?: (estado: string) => void) => {
      cb?.("SUBSCRIBED");
      return canal;
    },
  };
  return {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: COACH } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
    },
    rpc: vi.fn(async (nombre: string) =>
      nombre === "reactivar_clase"
        ? { data: { ...claseBase(), estado: "PROGRAMADA" }, error: null }
        : { data: { ok: true }, error: null },
    ),
    channel: vi.fn(() => canal),
    removeChannel: vi.fn(),
  };
}

const claseBase = () => ({
  id: CLASE,
  actividad: "FUNCIONAL",
  inicio: new Date(Date.now() + 86_400_000).toISOString(),
  duracion_minutos: 60,
  capacidad: 10,
  estado: "PROGRAMADA",
  motivo_cancelacion: null,
});

let sync: ReturnType<typeof vi.fn>;
let quitarCanal: (() => void) | null = null;

async function abrirCanalChat() {
  vi.useFakeTimers();
  quitarCanal = useChatStore.getState().subscribeToRealtime();
  await vi.advanceTimersByTimeAsync(3_000);
  vi.useRealTimers();
}

function conConversacion(conocida: boolean) {
  useChatStore.setState({
    conversations: conocida ? ({ [ALU]: { id: CONV, mensajes: [], unreadCount: 0 } } as any) : {},
    syncWithSupabase: sync as any,
  });
}

beforeEach(() => {
  mocks.cliente = crearCliente();
  olvidarIdentidadAlumno();
  sync = vi.fn(async () => {});
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState({
    clases: [claseBase()] as any,
    agendaReservas: [{ id: "r1", clase_id: CLASE, alumno_id: ALU, estado: "ANOTADO" }] as any,
  });
});

afterEach(() => {
  quitarCanal?.();
  quitarCanal = null;
});

describe("OPT-11 (e3) · chat tras cancelar o reactivar una clase", () => {
  it("con Realtime del chat activo y la conversación conocida, cancelar no baja la bandeja", async () => {
    await abrirCanalChat();
    conConversacion(true);
    expect(await useClasesStore.getState().cancelarClase(CLASE, "lluvia")).toBe(true);
    expect(mocks.cliente.rpc).toHaveBeenCalledWith("cancelar_clase_con_aviso", expect.anything());
    expect(sync).not.toHaveBeenCalled();
  });

  it("sin Realtime del chat, cancelar sincroniza la bandeja como antes", async () => {
    conConversacion(true);
    expect(await useClasesStore.getState().cancelarClase(CLASE, "lluvia")).toBe(true);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("con Realtime activo pero una conversación nueva, cancelar sincroniza (Realtime la ignoraría)", async () => {
    await abrirCanalChat();
    conConversacion(false);
    expect(await useClasesStore.getState().cancelarClase(CLASE, "lluvia")).toBe(true);
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("al cerrar el canal deja de contar como activo", async () => {
    await abrirCanalChat();
    quitarCanal?.();
    quitarCanal = null;
    conConversacion(true);
    await useClasesStore.getState().cancelarClase(CLASE, "lluvia");
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("reactivar con Realtime activo y conversación conocida tampoco baja la bandeja", async () => {
    await abrirCanalChat();
    conConversacion(true);
    useClasesStore.setState({ clases: [{ ...claseBase(), estado: "CANCELADA" }] as any });
    expect(await useClasesStore.getState().reactivarClase(CLASE)).toBe(true);
    expect(sync).not.toHaveBeenCalled();
  });
});
