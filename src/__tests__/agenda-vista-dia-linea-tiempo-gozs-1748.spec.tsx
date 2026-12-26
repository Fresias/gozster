import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1748 · Vista Día de la Agenda en el celular: línea de tiempo (B) + hoja inferior (C).
 * Las tarjetas miden al menos 72 px y muestran nombre, hora y cupo completos; las horas vacías se pliegan en
 * «N h sin clases»; hoy lleva la línea de «ahora» y arranca en la próxima clase; tocar una clase abre la hoja
 * con anotados, estado, «Pasar lista» y «Editar», que se cierra deslizando hacia abajo o tocando afuera.
 */
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: [], error: null })),
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  },
}));

import { fireEvent, render, TestHTMLElement } from "@/test-utils/no-demo-literals";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { armarLineaTiempo, textoHueco } from "@/components/coach/agenda/linea-tiempo-dia";
import { direccionDeslizar } from "@/components/coach/agenda/use-deslizar";
import { useResumenSeccion } from "@/lib/resumen-cabecera-movil";
import { useClasesStore, type ReservaAgenda } from "@/store/use-clases-store";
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

const reserva = (id: string, claseId: string, nombre: string, estado: ReservaAgenda["estado"]): ReservaAgenda => ({
  id,
  clase_id: claseId,
  alumno_id: `al-${id}`,
  alumno_nombre: nombre,
  estado,
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
});

// Sábado 26 de diciembre de 2026, 12:00 (hora del gimnasio).
const HOY = "2026-12-26T12:00:00-03:00";

