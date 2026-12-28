import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rpcMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpcMock(...args),
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
      subscribe: () => ({}),
    }),
    removeChannel: () => {},
  },
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { limpiarCacheFeriados } from "@/lib/feriados";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { Clase } from "@/types/database.types";

async function flushMicrotasks(rondas = 6) {
  for (let i = 0; i < rondas; i++) {
    await Promise.resolve();
  }
}

const FERIADOS_POR_ANIO: Record<string, Array<{ fecha: string; nombre: string; hay_clases: boolean }>> = {
  "2026": [
    { fecha: "2026-05-25", nombre: "Día de la Revolución de Mayo", hay_clases: false },
    { fecha: "2026-12-08", nombre: "Inmaculada Concepción de María", hay_clases: false },
    { fecha: "2026-12-25", nombre: "Navidad", hay_clases: false },
  ],
  "2027": [{ fecha: "2027-01-01", nombre: "Año Nuevo", hay_clases: false }],
};

function configurarRpcFeriados() {
  rpcMock.mockImplementation(async (fn: string, params?: { p_desde?: string; p_hasta?: string }) => {
    if (fn === "feriados_en_rango") {
      const anio = String(params?.p_desde ?? "").slice(0, 4);
      return { data: FERIADOS_POR_ANIO[anio] ?? [], error: null };
    }
    return { data: [], error: null };
  });
}

