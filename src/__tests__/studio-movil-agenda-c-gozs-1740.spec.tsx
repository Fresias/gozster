import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1740 · Studio móvil 1/3: base común + Agenda C.
 * En el celular (< 768 px) la Semana de la Agenda es una lista agrupada por día con el nombre completo y la
 * hora de cada clase, los días vacíos en una línea y un solo control de rango; el resumen de la semana sube a la
 * cabecera del armazón. En escritorio la grilla de siempre no cambia.
 */
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: [], error: null })),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  },
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { agruparSemana } from "@/components/coach/agenda/lista-semana-movil";
import { useResumenSeccion } from "@/lib/resumen-cabecera-movil";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { Clase } from "@/types/database.types";

const clase = (id: string, inicio: string, over: Partial<Clase> = {}): Clase => ({
  id,
  horario_id: `h-${id}`,
  actividad: "FUNCIONAL",
  inicio,
  duracion_minutos: 60,
  capacidad: null,
  estado: "PROGRAMADA",
  motivo_cancelacion: null,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...over,
});

// Semana del lunes 21 al domingo 27 de diciembre de 2026 (la de la maqueta `agenda-C`); hoy es el viernes 25.
const HOY = "2026-12-25T12:00:00-03:00";
const CLASES = [
  clase("lun-07", "2026-12-21T07:08:00-03:00", { actividad: "BOXEO" }),
  clase("lun-18", "2026-12-21T18:00:00-03:00"),
  clase("mie-07", "2026-12-23T07:08:00-03:00", { actividad: "BOXEO" }),
  clase("jue-20", "2026-12-24T20:00:00-03:00"),
  clase("jue-18", "2026-12-24T18:00:00-03:00"),
  clase("vie-18", "2026-12-25T18:00:00-03:00", { capacidad: 12 }),
];

function fijarAncho(movil: boolean) {
  vi.stubGlobal("window", {
    ...globalThis,
    matchMedia: (q: string) => ({
      matches: movil && q === "(max-width: 767px)",
      addEventListener() {},
      removeEventListener() {},
    }),
    addEventListener() {},
    removeEventListener() {},
  });
}

let resumenLeido: string | null = null;
function LectorResumen() {
  resumenLeido = useResumenSeccion("agenda");
  return null;
}

function renderAgenda() {
  return render(
    <>
      <ClassAgenda isLiveMode testAhora={HOY} initialClases={CLASES} initialReservas={[]} />
      <LectorResumen />
    </>,
  );
}

const textos = (els: Element[]) => els.map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim());