function fijarAncho(movil: boolean) {
  vi.stubGlobal("window", {
    ...globalThis,
    matchMedia: (q: string) => ({
      // Movimiento reducido: la hoja se desmonta al cerrar, sin esperar la animación de salida.
      matches: (movil && q === "(max-width: 767px)") || q === "(prefers-reduced-motion: reduce)",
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

const montados: Array<() => void> = [];
function renderDia(clases: Clase[], reservas: ReservaAgenda[] = []) {
  const r = render(
    <>
      <ClassAgenda isLiveMode testAhora={HOY} initialClases={clases} initialReservas={reservas} />
      <LectorResumen />
    </>,
  );
  montados.push(r.unmount);
  return r;
}
// Cada prueba desmonta lo suyo: un árbol viejo no responde a los cambios del store de la siguiente.
afterEach(() => {
  while (montados.length) montados.pop()!();
});

/** Gesto táctil sobre un elemento (el renderizador de prueba no trae eventos táctiles). */
function deslizar(el: HTMLElement, dx: number, dy: number) {
  const props = (el as unknown as { __reactProps: Record<string, (e: unknown) => void> }).__reactProps;
  const base = { currentTarget: { scrollTop: 0 }, preventDefault() {}, stopPropagation() {} };
  props.onTouchStart?.({ ...base, touches: [{ clientX: 200, clientY: 200 }] });
  props.onTouchEnd?.({ ...base, changedTouches: [{ clientX: 200 + dx, clientY: 200 + dy }] });
  (el as unknown as { __refresh?: () => void }).__refresh?.();
}

const texto = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const altoMinimo = (el: HTMLElement) =>
  Number.parseInt((el as unknown as { __reactProps: { style?: { minHeight?: string } } }).__reactProps.style?.minHeight ?? "0", 10);

describe("GOZS-1748 · Vista Día en el celular", () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    resumenLeido = null;
    scrollIntoView.mockReset();
    (TestHTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = function (this: unknown, o: unknown) {
      scrollIntoView(this, o);
    };
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useClasesStore.setState({
      vista: "dia",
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
    fijarAncho(true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (TestHTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("GIVEN una clase de 30 minutos WHEN se muestra THEN la tarjeta mide al menos 72 px y se leen nombre, hora y cupo completos", () => {
    const { getAllByTestId, container } = renderDia([
      clase("c30", "2026-12-26T18:00:00-03:00", { duracion_minutos: 30, capacidad: 12 }),
      clase("c90", "2026-12-26T19:00:00-03:00", { duracion_minutos: 90, actividad: "BOXEO" }),
    ]);
    expect(container.querySelector('[data-testid="agenda-linea-dia"]')).not.toBeNull();
    // Sin la grilla de horas ni el botón «Editar clase» en la tarjeta.
    expect(container.querySelectorAll(".s-agenda__hora")).toHaveLength(0);
    expect(container.querySelector('[data-testid="edit-class-grid-btn"]')).toBeNull();

    const [corta, larga] = getAllByTestId("class-block-card");
    expect(altoMinimo(corta!)).toBe(72);
    expect(texto(corta!.querySelector(".s-agenda-linea__nombre"))).toBe("Funcional");
    expect(texto(corta!.querySelector(".s-agenda-linea__hora"))).toBe("18:00–18:30");
    expect(texto(corta!.querySelector(".s-agenda-linea__cupo"))).toBe("0/12 alumnos");
    // Proporcional a la duración: 90 min = 144 px.
    expect(altoMinimo(larga!)).toBe(144);
    expect(texto(larga!.querySelector(".s-agenda-linea__hora"))).toBe("19:00–20:30");
    expect(larga!.getAttribute("data-actividad")).toBe("boxeo");
  });

  it("GIVEN clases a las 18:00 y 19:30 WHEN se abre el Día THEN el hueco es un separador «… sin clases» y no hay leyenda de horas ocultas", () => {
    const { getAllByTestId, container } = renderDia([
      clase("a", "2026-12-26T09:00:00-03:00"),
      clase("b", "2026-12-26T18:00:00-03:00"),
      clase("c", "2026-12-26T19:30:00-03:00"),
    ]);
    expect(getAllByTestId("agenda-linea-hueco").map((h) => texto(h.querySelector("span")))).toEqual(["8 h sin clases", "30 min sin clases"]);
    expect(texto(container)).not.toContain("se ocultan");
    expect(container.querySelector('[data-testid="agenda-dia-rango-dinamico-leyenda"]')).toBeNull();
  });

  it("GIVEN una clase con anotados WHEN el coach la toca THEN la hoja muestra anotados, estado, «Pasar lista» y «Editar»; se cierra deslizando hacia abajo o tocando afuera", () => {
    const { getAllByTestId, getByTestId, queryByTestId } = renderDia(
      [clase("c1", "2026-12-26T18:00:00-03:00", { capacidad: 2 })],
      [reserva("r1", "c1", "Ana Pérez", "ANOTADO"), reserva("r2", "c1", "Bruno Díaz", "EN_ESPERA")],
    );
    expect(queryByTestId("class-detail-sheet")).toBeNull();

    fireEvent.click(getAllByTestId("class-block-card")[0]!);
    const hoja = getByTestId("class-detail-sheet");
    const resumen = getByTestId("class-sheet-summary");
    const filas = getAllByTestId("student-row").map((f) => texto(f));
    expect(filas).toEqual(["Ana PérezConfirmado", "Bruno DíazEn espera"]);
    expect(texto(resumen)).toContain("Anotados (1/2)");
    expect(texto(getByTestId("class-sheet-roll-call-btn"))).toBe("Pasar lista");
    expect(texto(getByTestId("edit-class-dialog-btn"))).toBe("Editar");

    // Deslizar hacia abajo cierra la hoja.
    deslizar(hoja, 0, 160);
    expect(queryByTestId("class-detail-sheet")).toBeNull();

    // Tocar afuera (el velo) también.
    fireEvent.click(getAllByTestId("class-block-card")[0]!);
    const velo = getByTestId("class-detail-sheet").parentElement!;
    fireEvent.click(velo, { target: velo });
    expect(queryByTestId("class-detail-sheet")).toBeNull();
  });

  it("GIVEN la hoja abierta WHEN toco «Pasar lista» THEN veo la asistencia; WHEN toco «Editar» THEN se abre la edición de la clase", () => {
    const { getAllByTestId, getByTestId, queryByTestId } = renderDia(
      [clase("c1", "2026-12-26T11:00:00-03:00", { capacidad: 6 })],
      [reserva("r1", "c1", "Ana Pérez", "ANOTADO")],
    );
    fireEvent.click(getAllByTestId("class-block-card")[0]!);
    fireEvent.click(getByTestId("class-sheet-roll-call-btn"));
    expect(queryByTestId("class-sheet-summary")).toBeNull();
    expect(getByTestId("class-detail")).toBeTruthy();
    expect(getByTestId("mark-absent-btn")).toBeTruthy();

    fireEvent.click(getByTestId("edit-class-dialog-btn"));
    expect(getByTestId("edit-class-dialog")).toBeTruthy();
  });

  it("GIVEN que el día visible es hoy WHEN se abre la vista THEN se ve la línea de «ahora» y hace scroll a la próxima clase", () => {
    const { getAllByTestId, getByTestId, queryByTestId } = renderDia([
      clase("manana", "2026-12-26T09:00:00-03:00"),
      clase("tarde", "2026-12-26T18:00:00-03:00"),
    ]);
    const linea = getByTestId("agenda-linea-ahora");
    expect(linea.getAttribute("aria-label")).toBe("Ahora, 12:00");
    // A las 12:00 «ahora» cae en el hueco entre las dos clases.
    expect(getAllByTestId("agenda-linea-hueco")[0]!.querySelector('[data-testid="agenda-linea-ahora"]')).not.toBeNull();
    // Scroll a la próxima clase (la de las 18:00), no a la que ya terminó.
    const tarjetas = getAllByTestId("class-block-card");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.calls[0]![0]).toBe(tarjetas[1]);
    // Siendo hoy no aparece «Hoy».
    expect(queryByTestId("today-btn")).toBeNull();
  });

  it("GIVEN otro día THEN no hay línea de «ahora» y aparece «Hoy», que vuelve a hoy", () => {
    const { getByTestId, queryByTestId } = renderDia([clase("dom", "2026-12-27T10:00:00-03:00")]);
    deslizar(getByTestId("agenda-linea-dia").querySelector(".s-agenda-linea__lista") as HTMLElement, -120, 5);
    expect(resumenLeido).toBe("Dom 27 dic · 1 clase");
    expect(queryByTestId("agenda-linea-ahora")).toBeNull();
    fireEvent.click(getByTestId("today-btn"));
    expect(resumenLeido).toBe("Sáb 26 dic · 0 clases");
    expect(queryByTestId("today-btn")).toBeNull();
  });

  it("GIVEN la línea de tiempo WHEN deslizo de lado THEN cambia de día, también cruzando la semana", () => {
    const { getByTestId, container } = renderDia([]);
    const lista = () => getByTestId("agenda-linea-dia").querySelector(".s-agenda-linea__lista") as HTMLElement;
    deslizar(lista(), -120, 0);
    deslizar(lista(), -120, 0);
    expect(resumenLeido).toBe("Lun 28 dic · 0 clases");
    // La tira de días pasó a la semana del lunes 28.
    const seleccionado = container.querySelector('[data-testid="days-strip"] [aria-selected="true"]');
    expect(texto(seleccionado)).toContain("28");
    deslizar(lista(), 120, 0);
    deslizar(lista(), 120, 0);
    deslizar(lista(), 120, 0);
    expect(resumenLeido).toBe("Vie 25 dic · 0 clases");
    // Un gesto vertical (scroll) no cambia de día.
    deslizar(lista(), 10, 200);
    expect(resumenLeido).toBe("Vie 25 dic · 0 clases");
  });

  it("GIVEN que no hay conexión WHEN se abre el Día THEN se ven las clases en caché sin errores", () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const { getAllByTestId, getByTestId, queryByTestId } = renderDia([clase("c1", "2026-12-26T18:00:00-03:00")]);
    expect(getAllByTestId("class-block-card")).toHaveLength(1);
    expect(getByTestId("agenda-offline-banner")).toBeTruthy();
    expect(queryByTestId("agenda-error-alert")).toBeNull();
  });

  it("GIVEN 1 clase en el día THEN el encabezado dice «Sáb 26 dic · 1 clase» y no hay fechas ISO", () => {
    const { container } = renderDia([clase("c1", "2026-12-26T18:00:00-03:00")]);
    expect(resumenLeido).toBe("Sáb 26 dic · 1 clase");
    expect(texto(container)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(texto(container)).not.toContain("1 clases");
  });
});

describe("GOZS-1748 · escritorio", () => {
  beforeEach(() => {
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useClasesStore.setState({
      vista: "dia",
      clases: [],
      agendaReservas: [],
      testAhora: null,
      cargando: false,
      error: null,
      cargarAgenda: vi.fn().mockResolvedValue(undefined),
      subscribeToRealtime: () => () => {},
    });
    fijarAncho(false);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("la grilla de escritorio sigue, con el encabezado «Sáb 26 dic» y «1 clase»", () => {
    const { container, queryByTestId } = renderDia([clase("c1", "2026-12-26T18:00:00-03:00")]);
    expect(queryByTestId("agenda-linea-dia")).toBeNull();
    expect(container.querySelectorAll(".s-agenda__hora").length).toBeGreaterThan(0);
    const cab = container.querySelector(".s-agenda .s-t-label");
    expect(texto(cab)).toBe("Sáb 26 dic");
    expect(texto(cab?.parentElement)).toContain("1 clase");
    expect(texto(cab?.parentElement)).not.toContain("1 clases");
    expect(texto(cab?.parentElement)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe("GOZS-1748 · piezas", () => {
  it("armarLineaTiempo: clases seguidas sin separador y clases que se pisan una debajo de otra", () => {
    const tramos = armarLineaTiempo([
      clase("b", "2026-12-26T19:00:00-03:00"),
      clase("a", "2026-12-26T18:00:00-03:00", { duracion_minutos: 90 }),
      clase("c", "2026-12-26T20:40:00-03:00"),
    ]);
    // a (18:00–19:30) y b (19:00) se pisan: sin hueco; de b (20:00) a c (20:40) hay 40 min.
    expect(tramos.map((t) => (t.tipo === "clase" ? t.clase.id : textoHueco(t.finMin - t.inicioMin)))).toEqual([
      "a",
      "b",
      "40 min sin clases",
      "c",
    ]);
  });

  it("textoHueco y direccionDeslizar", () => {
    expect(textoHueco(180)).toBe("3 h sin clases");
    expect(textoHueco(90)).toBe("1 h 30 min sin clases");
    expect(direccionDeslizar(-80, 10)).toBe("izquierda");
    expect(direccionDeslizar(80, -10)).toBe("derecha");
    expect(direccionDeslizar(5, 90)).toBe("abajo");
    expect(direccionDeslizar(30, 0)).toBeNull();
    expect(direccionDeslizar(70, 70)).toBeNull();
  });
});
