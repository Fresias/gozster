import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1407 · Tanda 3 (base de datos): la Agenda se arma con 1 llamada a `obtener_agenda_rango`
// (más `clases_fijas` una vez por sesión), el dataset del layout con 1 llamada a
// `obtener_dataset_studio`, y si el prefetch de N+1 al que se sumó la navegación falla,
// `cargarAgenda` reintenta. Un cliente Supabase simulado cuenta cada `from(tabla)` y cada `rpc()`.

const red = vi.hoisted(() => {
  const estado = {
    tablas: [] as string[],
    rpcs: [] as Array<{ fn: string; args: unknown }>,
    clases: [] as unknown[],
    reservas: [] as unknown[],
    profesores: [] as unknown[],
    feedbacks: [] as unknown[],
    // La próxima lectura de la agenda (por tabla o por RPC) responde con error.
    fallarAgenda: false,
    // Si está, la lectura de la agenda espera a que el test la libere.
    retenerAgenda: false,
    soltarAgenda: null as null | (() => void),
  };
  const ERROR = { message: "fallo de red", code: "08006" };
  const leerAgenda = <T,>(armar: () => T) => {
    const responder = () => {
      if (estado.fallarAgenda) {
        estado.fallarAgenda = false;
        return { data: null, error: ERROR };
      }
      return { data: armar(), error: null };
    };
    if (!estado.retenerAgenda) return Promise.resolve(responder());
    return new Promise<void>((soltar) => {
      estado.soltarAgenda = soltar;
    }).then(responder);
  };
  const filasDe = (tabla: string): unknown[] => {
    if (tabla === "reservas") {
      return (estado.reservas as any[]).map((r) => ({ ...r }));
    }
    if (tabla === "clases_profesores") {
      return (estado.profesores as any[]).map((p) => ({
        clase_id: p.clase_id,
        profesor_id: p.profesor_id,
        perfiles: p.nombre_completo ? { nombre_completo: p.nombre_completo } : null,
      }));
    }
    if (tabla === "feedback_clase") return estado.feedbacks;
    return [];
  };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
              if (tabla === "clases") return leerAgenda(() => estado.clases).then(res, rej);
              return Promise.resolve({ data: filasDe(tabla), error: null }).then(res, rej);
            };
          }
          return () => b;
        },
      },
    );
    return b;
  };
  const rpc = (fn: string, args?: unknown) => {
    estado.rpcs.push({ fn, args });
    if (fn === "obtener_agenda_rango") {
      return leerAgenda(() => ({
        clases: estado.clases,
        reservas: estado.reservas,
        profesores: estado.profesores,
        feedbacks: estado.feedbacks,
      }));
    }
    return Promise.resolve({ data: [], error: null });
  };
  const auth = {
    getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }),
  };
  const cliente = {
    from: (tabla: string) => builder(tabla),
    rpc,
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
import { inicioMinimoConsultaAgenda } from "@/lib/clases";
import { fetchLiveDatasetFromSupabase } from "@/services/alumnos-service";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const ALUMNO = "11111111-1111-4111-8111-111111111101";
const PROFE = "22222222-2222-4222-8222-222222222201";
const CLASE_N = "60000000-0000-4000-8000-000000000001";
const CLASE_N1 = "60000000-0000-4000-8000-000000000002";
const RESERVA = "70000000-0000-4000-8000-000000000001";
const SEMANA = { desde: "2026-12-07T03:00:00.000Z", hasta: "2026-12-14T03:00:00.000Z" };
const SIGUIENTE = { desde: "2026-12-14T03:00:00.000Z", hasta: "2026-12-21T03:00:00.000Z" };

const clase = (id: string, inicio: string) => ({
  id,
  horario_id: null,
  actividad: "FUNCIONAL",
  inicio,
  duracion_minutos: 60,
  capacidad: 1,
  estado: "PROGRAMADA",
  motivo_cancelacion: null,
  nota: null,
  created_at: "2026-12-01T00:00:00+00:00",
  updated_at: "2026-12-01T00:00:00+00:00",
});

const pedidos = (tabla: string) => red.estado.tablas.filter((t) => t === tabla).length;
const llamadas = (fn: string) => red.estado.rpcs.filter((r) => r.fn === fn).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 10 * AGENDA_FRESCURA_MS);
  Object.assign(red.estado, {
    tablas: [],
    rpcs: [],
    clases: [clase(CLASE_N, "2026-12-09T13:00:00+00:00")],
    reservas: [
      {
        id: RESERVA,
        clase_id: CLASE_N,
        alumno_id: ALUMNO,
        estado: "ANOTADO",
        created_at: "2026-12-02T00:00:00+00:00",
        updated_at: "2026-12-02T00:00:00+00:00",
        perfiles: { nombre_completo: "Ana Pérez" },
      },
    ],
    profesores: [{ clase_id: CLASE_N, profesor_id: PROFE, nombre_completo: "Profe Uno" }],
    feedbacks: [{ reserva_id: RESERVA, sensacion: 3 }],
    fallarAgenda: false,
    retenerAgenda: false,
    soltarAgenda: null,
  });
  olvidarIdentidadAlumno();
  publicarIdentidadValidada(red.cliente, COACH);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState({
    clases: [],
    agendaReservas: [],
    profesoresPorClase: {},
    feedbacksPorReserva: {},
    sinCupo: [],
    rangoAgenda: null,
    actualizadoAt: null,
    cargando: false,
    error: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GOZS-1407 · Agenda en un solo viaje", () => {
  it("GIVEN clases, reservas, profesores y feedbacks en la semana WHEN abre la Agenda THEN 1 llamada a rpc/obtener_agenda_rango y clases_fijas 1 vez", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);

    expect(llamadas("obtener_agenda_rango")).toBe(1);
    expect(red.estado.rpcs.find((r) => r.fn === "obtener_agenda_rango")?.args).toEqual({
      p_desde: inicioMinimoConsultaAgenda(SEMANA),
      p_hasta: SEMANA.hasta,
    });
    for (const tabla of ["clases", "reservas", "clases_profesores", "feedback_clase"]) {
      expect(pedidos(tabla), tabla).toBe(0);
    }
    expect(pedidos("clases_fijas")).toBe(1);

    // Mismo resultado que develop: grilla, nombre del alumno, profesores, cupo y feedback.
    const s = useClasesStore.getState();
    expect(s.clases.map((c) => c.id)).toEqual([CLASE_N]);
    expect(s.agendaReservas).toEqual([
      {
        id: RESERVA,
        clase_id: CLASE_N,
        alumno_id: ALUMNO,
        estado: "ANOTADO",
        created_at: "2026-12-02T00:00:00+00:00",
        updated_at: "2026-12-02T00:00:00+00:00",
        alumno_nombre: "Ana Pérez",
      },
    ]);
    expect(s.profesoresPorClase).toEqual({ [CLASE_N]: [{ id: PROFE, nombre_completo: "Profe Uno" }] });
    expect(s.sinCupo).toEqual([CLASE_N]);
    expect(s.feedbacksPorReserva).toEqual({ [RESERVA]: 3 });
    expect(s.cargando).toBe(false);

    // Otra semana: otra llamada a la RPC, clases_fijas no se repite.
    await useClasesStore.getState().cargarAgenda(SIGUIENTE);
    expect(llamadas("obtener_agenda_rango")).toBe(2);
    expect(pedidos("clases_fijas")).toBe(1);
  });

  it("GIVEN un feedback que llegó por Realtime durante la lectura THEN no se pierde al escribir la grilla", async () => {
    const OTRA = "70000000-0000-4000-8000-000000000009";
    red.estado.retenerAgenda = true;
    const carga = useClasesStore.getState().cargarAgenda(SEMANA);
    await vi.waitFor(() => expect(red.estado.soltarAgenda).not.toBeNull());
    useClasesStore.setState((st) => ({ feedbacksPorReserva: { ...st.feedbacksPorReserva, [OTRA]: 4 } }));
    red.estado.soltarAgenda!();
    await carga;

    expect(useClasesStore.getState().feedbacksPorReserva).toEqual({ [OTRA]: 4, [RESERVA]: 3 });
  });
});