describe("GOZS-1740 · Agenda C en el celular", () => {
  beforeEach(() => {
    resumenLeido = null;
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
    vi.unstubAllGlobals();
  });

  it("GIVEN 393 px WHEN abro Agenda THEN veo las clases de la semana agrupadas por día, con nombre completo y hora", () => {
    fijarAncho(true);
    const { getByTestId, queryAllByTestId, container } = renderAgenda();

    expect(getByTestId("agenda-lista-semana")).toBeTruthy();
    // Sin grilla horaria de 7 columnas.
    expect(container.querySelectorAll(".s-agenda__hora")).toHaveLength(0);

    const titulosDia = textos(Array.from(container.querySelectorAll(".s-agenda-lista__dia")));
    expect(titulosDia).toEqual(["Lun 21 · 2 clases", "Mié 23 · 1 clase", "Jue 24 · 2 clases", "Hoy · Vie 25 · 1 clase"]);

    // Cada fila: hora, nombre completo (no «Func…») y alumnos; ordenadas por hora dentro del día.
    const filas = queryAllByTestId("class-block-card");
    expect(filas).toHaveLength(6);
    const horas = filas.map((f) => f.querySelector(".s-agenda-lista__hora")?.textContent);
    expect(horas).toEqual(["07:08", "18:00", "07:08", "18:00", "20:00", "18:00"]);
    const nombres = filas.map((f) => f.querySelector(".s-agenda-lista__nombre")?.textContent);
    expect(nombres).toEqual(["Boxeo", "Funcional", "Boxeo", "Funcional", "Funcional", "Funcional"]);
    expect(filas[0]!.querySelector(".s-agenda-lista__alumnos")?.textContent).toBe("0 alumnos");
    expect(filas[5]!.querySelector(".s-agenda-lista__alumnos")?.textContent).toBe("0/12 alumnos");
    // El nombre accesible es el mismo que el del bloque de la grilla (lo usan los E2E).
    expect(filas[5]!.getAttribute("aria-label")).toBe("Funcional, 18:00, 0 de 12 cupos");
  });

  it("GIVEN días sin clases THEN ocupan una sola línea y los seguidos se juntan", () => {
    fijarAncho(true);
    const { queryAllByTestId } = renderAgenda();
    expect(textos(queryAllByTestId("agenda-lista-dia-vacio"))).toEqual([
      "Mar 22 · sin clases",
      "Sáb 26 · Dom 27 · sin clases",
    ]);
  });

  it("GIVEN la Semana del celular THEN hay un solo control de rango (Día/Semana/Mes y ‹ ›), sin el botón «Semana» repetido", () => {
    fijarAncho(true);
    const { queryAllByTestId, getByTestId } = renderAgenda();
    expect(queryAllByTestId("week-selector")).toHaveLength(1);
    expect(queryAllByTestId("today-btn")).toHaveLength(0);
    const rango = getByTestId("week-selector");
    expect(rango.querySelector('[data-testid="view-week-btn"]')).not.toBeNull();
    expect(rango.querySelector('[data-testid="prev-week-btn"]')).not.toBeNull();
    expect(rango.querySelector('[data-testid="next-week-btn"]')).not.toBeNull();
  });

  it("GIVEN la Semana del celular THEN el resumen va a la cabecera («21–27 dic · 6 clases») y cambia con las flechas", () => {
    fijarAncho(true);
    const { getByTestId, container } = renderAgenda();
    expect(resumenLeido).toBe("21–27 dic · 6 clases");
    // El H1 y el subtítulo quedan solo para lectores de pantalla (la cabecera de la página es compacta).
    expect(container.querySelector(".s-pag-cab")?.className).toContain("s-pag-cab--compacta");

    fireEvent.click(getByTestId("next-week-btn"));
    expect(resumenLeido).toBe("28 dic–3 ene · 0 clases");
    expect(textos(Array.from(container.querySelectorAll(".s-agenda-lista__vacio")))).toEqual([
      "Lun 28 – Dom 3 · sin clases",
    ]);
  });

  it("GIVEN «Nueva clase» THEN va dentro de la acción flotante", () => {
    fijarAncho(true);
    const { getByTestId } = renderAgenda();
    expect(getByTestId("create-class-btn").parentElement?.className).toContain("s-accion-flotante");
  });

  it("GIVEN escritorio THEN no cambia nada: grilla de 7 columnas, botón «Semana» y sin lista", () => {
    fijarAncho(false);
    const { queryByTestId, getByTestId, container } = renderAgenda();
    expect(queryByTestId("agenda-lista-semana")).toBeNull();
    expect(container.querySelectorAll(".s-agenda__hora").length).toBeGreaterThan(0);
    expect(getByTestId("today-btn").textContent).toBe("Semana");
  });
});

describe("GOZS-1740 · agrupar la semana", () => {
  const dias = ["LUN", "MAR", "MIE", "JUE", "VIE", "SAB", "DOM"].map((etiqueta, i) => ({
    clave: `2026-12-${String(21 + i).padStart(2, "0")}`,
    etiqueta,
    numero: 21 + i,
  }));

  it("hoy vacío y los feriados no se juntan con los días vecinos", () => {
    const grupos = agruparSemana(dias, [], "2026-12-23", { "2026-12-25": { nombre: "Navidad" } });
    expect(grupos.map((g) => (g.tipo === "vacios" ? g.dias.map((d) => d.numero) : [g.dia.numero]))).toEqual([
      [21, 22],
      [23],
      [24],
      [25],
      [26, 27],
    ]);
  });
});
