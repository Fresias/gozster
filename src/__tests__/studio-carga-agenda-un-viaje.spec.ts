import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Carga de Studio · Agenda en un viaje: identidad que ya validó el servidor, lectura compartida y
// fresca por rango, y grilla escrita antes de que llegue el feedback. Un cliente Supabase simulado
// cuenta cada `from(tabla)` y cada `auth.getUser()`.

const red = vi.hoisted(() => {
  const estado = {
    tablas: [] as string[],
    respuestas: {} as Record<string, unknown[]>,
    getUser: 0,
    // Si está, la lectura de feedback_clase espera a que el test la libere.
    soltarFeedback: null as null | (() => void),
    retenerFeedback: false,
  };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
              const respuesta = { data: estado.respuestas[tabla] ?? [], error: null };
              if (tabla === "feedback_clase" && estado.retenerFeedback) {
                return new Promise<void>((soltar) => {
                  estado.soltarFeedback = soltar;
                }).then(() => respuesta).then(res, rej);
              }
              return Promise.resolve(respuesta).then(res, rej);
            };
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const auth = {
    getUser: async () => {
      estado.getUser++;
      return { data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null };
    },
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc: () => Promise.resolve({ data: [], error: null }),
    auth,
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

import { AGENDA_FRESCURA_MS, useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const ALUMNO = "11111111-1111-4111-8111-111111111101";
const CLASE = "60000000-0000-4000-8000-000000000002";
const RESERVA = "70000000-0000-4000-8000-000000000001";
const SEMANA = { desde: "2026-12-07T03:00:00.000Z", hasta: "2026-12-14T03:00:00.000Z" };
const SIGUIENTE = { desde: "2026-12-14T03:00:00.000Z", hasta: "2026-12-21T03:00:00.000Z" };

const pedidos = (tabla: string) => red.estado.tablas.filter((t) => t === tabla).length;

async function flush(rondas = 12) {
  for (let i = 0; i < rondas; i++) await Promise.resolve();
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // Cada test arranca fuera de la ventana de frescura del anterior.
  vi.setSystemTime(Date.now() + 10 * AGENDA_FRESCURA_MS);
  red.estado.tablas = [];
  red.estado.getUser = 0;
  red.estado.retenerFeedback = false;
  red.estado.soltarFeedback = null;
  red.estado.respuestas = {
    clases: [
      {
        id: CLASE,
        horario_id: null,
        actividad: "FUNCIONAL",
        inicio: "2026-12-09T13:00:00.000Z",
        duracion_minutos: 60,
        capacidad: 10,
        estado: "PROGRAMADA",
        motivo_cancelacion: null,
        created_at: "2026-12-01T00:00:00Z",
        updated_at: "2026-12-01T00:00:00Z",
      },
    ],
    reservas: [
      { id: RESERVA, clase_id: CLASE, alumno_id: ALUMNO, estado: "CONFIRMADO", created_at: "x", updated_at: "x", perfiles: null },
    ],
    feedback_clase: [{ reserva_id: RESERVA, sensacion: 2 }],
  };
  olvidarIdentidadAlumno();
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
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Carga de Studio · Agenda: identidad que ya validó el servidor", () => {
  it("GIVEN el userId del layout publicado WHEN carga la agenda THEN no viaja a Auth y pide las cuatro tablas 1 vez", async () => {
    publicarIdentidadValidada(red.cliente, COACH);

    await useClasesStore.getState().cargarAgenda(SEMANA);

    expect(red.estado.getUser).toBe(0);
    for (const tabla of ["clases", "reservas", "clases_fijas", "clases_profesores"]) {
      expect(pedidos(tabla), tabla).toBe(1);
    }
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([CLASE]);
  });

  it("GIVEN ninguna identidad publicada WHEN carga la agenda THEN pregunta a Auth 1 vez, como antes", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);
    await useClasesStore.getState().cargarAgenda(SIGUIENTE);

    expect(red.estado.getUser).toBe(1);
  });

  it("GIVEN una identidad publicada WHEN la sesión se olvida (logout) THEN la siguiente lectura vuelve a preguntar", async () => {
    publicarIdentidadValidada(red.cliente, COACH);
    olvidarIdentidadAlumno();

    await useClasesStore.getState().cargarAgenda(SEMANA);

    expect(red.estado.getUser).toBe(1);
  });
});

describe("Carga de Studio · Agenda: lectura compartida y fresca por rango", () => {
  it("GIVEN dos pedidos del mismo rango a la vez THEN comparten una sola lectura", async () => {
    const store = useClasesStore.getState();
    await Promise.all([store.cargarAgenda(SEMANA), store.cargarAgenda(SEMANA)]);

    expect(pedidos("clases")).toBe(1);
    expect(pedidos("reservas")).toBe(1);
  });

  it("GIVEN el rango recién leído WHEN se vuelve a pedir dentro de la ventana THEN no hay pedidos; pasada la ventana, se relee", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(pedidos("clases")).toBe(1);

    vi.setSystemTime(Date.now() + AGENDA_FRESCURA_MS - 1_000);
    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(pedidos("clases")).toBe(1);
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([CLASE]);

    vi.setSystemTime(Date.now() + 2_000);
    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(pedidos("clases")).toBe(2);
  });

  it("GIVEN el rango recién leído WHEN se pide otro rango y se vuelve al primero dentro de 30 s THEN usa la caché multi-rango LRU sin repetir queries ni clases_fijas", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);
    await useClasesStore.getState().cargarAgenda(SIGUIENTE);
    expect(pedidos("clases")).toBe(2);
    expect(pedidos("clases_fijas")).toBe(1);

    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(pedidos("clases")).toBe(2);
    expect(pedidos("clases_fijas")).toBe(1);
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([CLASE]);

    // Vencida la ventana de 30 s, el rango vuelve a consultarse.
    vi.setSystemTime(Date.now() + AGENDA_FRESCURA_MS + 1);
    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(pedidos("clases")).toBe(3);
  });

  it("GIVEN el rango recién leído WHEN recarga Realtime (sin rango) o se fuerza THEN se lee siempre", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);

    await useClasesStore.getState().cargarAgenda();
    expect(pedidos("clases")).toBe(2);

    await useClasesStore.getState().cargarAgenda(SEMANA, { forzar: true });
    expect(pedidos("clases")).toBe(3);
  });

  it("GIVEN una lectura que falla WHEN se reintenta el mismo rango enseguida THEN vuelve a pedir", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);
    const fromOriginal = red.cliente.from;
    red.cliente.from = () => {
      throw new Error("sin red");
    };
    await useClasesStore.getState().cargarAgenda(SEMANA, { forzar: true });
    expect(useClasesStore.getState().error).toBe("sin red");
    red.cliente.from = fromOriginal;

    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(pedidos("clases")).toBe(2);
    expect(useClasesStore.getState().error).toBeNull();
  });

  it("GIVEN el store vaciado después de una lectura (otra sesión) WHEN se pide el mismo rango THEN se lee", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);
    useClasesStore.setState({ clases: [], agendaReservas: [], actualizadoAt: null });

    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(pedidos("clases")).toBe(2);
  });
});