describe("GOZS-1407 · Reintento si falla el prefetch de N+1", () => {
  it("GIVEN un prefetch de N+1 en vuelo WHEN el coach navega a N+1 y ese prefetch falla THEN reintenta y la grilla muestra N+1", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([CLASE_N]);

    red.estado.clases = [clase(CLASE_N1, "2026-12-16T13:00:00+00:00")];
    red.estado.reservas = [];
    red.estado.profesores = [];
    red.estado.feedbacks = [];
    red.estado.fallarAgenda = true;

    const prefetch = useClasesStore.getState().prefetchAgendaRango(SIGUIENTE);
    const navegacion = useClasesStore.getState().cargarAgenda(SIGUIENTE);
    await Promise.all([prefetch, navegacion]);

    const s = useClasesStore.getState();
    expect(s.rangoAgenda).toEqual(SIGUIENTE);
    expect(s.clases.map((c) => c.id)).toEqual([CLASE_N1]);
    expect(s.agendaReservas).toEqual([]);
    expect(s.cargando).toBe(false);
    expect(s.error).toBeNull();
  });

  it("GIVEN el prefetch de N+1 falla WHEN el coach ya pasó a otra semana THEN no reintenta N+1 ni pisa la grilla", async () => {
    await useClasesStore.getState().cargarAgenda(SEMANA);
    red.estado.fallarAgenda = true;
    red.estado.retenerAgenda = true;

    const prefetch = useClasesStore.getState().prefetchAgendaRango(SIGUIENTE);
    const navegacion = useClasesStore.getState().cargarAgenda(SIGUIENTE);
    await vi.waitFor(() => expect(red.estado.soltarAgenda).not.toBeNull());
    // Antes de que falle, el coach vuelve a la semana N (sale de la caché, sin viaje).
    red.estado.retenerAgenda = false;
    await useClasesStore.getState().cargarAgenda(SEMANA);
    const antes = red.estado.rpcs.length + red.estado.tablas.length;
    red.estado.soltarAgenda!();
    await Promise.all([prefetch, navegacion]);

    expect(red.estado.rpcs.length + red.estado.tablas.length).toBe(antes);
    expect(useClasesStore.getState().clases.map((c) => c.id)).toEqual([CLASE_N]);
  });
});

