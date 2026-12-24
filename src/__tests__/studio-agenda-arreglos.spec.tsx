/**
 * Agenda de Studio, arreglos de la auditoría del 24 dic 2026: entrenador en el panel, atajos con una ventana
 * abierta, reloj por minuto y formularios limpios. El recorrido en navegador está en
 * `tests/e2e/studio-agenda-arreglos.e2e.ts`.
 */
import * as React from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: async () => ({ data: [{ fecha: "2026-12-25", nombre: "Navidad", hay_clases: false }], error: null }),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  },
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { pedirCrearClase, tomarPedidoCrearClase } from "@/components/coach/agenda/pedido-crear-clase";
import { useReloj } from "@/components/coach/agenda/use-reloj";
import { limpiarCacheFeriados } from "@/lib/feriados";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { Clase } from "@/types/database.types";

const CLASE = {
  id: "clase-1",
  horario_id: null,
  actividad: "BOXEO",
  inicio: "2026-12-22T18:00:00-03:00",
  duracion_minutos: 60,
  capacidad: 10,
  estado: "PROGRAMADA",
  motivo_cancelacion: null,
  nota: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
} as Clase;

const clic = (over: Partial<React.MouseEvent> = {}) =>
  ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...over }) as React.MouseEvent;

let ventana: EventTarget;
beforeEach(() => {
  ventana = new EventTarget();
  vi.stubGlobal("window", ventana);
  limpiarCacheFeriados();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
  useClasesStore.setState({
    vista: "semana",
    clases: [CLASE],
    agendaReservas: [],
    profesoresPorClase: { "clase-1": [{ id: "p1", nombre_completo: "Lucía Ferraro" }] } as never,
    feedbacksPorReserva: {},
    testAhora: null,
    cargando: false,
    error: null,
    cargarAgenda: vi.fn().mockResolvedValue(undefined),
    subscribeToRealtime: () => () => {},
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const agenda = () => render(<ClassAgenda isLiveMode testAhora="2026-12-22T12:00:00-03:00" />);
const tecla = (key: string, previa = false) => {
  const e = Object.assign(new Event("keydown", { cancelable: true }), { key });
  if (previa) e.preventDefault();
  act(() => {
    ventana.dispatchEvent(e);
  });
};

describe("Agenda · panel lateral y feriados", () => {
  it("el panel al lado de la grilla nombra al entrenador a cargo", () => {
    const { getByTestId, unmount } = agenda();
    expect(getByTestId("class-detail-coach").textContent).toBe("Entrenador a cargo: Lucía Ferraro");
    unmount();
  });

  it("el día feriado de la semana lleva el nombre como ayuda", async () => {
    const { container, rerender, unmount } = agenda();
    for (let i = 0; i < 6; i++) await Promise.resolve();
    rerender(<ClassAgenda isLiveMode testAhora="2026-12-22T12:00:00-03:00" />);
    const dia = container.querySelector('[data-feriado="true"]');
    expect(dia?.getAttribute("title")).toBe("Navidad");
    unmount();
  });
});

describe("Agenda · atajos de teclado", () => {
  for (const boton of ["create-class-btn", "enroll-student-dialog-btn"]) {
    it(`con la ventana de «${boton}» abierta, M no cambia la vista`, () => {
      const { getByTestId, unmount } = agenda();
      fireEvent.click(getByTestId(boton));
      tecla("m");
      expect(useClasesStore.getState().vista).toBe("semana");
      unmount();
    });
  }

  it("una tecla que ya usó otro control no mueve la Agenda; sin nada abierto, sí", () => {
    const { unmount } = agenda();
    tecla("m", true);
    expect(useClasesStore.getState().vista).toBe("semana");
    tecla("m");
    expect(useClasesStore.getState().vista).toBe("mes");
    unmount();
  });
});

describe("Agenda · formularios limpios", () => {
  it("«Crear clase» vuelve a la actividad y la hora de siempre", () => {
    const { getByTestId, unmount } = agenda();
    fireEvent.click(getByTestId("create-class-btn"));
    fireEvent.change(getByTestId("create-class-activity"), { target: { value: "BOXEO" } });
    fireEvent.change(getByTestId("create-class-time"), { target: { value: "07:15" } });
    fireEvent.click(getByTestId("create-class-btn"));
    expect((getByTestId("create-class-activity") as HTMLSelectElement).value).toBe("FUNCIONAL");
    expect((getByTestId("create-class-time") as HTMLInputElement).value).toBe("18:00");
    unmount();
  });

  it("«Cancelar clase» no trae el motivo de la vez anterior", () => {
    const { getByTestId, unmount } = agenda();
    fireEvent.click(getByTestId("cancel-class-dialog-btn"));
    fireEvent.change(getByTestId("cancel-class-reason"), { target: { value: "Corte de luz" } });
    fireEvent.click(getByTestId("cancel-class-dialog-btn"));
    expect((getByTestId("cancel-class-reason") as HTMLTextAreaElement).value).toBe("");
    unmount();
  });
});

describe("Agenda · pedido de «Nueva clase» desde Inicio", () => {
  it("vale una sola vez, no con un clic para otra pestaña, y vence", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    pedirCrearClase(clic());
    expect(tomarPedidoCrearClase()).toBe(true);
    expect(tomarPedidoCrearClase()).toBe(false);
    pedirCrearClase(clic({ ctrlKey: true }));
    expect(tomarPedidoCrearClase()).toBe(false);
    pedirCrearClase(clic());
    vi.setSystemTime(Date.now() + 31_000);
    expect(tomarPedidoCrearClase()).toBe(false);
  });
});

describe("Agenda · reloj", () => {
  it("un solo temporizador para todos, que se suelta al desmontar", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T18:00:30-03:00"));
    const Hora = () => <p>{useReloj((ms) => new Date(ms).getUTCMinutes())}</p>;
    const { container, unmount } = render(
      <div>
        <Hora />
        <Hora />
      </div>,
    );
    expect(vi.getTimerCount()).toBe(1);
    act(() => {
      vi.advanceTimersByTime(31_000);
    });
    expect(container.textContent).toBe("11");
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
