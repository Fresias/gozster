import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * OPT-18 (GOZS-1660): en el Studio, un evento de Realtime invalida solo los rangos de la caché de
 * agenda que contienen la clase afectada, y la recarga por una reserva de una clase que no está en
 * memoria pide `obtener_agenda_rango` con el rango visible (no lecturas sin rango).
 */

const red = vi.hoisted(() => {
  const estado = {
    pedidos: [] as Array<{ nombre: string; args?: unknown }>,
    respuestas: {} as Record<string, unknown[]>,
    bindings: [] as Array<{ table: string; cb: (payload: unknown) => void }>,
  };
  const builder = (tabla: string) => {
    estado.pedidos.push({ nombre: tabla });
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
              Promise.resolve({ data: estado.respuestas[tabla] ?? [], error: null }).then(res, rej);
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: (fn: string, args?: unknown) => {
      estado.pedidos.push({ nombre: `rpc:${fn}`, args });
      if (fn !== "obtener_agenda_rango") return Promise.resolve({ data: [], error: null });
      return Promise.resolve({
        data: { clases: estado.respuestas.clases ?? [], reservas: [], profesores: [], feedbacks: [] },
        error: null,
      });
    },
    auth: {
      getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    channel: () => {
      const ch: any = {
        on: (_t: string, cfg: { table: string }, cb: (payload: unknown) => void) => {
          estado.bindings.push({ table: cfg.table, cb });
          return ch;
        },
        subscribe: () => ch,
      };
      return ch;
    },
    removeChannel: () => Promise.resolve(),
  };
  return { estado, cliente };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente, createClient: () => red.cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente }));

import {
  abrirRealtimeDiferido,
  desinstalarIdleManual,
  instalarIdleManual,
  precargarSupabaseDiferido,
} from "@/__tests__/helpers/supabase-diferido";
import {
  AGENDA_FRESCURA_MS,
  CLASES_REALTIME_AGRUPAR_MS,
  resetCachesClasesStore,
  useClasesStore,
} from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const CLASE_A = "60000000-0000-4000-8000-00000000000a";
const RANGO_A = { desde: "2026-12-07T03:00:00.000Z", hasta: "2026-12-14T03:00:00.000Z" };
const RANGO_B = { desde: "2026-12-14T03:00:00.000Z", hasta: "2026-12-21T03:00:00.000Z" };
const claseA = {
  id: CLASE_A,
  horario_id: null,
  actividad: "FUNCIONAL",
  inicio: "2026-12-09T13:00:00.000Z",
  duracion_minutos: 60,
  capacidad: 10,
  estado: "PROGRAMADA",
  motivo_cancelacion: null,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
};

const agendaPedidas = () => red.estado.pedidos.filter((p) => p.nombre === "rpc:obtener_agenda_rango");
const handler = (tabla: string) => {
  const b = red.estado.bindings.find((x) => x.table === tabla);
  if (!b) throw new Error(`sin handler de ${tabla}`);
  return b.cb;
};

async function suscribirStudio() {
  const off = useClasesStore.getState().subscribeToRealtime();
  await abrirRealtimeDiferido();
  return off;
}

beforeAll(async () => {
  await precargarSupabaseDiferido();
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(Date.now() + 10 * AGENDA_FRESCURA_MS);
  instalarIdleManual();
  red.estado.pedidos = [];
  red.estado.bindings = [];
  red.estado.respuestas = { clases: [claseA] };
  resetCachesClasesStore();
  olvidarIdentidadAlumno();
  publicarIdentidadValidada(red.cliente, COACH);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState({
    clases: [],
    agendaReservas: [],
    profesoresPorClase: {},
    feedbacksPorReserva: {},
    rangoAgenda: null,
    actualizadoAt: null,
    cargando: false,
    error: null,
  });
  // Dos rangos en caché: A (con la clase) y B (el visible).
  await useClasesStore.getState().cargarAgenda(RANGO_A);
  await useClasesStore.getState().cargarAgenda(RANGO_B);
  expect(agendaPedidas()).toHaveLength(2);
  red.estado.pedidos = [];
});

afterEach(() => {
  desinstalarIdleManual();
  vi.useRealTimers();
});

describe("OPT-18 · Agenda del Studio: Realtime invalida por rango", () => {
  it("GIVEN los rangos A y B en caché WHEN llega un UPDATE de una clase de A THEN B sigue en caché y A se vuelve a pedir", async () => {
    const off = await suscribirStudio();
    handler("clases")({ eventType: "UPDATE", new: { ...claseA, capacidad: 12 }, old: { id: CLASE_A } });
    await vi.advanceTimersByTimeAsync(CLASES_REALTIME_AGRUPAR_MS);

    await useClasesStore.getState().cargarAgenda(RANGO_B);
    expect(agendaPedidas()).toHaveLength(0);

    await useClasesStore.getState().cargarAgenda(RANGO_A);
    expect(agendaPedidas()).toHaveLength(1);
    off();
  });

  it("GIVEN los rangos A y B en caché WHEN cambia una reserva de una clase de A THEN B sigue en caché", async () => {
    useClasesStore.setState({ clases: [claseA as any] });
    const off = await suscribirStudio();
    handler("reservas")({
      eventType: "UPDATE",
      new: { id: "r-1", clase_id: CLASE_A, alumno_id: "a-1", estado: "CANCELADO" },
      old: { id: "r-1" },
    });

    await useClasesStore.getState().cargarAgenda(RANGO_B);
    expect(agendaPedidas()).toHaveLength(0);
    await useClasesStore.getState().cargarAgenda(RANGO_A);
    expect(agendaPedidas()).toHaveLength(1);
    off();
  });

  it("GIVEN una reserva de una clase que no está en memoria THEN recarga con obtener_agenda_rango del rango visible, sin lecturas sin rango", async () => {
    useClasesStore.setState({ clases: [] });
    const off = await suscribirStudio();
    handler("reservas")({
      eventType: "INSERT",
      new: { id: "r-2", clase_id: "60000000-0000-4000-8000-0000000000ff", alumno_id: "a-1", estado: "CONFIRMADO" },
      old: {},
    });
    await vi.advanceTimersByTimeAsync(0);
    for (let i = 0; i < 20; i++) await Promise.resolve();

    const agenda = agendaPedidas();
    expect(agenda).toHaveLength(1);
    expect(agenda[0]!.args).toMatchObject({ p_hasta: RANGO_B.hasta });
    expect(red.estado.pedidos.map((p) => p.nombre)).not.toContain("clases");
    expect(red.estado.pedidos.map((p) => p.nombre)).not.toContain("reservas");
    off();
  });
});