describe("GOZS-1407 · Dataset del layout en un solo viaje", () => {
  it("GIVEN un coach con alumnos, planes, cobros y staff WHEN el layout pide el dataset THEN 1 llamada a rpc/obtener_dataset_studio, 0 selects y la misma forma de antes", async () => {
    const alumno = { id: ALUMNO, nombre_completo: "Ana Pérez", rol: "ALUMNO", profesor_asignado_id: COACH };
    const plan = { id: "p1", profesor_id: COACH, alumno_id: ALUMNO, nombre: "Rutina" };
    const actividad = { id: "aa1", alumno_id: ALUMNO, actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false };
    const contratacion = { id: "ct1", alumno_id: ALUMNO, tipo_servicio: "PRESENCIAL", estado: "VIGENTE" };
    const membresia = { id: "pm1", nombre: "Mensual", precio: 50000 };
    const cobro = { id: "cb1", contratacion_id: "ct1", alumno_id: ALUMNO, monto: 50000, estado: "PAGADO" };
    const estadoAlumno = { alumno_id: ALUMNO, estado: "AL_DIA", al_dia: true, fecha_vencimiento: null, cobros_vencidos: 0 };
    const compartido = { id: "pc1", plan_id: "p9", profesor_id: COACH, compartido_por: PROFE, created_at: "x" };
    const staff = { id: PROFE, nombre_completo: "Profe Uno" };

    const rpcOriginal = red.cliente.rpc;
    red.cliente.rpc = ((fn: string, args?: unknown) => {
      red.estado.rpcs.push({ fn, args });
      if (fn !== "obtener_dataset_studio") return Promise.resolve({ data: [], error: null });
      return Promise.resolve({
        data: {
          rol: "ENTRENADOR",
          acceso_financiero: true,
          alumnos: [alumno],
          planes: [plan],
          alumno_actividades: [actividad],
          contrataciones: [contratacion],
          planes_membresia: [membresia],
          cobros: [cobro],
          estados_alumno: [estadoAlumno],
          planes_compartidos: [compartido],
          entrenadores_staff: [staff],
        },
        error: null,
      });
    }) as typeof red.cliente.rpc;

    try {
      const dataset = await fetchLiveDatasetFromSupabase(red.cliente as any, {
        userId: COACH,
        userRol: "ENTRENADOR",
        incluirArbolRutinas: false,
        incluirCatalogo: false,
      });

      expect(red.estado.rpcs.map((r) => r.fn)).toEqual(["obtener_dataset_studio"]);
      expect(red.estado.tablas).toEqual([]);
      expect(dataset).toEqual({
        alumnos: [alumno],
        planes: [plan],
        dias: [],
        ejerciciosEnRutina: [],
        ejercicios: [],
        ejerciciosError: null,
        datasetError: null,
        planesError: null,
        arbolRutinasPendiente: true,
        catalogoPendiente: true,
        alumnoActividades: [actividad],
        contrataciones: [contratacion],
        planesMembresia: [membresia],
        cobros: [cobro],
        estadosAlumno: [estadoAlumno],
        currentUserId: COACH,
        currentUserRol: "ENTRENADOR",
        // GOZS-1412: el permiso financiero del usuario viaja en el mismo viaje.
        accesoFinanciero: true,
        planesCompartidos: [compartido],
        entrenadoresStaff: [staff],
      });
    } finally {
      red.cliente.rpc = rpcOriginal;
    }
  });

  it("GIVEN la RPC falla WHEN el layout pide el dataset THEN informa el error sin datos de respaldo, como antes", async () => {
    const rpcOriginal = red.cliente.rpc;
    red.cliente.rpc = ((fn: string, args?: unknown) => {
      red.estado.rpcs.push({ fn, args });
      return Promise.resolve({ data: null, error: { message: "timeout", code: "57014" } });
    }) as typeof red.cliente.rpc;
    try {
      const dataset = await fetchLiveDatasetFromSupabase(red.cliente as any, {
        userId: COACH,
        userRol: "ENTRENADOR",
        incluirArbolRutinas: false,
        incluirCatalogo: false,
      });
      expect(red.estado.rpcs.map((r) => r.fn)).toEqual(["obtener_dataset_studio"]);
      expect(dataset.alumnos).toEqual([]);
      expect(dataset.cobros).toEqual([]);
      expect(dataset.datasetError).toBe("No se pudieron cargar los alumnos.");
      expect(dataset.planesError).toBe("No se pudieron cargar las rutinas.");
      expect(dataset.catalogoPendiente).toBe(true);
    } finally {
      red.cliente.rpc = rpcOriginal;
    }
  });
});
