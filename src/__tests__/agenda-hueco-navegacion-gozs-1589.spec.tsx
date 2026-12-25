import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: [], error: null })),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  },
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { Clase } from "@/types/database.types";

const clase = (id: string, inicio: string): Clase => ({
  id,
  horario_id: `h-${id}`,
  actividad: "FUNCIONAL",
  inicio,
  duracion_minutos: 60,
  capacidad: 8,
  estado: "PROGRAMADA",
  motivo_cancelacion: null,
  created_at: "2026-05-01T10:00:00Z",
  updated_at: "2026-05-01T10:00:00Z",
});

// Lunes 25/05/2026: clases a las 08 y a las 18 → tramo vacío de 09 a 18 (9 h).
const CLASES = [clase("c-08", "2026-05-25T08:00:00-03:00"), clase("c-18", "2026-05-25T18:00:00-03:00")];

function renderAgenda() {
  return render(
    <ClassAgenda isLiveMode testAhora="2026-05-27T12:00:00-03:00" initialClases={CLASES} initialReservas={[]} />,
  );
}

/** `top` del contenedor absoluto del bloque (el renderer de prueba no implementa `closest`). */
function topDe(el: Element | undefined): string | undefined {
  for (let n = el?.parentElement ?? null; n; n = n.parentElement) {
    // El renderer de prueba guarda el `style` de React en las props, no en `element.style`.
    const top = (n as unknown as { __reactProps?: { style?: { top?: string } } }).__reactProps?.style?.top;
    if (top) return top;
  }
  return undefined;
}

describe("GOZS-1589 · Agenda: horas vacías y navegación según filtro", () => {
  beforeEach(() => {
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

  it("GIVEN un snapshot persistido con vista Mes WHEN se rehidrata el store THEN la agenda abre en Semana", () => {
    const opciones = useClasesStore.persist.getOptions();
    const actual = useClasesStore.getState();
    // Un snapshot viejo (de antes de este cambio) que traía la vista Mes no la impone al abrir.
    const fusionado = opciones.merge?.({ vista: "mes" }, actual) as { vista: string };
    expect(fusionado.vista).toBe("semana");
    // Y la vista elegida ya no se guarda.
    const guardado = opciones.partialize?.({ ...actual, vista: "mes" }) as Record<string, unknown>;
    expect(guardado).not.toHaveProperty("vista");
  });

  it("GIVEN un tramo vacío colapsado WHEN se hace clic THEN se expande, la clase de 18 baja y se puede volver a colapsar", () => {
    const { container, getAllByTestId } = renderAgenda();
    const horas = () => Array.from(container.querySelectorAll(".s-agenda__hora")).map((el) => el.textContent);
    const hueco = () => container.querySelector("button.s-agenda__hueco") as HTMLButtonElement;
    const bloque18 = () => getAllByTestId("class-block-card")[1];

    expect(hueco().getAttribute("aria-expanded")).toBe("false");
    expect(hueco().textContent).toContain("+ 9 h");
    expect(horas()).toEqual(["08:00", "18:00"]);
    const topColapsado = topDe(bloque18());
    expect(topColapsado).toBe(`${72 + 36}px`);

    fireEvent.click(hueco());
    expect(hueco().getAttribute("aria-expanded")).toBe("true");
    expect(hueco().textContent).toContain("clic para colapsar");
    expect(horas()).toEqual(["08:00", "09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00", "17:00", "18:00"]);
    // 08 (72) + banda para colapsar (36) + 9 h visibles (9 × 72).
    expect(topDe(bloque18())).toBe(`${72 + 36 + 9 * 72}px`);

    fireEvent.click(hueco());
    expect(hueco().getAttribute("aria-expanded")).toBe("false");
    expect(horas()).toEqual(["08:00", "18:00"]);
    expect(topDe(bloque18())).toBe(topColapsado);
  });

  it("GIVEN la grilla WHEN se renderiza THEN la capa de clases no captura el puntero salvo en los bloques", () => {
    const { container, getAllByTestId } = renderAgenda();
    const capa = container.querySelector(".absolute.inset-y-0.pointer-events-none") as HTMLElement;
    expect(capa).not.toBeNull();
    for (const col of Array.from(capa.children)) expect(col.className).not.toContain("pointer-events-auto");
    for (const b of getAllByTestId("class-block-card")) {
      expect(b.parentElement?.className).toContain("pointer-events-auto");
    }
  });

  it("GIVEN el filtro Día / Semana / Mes WHEN se cambia THEN el botón dice Hoy / Semana / Mes y las flechas mueven un día, una semana o un mes", () => {
    const { container, getByTestId } = renderAgenda();
    const btn = getByTestId("today-btn");
    const titulo = () => container.querySelector("#agenda-titulo")?.textContent;
    const subtitulo = () => container.querySelector("p.s-pag-cab__desc")?.textContent;

    expect(btn.textContent).toBe("Semana");
    expect(btn.getAttribute("aria-label")).toBe("Ir a la semana actual");
    expect(subtitulo()).toContain("25 al 31 de mayo");
    fireEvent.click(getByTestId("next-week-btn"));
    expect(subtitulo()).toContain("1 al 7 de junio");
    fireEvent.click(btn);
    expect(subtitulo()).toContain("25 al 31 de mayo");

    fireEvent.click(getByTestId("view-day-btn"));
    expect(getByTestId("today-btn").textContent).toBe("Hoy");
    expect(getByTestId("today-btn").getAttribute("aria-label")).toBe("Ir a la fecha de hoy");
    const diaSeleccionado = () =>
      container.querySelector('[data-testid="days-strip"] [aria-selected="true"]')?.textContent;
    const antes = diaSeleccionado();
    fireEvent.click(getByTestId("next-week-btn"));
    expect(diaSeleccionado()).not.toBe(antes);
    expect(diaSeleccionado()).toContain("28");

    fireEvent.click(getByTestId("view-month-btn"));
    expect(getByTestId("today-btn").textContent).toBe("Mes");
    expect(getByTestId("today-btn").getAttribute("aria-label")).toBe("Ir al mes actual");
    expect(titulo()).toBe("Mayo de 2026");
    fireEvent.click(getByTestId("next-week-btn"));
    expect(titulo()).toBe("Junio de 2026");
    fireEvent.click(getByTestId("today-btn"));
    expect(titulo()).toBe("Mayo de 2026");
  });
});
