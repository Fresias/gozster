import * as React from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1670 · La vista Mes lee sin detalle (`p_detalle:false`). Escenarios trampa: ese mes nunca puede
// hacer pasar «reservas sin leer» por «sin inscriptos» en Semana, Inicio, sin conexión, con Realtime ni
// en el diálogo de cancelar. El servidor simulado filtra por rango y respeta `p_detalle`.

const red = vi.hoisted(() => {
  const estado = {
    rpcs: [] as Array<{ fn: string; args: any }>,
    tablas: [] as string[],
    clases: [] as any[],
    reservas: [] as any[],
    fallar: 0,
    sinMigracion: false,
    /** Con valor, la lectura con detalle espera a que el test la suelte. */
    retener: false,
    soltar: [] as Array<() => void>,
    alEvento: {} as Record<string, (payload: any) => void>,
  };
  const agenda = async (args: any) => {
    if (estado.sinMigracion && "p_detalle" in args) return { data: null, error: { code: "PGRST202", message: "no existe" } };
    if (estado.retener && args.p_detalle !== false) await new Promise<void>((s) => estado.soltar.push(s));
    if (estado.fallar > 0) {
      estado.fallar -= 1;
      return { data: null, error: { code: "08006", message: "fallo de red" } };
    }
    const clases = estado.clases.filter(
      (c) => Date.parse(c.inicio) >= Date.parse(args.p_desde) && Date.parse(c.inicio) < Date.parse(args.p_hasta),
    );
    const reservas = estado.reservas.filter((r) => clases.some((c) => c.id === r.clase_id));
    if (args.p_detalle !== false) return { data: { clases, reservas, profesores: [], feedbacks: [] }, error: null };
    const ocupacion = clases
      .map((c) => ({ clase_id: c.id, ocupados: reservas.filter((r) => r.clase_id === c.id).length }))
      .filter((o) => o.ocupados > 0);
    return { data: { clases, reservas: [], profesores: [], feedbacks: [], ocupacion }, error: null };
  };
  const builder = (tabla: string) => {
    estado.tablas.push(tabla);
    const b: any = new Proxy({}, {
      get(_t, prop) {
        if (prop !== "then") return () => b;
        const data = tabla === "clases"
          ? estado.clases.map((c) => ({ ...c, reservas: estado.reservas.filter((r) => r.clase_id === c.id) }))
          : [];
        return (res: any, rej: any) => Promise.resolve({ data, error: null }).then(res, rej);
      },
    });
    return b;
  };
  const cliente = {
    from: builder,
    rpc: (fn: string, args: any) => {
      estado.rpcs.push({ fn, args });
      return fn === "obtener_agenda_rango" ? agenda(args) : Promise.resolve({ data: [], error: null });
    },
    auth: { getUser: async () => ({ data: { user: { id: "00000000-0000-4000-8000-00000000c0ac" } }, error: null }) },
    channel: () => {
      const ch: any = {
        on: (_e: string, cfg: any, cb: any) => {
          estado.alEvento[cfg.table] = cb;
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
vi.mock("@/lib/realtime-lazy", async (original) => ({
  ...(await original<typeof import("@/lib/realtime-lazy")>()),
  programarRealtimeResync: ({ conectar }: { conectar: () => Promise<{ desuscribir: () => void }> }) => {
    const c = conectar();
    return () => void c.then((x) => x.desuscribir());
  },
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { limpiarCacheFeriados } from "@/lib/feriados";
import { adelantarAgenda } from "@/lib/intencion-agenda";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import {
  AGENDA_FRESCURA_MS,
  CLASES_REALTIME_AGRUPAR_MS,
  resetCachesClasesStore,
  useClasesStore,
} from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const COACH = "00000000-0000-4000-8000-00000000c0ac";
const AHORA = "2026-12-09T12:00:00-03:00";
const SEMANA = { desde: "2026-12-07T03:00:00.000Z", hasta: "2026-12-14T03:00:00.000Z" };
const OTRA_SEMANA = { desde: "2026-12-14T03:00:00.000Z", hasta: "2026-12-21T03:00:00.000Z" };
const MES = { desde: "2026-11-30T03:00:00.000Z", hasta: "2027-01-04T03:00:00.000Z" };
const CLASE_HOY = "60000000-0000-4000-8000-000000000001";
const CLASE_OTRA = "60000000-0000-4000-8000-000000000002";
const CLASE_NUEVA = "60000000-0000-4000-8000-000000000003";

const clase = (id: string, inicio: string) => ({
  id, horario_id: null, actividad: "FUNCIONAL", inicio, duracion_minutos: 60, capacidad: 10, estado: "PROGRAMADA",
  motivo_cancelacion: null, nota: null, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
});
const reserva = (n: number, clase_id: string) => ({
  id: `70000000-0000-4000-8000-00000000000${n}`, clase_id, alumno_id: `11111111-1111-4111-8111-11111111110${n}`,
  estado: "ANOTADO", created_at: "2026-12-02T00:00:00Z", updated_at: "2026-12-02T00:00:00Z",
  perfiles: { nombre_completo: `Persona ${n}` },
});

const store = () => useClasesStore.getState();
const pedidos = () => red.estado.rpcs.filter((r) => r.fn === "obtener_agenda_rango").map((r) => r.args);
const anotados = (id: string) => store().agendaReservas.filter((r) => r.clase_id === id).length;
const leerMes = () => store().cargarAgenda(MES, { detalle: false });
const asentar = () => act(async () => { await vi.advanceTimersByTimeAsync(20); });

/** Ninguna clase de `clases` puede tener menos reservas en memoria que en el servidor. */
function esperarSinCerosFalsos() {
  for (const c of store().clases) {
    expect(anotados(c.id), c.id).toBe(red.estado.reservas.filter((r) => r.clase_id === c.id).length);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(AHORA));
  limpiarCacheFeriados();
  resetCachesClasesStore();
  Object.assign(red.estado, {
    rpcs: [], tablas: [], fallar: 0, sinMigracion: false, retener: false, soltar: [], alEvento: {},
    clases: [clase(CLASE_HOY, "2026-12-09T21:00:00Z"), clase(CLASE_OTRA, "2026-12-16T21:00:00Z")],
    reservas: [reserva(1, CLASE_HOY), reserva(2, CLASE_HOY), reserva(3, CLASE_OTRA)],
  });
  olvidarIdentidadAlumno();
  publicarIdentidadValidada(red.cliente, COACH);
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState(useClasesStore.getInitialState(), true);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GOZS-1670 · lectura del mes sin detalle (store)", () => {
  it("el mes manda p_detalle:false y no toca `clases` ni `agendaReservas`; la semana no manda el parámetro", async () => {
    await store().cargarAgenda(SEMANA);
    const { clases, agendaReservas } = store();
    await leerMes();

    expect(pedidos().map((a) => a.p_detalle)).toEqual([undefined, false]);
    expect(Object.keys(pedidos()[0])).toEqual(["p_desde", "p_hasta"]);
    expect(store().agendaMes?.clases.map((c) => c.id)).toEqual([CLASE_HOY, CLASE_OTRA]);
    expect(store().clases).toBe(clases);
    expect(store().agendaReservas).toBe(agendaReservas);
  });

  it("mes → semana: pide el detalle y nunca hay una clase con ceros, ni durante la lectura ni si falla", async () => {
    await store().cargarAgenda(SEMANA);
    await leerMes();
    red.estado.fallar = 1;
    const lectura = store().cargarAgenda(OTRA_SEMANA);
    esperarSinCerosFalsos();
    await lectura;
    expect(store().error).toBeTruthy();
    esperarSinCerosFalsos();

    await store().cargarAgenda(OTRA_SEMANA);
    expect(pedidos().at(-1)).not.toHaveProperty("p_detalle");
    expect(anotados(CLASE_OTRA)).toBe(1);
    esperarSinCerosFalsos();
  });

  it("mes → Inicio: «Clases de hoy» hace su lectura y muestra los 2 anotados", async () => {
    await leerMes();
    await store().cargarClasesHoyStudio();
    expect(red.estado.tablas).toContain("clases");
    expect(anotados(CLASE_HOY)).toBe(2);
  });

  it("mes → sin conexión: lo persistido conserva la semana con sus reservas y no incluye el mes", async () => {
    await store().cargarAgenda(SEMANA);
    await leerMes();
    useOfflineQueueStore.setState({ isOnline: false });
    await store().cargarAgenda(SEMANA);
    expect(anotados(CLASE_HOY)).toBe(2);

    const guardado = useClasesStore.persist.getOptions().partialize!(store()) as Record<string, any>;
    expect(guardado.agendaReservas).toHaveLength(2);
    expect(guardado.clases.map((c: any) => c.id)).toEqual([CLASE_HOY]);
    expect(guardado).not.toHaveProperty("agendaMes");
    expect(guardado).not.toHaveProperty("rangoMes");
  });

  it("las relecturas del mes (revalidación a 30 s e intención del riel) siguen sin detalle", async () => {
    await store().cargarAgenda(SEMANA);
    const baja = store().subscribeToRealtime();
    await leerMes();
    await leerMes(); // Reutiliza la caché y programa la revalidación.
    expect(pedidos()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(AGENDA_FRESCURA_MS + 10);
    expect(pedidos().map((a) => a.p_detalle)).toEqual([undefined, false, false]);

    await vi.advanceTimersByTimeAsync(AGENDA_FRESCURA_MS + 10);
    useClasesStore.setState({ vista: "mes" });
    adelantarAgenda(Date.now());
    await vi.advanceTimersByTimeAsync(5);
    expect(pedidos().at(-1)).toMatchObject({ p_detalle: false, p_hasta: MES.hasta });
    baja();
  });

  it("Realtime con el mes a la vista: no deja clases ni reservas sueltas y relee el mes sin detalle", async () => {
    await store().cargarAgenda(SEMANA);
    const baja = store().subscribeToRealtime();
    await vi.advanceTimersByTimeAsync(1);
    await leerMes();

    // Reserva de una clase que está en el mes pero no en la semana leída.
    const r4 = reserva(4, CLASE_OTRA);
    red.estado.reservas.push(r4);
    red.estado.alEvento.reservas!({ eventType: "INSERT", new: r4 });
    expect(anotados(CLASE_OTRA)).toBe(0);
    expect(pedidos()).toHaveLength(2);

    // Clase nueva: se ve en el mes y no entra a `clases`.
    const nueva = clase(CLASE_NUEVA, "2026-12-17T21:00:00Z");
    red.estado.clases.push(nueva);
    red.estado.alEvento.clases!({ eventType: "INSERT", new: nueva });
    await vi.advanceTimersByTimeAsync(CLASES_REALTIME_AGRUPAR_MS + 10);
    expect(store().agendaMes?.clases.map((c) => c.id)).toContain(CLASE_NUEVA);
    expect(store().clases.map((c) => c.id)).toEqual([CLASE_HOY]);

    // Reserva de una clase que no está en ningún lado: relee el mes, sin detalle.
    red.estado.alEvento.reservas!({ eventType: "INSERT", new: reserva(5, "60000000-0000-4000-8000-000000000009") });
    await vi.advanceTimersByTimeAsync(1);
    expect(pedidos().at(-1)).toMatchObject({ p_detalle: false });
    esperarSinCerosFalsos();

    await store().cargarAgenda(OTRA_SEMANA);
    expect(anotados(CLASE_OTRA)).toBe(2);
    baja();
  });

  it("una lectura del mes que llega tarde, ya en Semana, no pisa la semana ni su estado de carga", async () => {
    red.estado.retener = true;
    const mes = leerMes();
    const semana = store().cargarAgenda(SEMANA);
    await mes;
    expect(store().agendaMes).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(store().cargando).toBe(true);
    red.estado.soltar.forEach((s) => s());
    await semana;
    expect(store().cargando).toBe(false);
    expect(anotados(CLASE_HOY)).toBe(2);
  });

  it("si la base todavía no tiene la migración, el mes se lee con 2 argumentos", async () => {
    red.estado.sinMigracion = true;
    await leerMes();
    expect(store().agendaMes?.clases).toHaveLength(2);
    expect(store().error).toBeNull();
    expect(store().agendaReservas).toEqual([]);
  });

  it("una clase creada desde Mes aparece en el mes abierto", async () => {
    await leerMes();
    const nueva = clase(CLASE_NUEVA, "2026-12-17T21:00:00Z");
    const rpc = vi.spyOn(red.cliente, "rpc").mockResolvedValueOnce({ data: [nueva], error: null } as any);
    await store().crearClase({ actividad: "FUNCIONAL", inicio: nueva.inicio });
    rpc.mockRestore();
    expect(store().agendaMes?.clases.map((c) => c.id)).toEqual([CLASE_HOY, CLASE_OTRA, CLASE_NUEVA]);
  });
});

describe("GOZS-1670 · Agenda de Studio", () => {
  it("«Reintentar» en Mes vuelve a pedir el mes sin detalle", async () => {
    const { getByTestId, unmount } = render(<ClassAgenda isLiveMode testAhora={AHORA} />);
    await asentar();
    red.estado.fallar = 1;
    fireEvent.click(getByTestId("view-month-btn"));
    await asentar();
    fireEvent.click(getByTestId("agenda-error-reintentar"));
    await asentar();
    expect(pedidos().map((a) => a.p_detalle)).toEqual([undefined, false, false]);
    unmount();
  });

  it("cancelar nunca opera sin detalle: tras pasar por Mes, el diálogo avisa de los 2 inscriptos", async () => {
    const { getByTestId, getAllByTestId, unmount } = render(
      <ClassAgenda isLiveMode testAhora={AHORA} initialClaseId={CLASE_HOY} initialCancelDialogOpen />,
    );
    await asentar();
    fireEvent.click(getByTestId("view-month-btn"));
    const sinInscriptos = () => getByTestId("cancel-class-dialog").textContent?.includes("no tiene alumnos inscriptos");
    expect(sinInscriptos()).toBe(false);
    await asentar();
    expect(getAllByTestId("month-day-cell").filter((c) => c.textContent?.includes("FUNCIONAL"))).toHaveLength(2);
    expect(sinInscriptos()).toBe(false);

    // Semana con la caché vencida y la lectura retenida: sigue con el detalle anterior, no con ceros.
    await act(async () => { await vi.advanceTimersByTimeAsync(AGENDA_FRESCURA_MS + 10); });
    red.estado.retener = true;
    fireEvent.click(getByTestId("view-week-btn"));
    await asentar();
    expect(sinInscriptos()).toBe(false);
    expect(getByTestId("cancel-affected-athletes-warning").textContent).toContain("2");
    red.estado.soltar.forEach((s) => s());
    await asentar();
    expect(getByTestId("cancel-affected-athletes-warning").textContent).toContain("2");
    unmount();
  });
});