describe("GOZS-1247 · Agenda: feriados_en_rango sin bucle infinito por ahoraMs", () => {
  const originalWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    limpiarCacheFeriados();
    rpcMock.mockReset();
    configurarRpcFeriados();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useClasesStore.setState({
      vista: "semana",
      clases: [],
      agendaReservas: [],
      profesoresPorClase: {},
      feedbacksPorReserva: {},
      testAhora: null,
      cargando: false,
      accionEnCurso: null,
      error: null,
      aviso: null,
      cargarAgenda: vi.fn().mockResolvedValue(undefined),
      subscribeToRealtime: () => () => {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  });

  it("GIVEN agenda abierta sin testAhora con Date.now() avanzando en cada render WHEN feriados_en_rango devuelve un array válido THEN hace como máximo 1 llamada por año visible y no cicla", async () => {
    let relojMs = new Date("2026-12-08T15:00:00Z").getTime();
    vi.spyOn(Date, "now").mockImplementation(() => {
      relojMs += 1_000;
      return relojMs;
    });

    const { container, rerender, unmount } = render(
      <ClassAgenda isLiveMode initialClases={[]} initialReservas={[]} />,
    );

    await flushMicrotasks();

    // Simular múltiples re-renders posteriores (p. ej. paso del tiempo o cambios de estado padre)
    for (let i = 0; i < 5; i++) {
      rerender(<ClassAgenda isLiveMode initialClases={[]} initialReservas={[]} />);
      await flushMicrotasks();
    }

    const llamadasFeriados = rpcMock.mock.calls.filter(([fn]) => fn === "feriados_en_rango");
    expect(llamadasFeriados).toHaveLength(1);
    expect(llamadasFeriados[0]?.[1]).toEqual({
      p_desde: "2026-01-01",
      p_hasta: "2026-12-31",
    });

    // Studio v3 (L06): el nombre del feriado ya no va en `title` nativo; queda como texto de la celda.
    const feriadosMarcados = Array.from(container.querySelectorAll('[data-feriado="true"]'));
    expect(feriadosMarcados.map((el) => el.textContent).join(" ")).toContain(
      "Inmaculada Concepción de María",
    );
    unmount();
  });

  it("GIVEN la agenda en diciembre WHEN el coach navega a una semana de enero del año siguiente THEN carga los feriados del año nuevo (1 llamada) y los marca en la grilla", async () => {
    const { container, getByTestId, unmount } = render(
      <ClassAgenda
        isLiveMode
        testAhora="2026-12-22T12:00:00-03:00"
        initialClases={[]}
        initialReservas={[]}
      />,
    );

    await flushMicrotasks();

    // Semana del 21 al 27 de dic 2026: solo 2026 visible -> 1 llamada y Navidad marcada
    expect(rpcMock.mock.calls.filter(([fn]) => fn === "feriados_en_rango")).toHaveLength(1);
    expect(
      Array.from(container.querySelectorAll('[data-feriado="true"]'))
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("Navidad");

    // Navegar a la semana siguiente (28 dic 2026 .. 3 ene 2027) -> entra 2027
    fireEvent.click(getByTestId("next-week-btn"));
    await flushMicrotasks();

    const llamadasTrasCruzar = rpcMock.mock.calls.filter(([fn]) => fn === "feriados_en_rango");
    expect(llamadasTrasCruzar).toHaveLength(2);
    expect(llamadasTrasCruzar[1]?.[1]).toEqual({
      p_desde: "2027-01-01",
      p_hasta: "2027-12-31",
    });
    expect(
      Array.from(container.querySelectorAll('[data-feriado="true"]'))
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("Año Nuevo");

    // Avanzar otra semana dentro de enero 2027 y volver a diciembre 2026: 0 llamadas nuevas (caché)
    fireEvent.click(getByTestId("next-week-btn"));
    await flushMicrotasks();
    fireEvent.click(getByTestId("prev-week-btn"));
    await flushMicrotasks();
    fireEvent.click(getByTestId("prev-week-btn"));
    await flushMicrotasks();

    expect(rpcMock.mock.calls.filter(([fn]) => fn === "feriados_en_rango")).toHaveLength(2);
    expect(
      Array.from(container.querySelectorAll('[data-feriado="true"]'))
        .map((el) => el.textContent)
        .join(" "),
    ).toContain("Navidad");
    unmount();
  });

  it("GIVEN una prueba con testAhora fijo WHEN se renderiza la agenda y se usa Hoy THEN el comportamiento de fecha actual no cambia", async () => {
    const clasesFijas: Clase[] = [
      {
        id: "clase-pasada",
        horario_id: "h-1",
        actividad: "FUNCIONAL",
        inicio: "2026-05-25T10:00:00-03:00",
        duracion_minutos: 60,
        capacidad: 8,
        estado: "PROGRAMADA",
        motivo_cancelacion: null,
        created_at: "2026-05-01T10:00:00Z",
        updated_at: "2026-05-01T10:00:00Z",
      },
      {
        id: "clase-futura",
        horario_id: "h-2",
        actividad: "BOXEO",
        inicio: "2026-05-25T18:00:00-03:00",
        duracion_minutos: 60,
        capacidad: 8,
        estado: "PROGRAMADA",
        motivo_cancelacion: null,
        created_at: "2026-05-01T10:00:00Z",
        updated_at: "2026-05-01T10:00:00Z",
      },
    ];

    const { container, getByTestId, getAllByTestId, unmount } = render(
      <ClassAgenda
        isLiveMode
        testAhora="2026-05-25T15:00:00-03:00"
        initialClaseId="clase-futura"
        initialClases={clasesFijas}
        initialReservas={[]}
      />,
    );

    await flushMicrotasks();

    expect(container.querySelector("#agenda-titulo")?.textContent).toBe("Mayo de 2026");
    const bloques = getAllByTestId("class-block-card");
    expect(bloques).toHaveLength(2);
    // La clase de las 10:00 finalizó antes de las 15:00 (testAhora); la de las 18:00 no.
    // Studio v3 (K52): la clase finalizada se marca con data-estado="pasada", no con opacidad sobre el texto (C6).
    expect(bloques[0]?.getAttribute("data-estado")).toBe("pasada");
    expect(bloques[1]?.getAttribute("data-estado")).toBeNull();

    // Navegar otra semana y presionar "Hoy" debe regresar a Mayo 2026 (fecha fija de testAhora)
    fireEvent.click(getByTestId("next-week-btn"));
    expect(container.querySelector("#agenda-titulo")?.textContent).toBe("Junio de 2026");
    fireEvent.click(getByTestId("today-btn"));
    expect(container.querySelector("#agenda-titulo")?.textContent).toBe("Mayo de 2026");
    unmount();
  });

  it("GIVEN agenda abierta sin testAhora WHEN ocurren re-renders con Date.now() distinto THEN no re-registra el listener global de keydown (irAHoy estable)", async () => {
    const addListener = vi.fn();
    const removeListener = vi.fn();
    (globalThis as { window?: unknown }).window = {
      addEventListener: addListener,
      removeEventListener: removeListener,
    };

    let relojMs = new Date("2026-12-08T15:00:00Z").getTime();
    vi.spyOn(Date, "now").mockImplementation(() => {
      relojMs += 500;
      return relojMs;
    });

    const { rerender, unmount } = render(
      <ClassAgenda isLiveMode initialClases={[]} initialReservas={[]} />,
    );
    await flushMicrotasks();

    rerender(<ClassAgenda isLiveMode initialClases={[]} initialReservas={[]} />);
    rerender(<ClassAgenda isLiveMode initialClases={[]} initialReservas={[]} />);
    await flushMicrotasks();

    const keydownAdds = addListener.mock.calls.filter(([evt]) => evt === "keydown");
    const keydownRemoves = removeListener.mock.calls.filter(([evt]) => evt === "keydown");
    expect(keydownAdds).toHaveLength(1);
    expect(keydownRemoves).toHaveLength(0);

    unmount();
    expect(removeListener.mock.calls.filter(([evt]) => evt === "keydown")).toHaveLength(1);
  });
});