describe("Carga de Studio · Agenda: lo que cambió con la sección cerrada se trae al vencer la ventana", () => {
  const relojCompleto = () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(Date.now() + 10 * AGENDA_FRESCURA_MS);
  };

  it("GIVEN la Agenda abierta y la lectura reutilizada WHEN vence la ventana THEN relee 1 vez y no queda sondeando", async () => {
    relojCompleto();
    await useClasesStore.getState().cargarAgenda(SEMANA);
    const cerrar = useClasesStore.getState().subscribeToRealtime();

    vi.setSystemTime(Date.now() + 10_000);
    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(pedidos("clases")).toBe(1);

    await vi.advanceTimersByTimeAsync(AGENDA_FRESCURA_MS - 10_000 - 1);
    expect(pedidos("clases")).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await flush(80);
    expect(pedidos("clases")).toBe(2);

    await vi.advanceTimersByTimeAsync(5 * AGENDA_FRESCURA_MS);
    await flush(80);
    expect(pedidos("clases")).toBe(2);
    cerrar();
  });

  it("GIVEN la lectura reutilizada WHEN la Agenda se cierra antes de vencer THEN no se pide nada", async () => {
    relojCompleto();
    await useClasesStore.getState().cargarAgenda(SEMANA);
    const cerrar = useClasesStore.getState().subscribeToRealtime();
    await useClasesStore.getState().cargarAgenda(SEMANA);
    cerrar();

    await vi.advanceTimersByTimeAsync(2 * AGENDA_FRESCURA_MS);
    await flush(80);
    expect(pedidos("clases")).toBe(1);
  });

  it("GIVEN la lectura reutilizada sin la Agenda a la vista (se señaló desde otra sección) THEN no se programa nada", async () => {
    relojCompleto();
    await useClasesStore.getState().cargarAgenda(SEMANA);
    await useClasesStore.getState().cargarAgenda(SEMANA);

    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(2 * AGENDA_FRESCURA_MS);
    expect(pedidos("clases")).toBe(1);
  });

  it("GIVEN la lectura reutilizada WHEN el coach pasa a otro rango antes de vencer THEN al vencer no se relee el rango anterior", async () => {
    relojCompleto();
    await useClasesStore.getState().cargarAgenda(SEMANA);
    const cerrar = useClasesStore.getState().subscribeToRealtime();
    await useClasesStore.getState().cargarAgenda(SEMANA);
    await useClasesStore.getState().cargarAgenda(SIGUIENTE);
    expect(pedidos("clases")).toBe(2);

    await vi.advanceTimersByTimeAsync(2 * AGENDA_FRESCURA_MS);
    await flush(80);
    expect(pedidos("clases")).toBe(2);
    cerrar();
  });
});

describe("Carga de Studio · Agenda: la grilla no espera al feedback", () => {
  it("GIVEN el feedback todavía en viaje THEN clases y reservas ya están en el store y `cargando` es false; el feedback se suma al llegar", async () => {
    red.estado.retenerFeedback = true;

    const carga = useClasesStore.getState().cargarAgenda(SEMANA);
    await flush();

    expect(red.estado.soltarFeedback).not.toBeNull();
    let s = useClasesStore.getState();
    expect(s.clases.map((c) => c.id)).toEqual([CLASE]);
    expect(s.agendaReservas.map((r) => r.id)).toEqual([RESERVA]);
    expect(s.cargando).toBe(false);
    expect(s.feedbacksPorReserva).toEqual({});

    red.estado.soltarFeedback!();
    await carga;

    s = useClasesStore.getState();
    expect(s.feedbacksPorReserva).toEqual({ [RESERVA]: 2 });
    expect(pedidos("feedback_clase")).toBe(1);
  });

  it("GIVEN un feedback que llegó por Realtime durante la lectura THEN no se pierde al completar", async () => {
    red.estado.retenerFeedback = true;
    const OTRA = "70000000-0000-4000-8000-000000000009";

    const carga = useClasesStore.getState().cargarAgenda(SEMANA);
    await flush();
    useClasesStore.setState((st) => ({ feedbacksPorReserva: { ...st.feedbacksPorReserva, [OTRA]: 4 } }));
    red.estado.soltarFeedback!();
    await carga;

    expect(useClasesStore.getState().feedbacksPorReserva).toEqual({ [OTRA]: 4, [RESERVA]: 2 });
  });
});
