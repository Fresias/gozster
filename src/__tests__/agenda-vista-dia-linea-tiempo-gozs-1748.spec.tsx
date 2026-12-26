import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1748 · Vista Día de la Agenda en el celular: línea de tiempo (B) + hoja inferior (C), con la spec
 * visual GOZS-1750: 1,2 px por minuto y mínimo 72 px, huecos de 2 h o más plegados, línea de «ahora», hoja
 * asomada/expandida con anotados y estados, estados de bloque (finalizada, en curso, cancelada, llena,
 * sobrecupo, solape), vacío, cargando y sin conexión.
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
import { armarLinea, textoHueco } from "@/components/coach/agenda/linea-tiempo-dia";
import { snapAlSoltar } from "@/components/coach/agenda/hoja-clase-dia";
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


type Props = Record<string, (e: unknown) => void>;
const props = (el: Element) => (el as unknown as { __reactProps: Props }).__reactProps;
const refrescar = (el: Element) => (el as unknown as { __refresh?: () => void }).__refresh?.();

/** Gesto táctil sobre un elemento (el renderizador de prueba no trae eventos táctiles). */
function deslizar(el: HTMLElement, dx: number, dy: number) {
  const base = { currentTarget: { scrollTop: 0 }, preventDefault() {}, stopPropagation() {} };
  props(el).onTouchStart?.({ ...base, touches: [{ clientX: 200, clientY: 200 }] });
  props(el).onTouchEnd?.({ ...base, changedTouches: [{ clientX: 200 + dx, clientY: 200 + dy }] });
  refrescar(el);
}

/** Arrastre con puntero (agarre de la hoja): baja `dy` px en `ms` milisegundos. */
function arrastrar(el: Element, dy: number, ms = 400) {
  const base = { pointerId: 1, target: { closest: () => null }, currentTarget: { setPointerCapture() {} } };
  props(el).onPointerDown?.({ ...base, clientY: 100, timeStamp: 1000 });
  props(el).onPointerMove?.({ ...base, clientY: 100 + dy, timeStamp: 1000 + ms });
  props(el).onPointerUp?.({ ...base, clientY: 100 + dy, timeStamp: 1000 + ms });
  refrescar(el);
}

const texto = (el: Element | null | undefined) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const estilo = (el: Element, k: "top" | "height") =>
  Number.parseInt((el as unknown as { __reactProps: { style?: Record<string, string> } }).__reactProps.style?.[k] ?? "NaN", 10);
const deshabilitado = (el: Element) => Boolean(props(el).disabled as unknown) || el.getAttribute("disabled") !== null;

function prepararStore(over: Record<string, unknown> = {}) {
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
    ...over,
  });
}

describe("GOZS-1748 · Vista Día en el celular", () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    resumenLeido = null;
    scrollIntoView.mockReset();
    (TestHTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = function (this: unknown, o: unknown) {
      scrollIntoView(this, o);
    };
    prepararStore();
    fijarAncho(true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (TestHTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("GIVEN una clase de 30 minutos WHEN se muestra THEN el bloque mide 72 px y se leen nombre, hora y cupo completos", () => {
    const { getAllByTestId, container } = renderDia([
      clase("c30", "2026-12-26T18:00:00-03:00", { duracion_minutos: 30, capacidad: 12 }),
      clase("c90", "2026-12-26T19:00:00-03:00", { duracion_minutos: 90, actividad: "BOXEO" }),
    ]);
    expect(container.querySelector('[data-testid="agenda-linea-dia"]')).not.toBeNull();
    expect(container.querySelectorAll(".s-agenda__hora")).toHaveLength(0);
    expect(container.querySelector('[data-testid="edit-class-grid-btn"]')).toBeNull();

    const [corta, larga] = getAllByTestId("class-block-card");
    expect(estilo(corta!, "height")).toBe(72);
    expect(texto(corta!.querySelector(".s-agenda-linea__nombre"))).toBe("Funcional");
    expect(texto(corta!.querySelector(".s-agenda-linea__hora-clase"))).toBe("18:00–18:30");
    expect(texto(corta!.querySelector(".s-agenda-linea__cupos"))).toBe("0/12");
    // 1,2 px por minuto: 90 min = 108 px; empieza 60 min (72 px) después de las 18:00.
    expect(estilo(larga!, "height")).toBe(108);
    expect(estilo(larga!, "top") - estilo(corta!, "top")).toBe(72);
    expect(larga!.getAttribute("data-actividad")).toBe("boxeo");
  });

  it("GIVEN clases a las 9:00 y a las 18:00 WHEN se abre el Día THEN las 8 h del medio son un separador que se expande al tocarlo", () => {
    const { getAllByTestId, queryAllByTestId, container } = renderDia([
      clase("a", "2026-12-27T09:00:00-03:00"),
      clase("b", "2026-12-27T18:00:00-03:00"),
    ]);
    // Domingo 27: sin «ahora» que extienda el tramo.
    deslizar(container.querySelector(".s-agenda-linea__lista") as HTMLElement, -120, 0);
    const huecos = getAllByTestId("agenda-linea-hueco");
    expect(huecos.map((h) => texto(h))).toEqual(["8 h sin clases · tocar para ver"]);
    expect(texto(container)).not.toContain("se ocultan");
    const [a, b] = getAllByTestId("class-block-card");
    // 09:00–10:00 (72 px) + tramo plegado (48 px).
    expect(estilo(b!, "top") - estilo(a!, "top")).toBe(72 + 48);

    fireEvent.click(huecos[0]!);
    expect(queryAllByTestId("agenda-linea-hueco")).toHaveLength(0);
    expect(texto(container.querySelector('[data-testid="agenda-linea-lienzo"]'))).toContain("13:00");
  });

  it("GIVEN clases a las 18:00 y 19:30 THEN el hueco de 30 min no se pliega: queda proporcional", () => {
    const { getAllByTestId, queryAllByTestId, container } = renderDia([
      clase("b", "2026-12-27T18:00:00-03:00"),
      clase("c", "2026-12-27T19:30:00-03:00"),
    ]);
    deslizar(container.querySelector(".s-agenda-linea__lista") as HTMLElement, -120, 0);
    expect(queryAllByTestId("agenda-linea-hueco")).toHaveLength(0);
    const [b, c] = getAllByTestId("class-block-card");
    expect(estilo(c!, "top") - estilo(b!, "top")).toBe(108);
  });

  it("GIVEN una clase con anotados WHEN el coach la toca THEN la hoja asoma con cupos y, expandida, lista anotados con su estado", () => {
    const { getAllByTestId, getByTestId, queryByTestId, container } = renderDia(
      [clase("c1", "2026-12-26T18:00:00-03:00", { capacidad: 2 })],
      [
        reserva("r1", "c1", "Ana Pérez", "ANOTADO"),
        reserva("r3", "c1", "Carla Gómez", "AUSENTE"),
        reserva("r2", "c1", "Bruno Díaz", "EN_ESPERA"),
      ],
    );
    expect(queryByTestId("class-detail-sheet")).toBeNull();
    fireEvent.click(getAllByTestId("class-block-card")[0]!);

    const hoja = getByTestId("class-detail-sheet");
    expect(hoja.getAttribute("data-snap")).toBe("peek");
    expect(hoja.getAttribute("aria-modal")).toBeNull();
    expect(queryByTestId("class-sheet-scrim")).toBeNull();
    expect(texto(getByTestId("class-sheet-capacity"))).toContain("2 de 2 cupos");
    expect(queryByTestId("class-sheet-summary")).toBeNull();
    // El bloque elegido queda invertido y la acción flotante se oculta.
    expect(getAllByTestId("class-block-card")[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(queryByTestId("create-class-btn")).toBeNull();

    fireEvent.click(getByTestId("class-sheet-handle"));
    expect(getByTestId("class-detail-sheet").getAttribute("data-snap")).toBe("expandido");
    expect(getByTestId("class-detail-sheet").getAttribute("aria-modal")).toBe("true");
    expect(getByTestId("class-sheet-scrim")).toBeTruthy();
    const secciones = Array.from(container.querySelectorAll(".s-hoja-dia__seccion")).map((s) => texto(s));
    expect(secciones).toEqual([
      "Anotados2APAna PérezConfirmadoCGCarla GómezAusente",
      "En espera1BDBruno DíazEn espera #1",
    ]);
    expect(texto(getByTestId("edit-class-dialog-btn"))).toBe("Editar");
    expect(texto(getByTestId("class-sheet-roll-call-btn"))).toBe("Pasar lista");
  });

  it("GIVEN la hoja WHEN arrastro hacia abajo THEN de expandida pasa a asomada y de asomada se cierra; el velo y ✕ también cierran", () => {
    // El fin del arrastre se limpia en un `setTimeout(0)`: se corre a mano con relojes falsos.
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const { getAllByTestId, getByTestId, queryByTestId, container } = renderDia([clase("c1", "2026-12-26T18:00:00-03:00")]);
    const agarre = () => container.querySelector(".s-hoja-dia__agarre")!;
    fireEvent.click(getAllByTestId("class-block-card")[0]!);
    fireEvent.click(getByTestId("class-sheet-handle"));
    arrastrar(agarre(), 100);
    expect(getByTestId("class-detail-sheet").getAttribute("data-snap")).toBe("peek");
    arrastrar(agarre(), 40);
    expect(getByTestId("class-detail-sheet").getAttribute("data-snap")).toBe("peek");
    arrastrar(agarre(), 80);
    expect(queryByTestId("class-detail-sheet")).toBeNull();
    vi.runOnlyPendingTimers();
    vi.useRealTimers();

    fireEvent.click(getAllByTestId("class-block-card")[0]!);
    fireEvent.click(getByTestId("class-sheet-handle"));
    fireEvent.click(getByTestId("class-sheet-scrim"));
    expect(queryByTestId("class-detail-sheet")).toBeNull();

    fireEvent.click(getAllByTestId("class-block-card")[0]!);
    fireEvent.click(getByTestId("class-sheet-close"));
    expect(queryByTestId("class-detail-sheet")).toBeNull();
  });

  it("GIVEN la hoja WHEN toco «Pasar lista» THEN se expande con la asistencia; WHEN toco «Editar» THEN se abre la edición", () => {
    const { getAllByTestId, getByTestId } = renderDia(
      [clase("c1", "2026-12-26T11:00:00-03:00", { capacidad: 6 })],
      [reserva("r1", "c1", "Ana Pérez", "ANOTADO")],
    );
    fireEvent.click(getAllByTestId("class-block-card")[0]!);
    fireEvent.click(getByTestId("class-sheet-roll-call-btn"));
    expect(getByTestId("class-detail-sheet").getAttribute("data-snap")).toBe("expandido");
    expect(getByTestId("mark-absent-btn")).toBeTruthy();
    expect(texto(getByTestId("class-sheet-roll-call-btn"))).toBe("Listo");
    fireEvent.click(getByTestId("edit-class-dialog-btn"));
    expect(getByTestId("edit-class-dialog")).toBeTruthy();
  });

  it("GIVEN que el día visible es hoy THEN se ve la línea de «ahora», la clase de la mañana está finalizada y hace scroll a la próxima", () => {
    const { getAllByTestId, getByTestId, queryByTestId } = renderDia([
      clase("manana", "2026-12-26T09:00:00-03:00"),
      clase("mediodia", "2026-12-26T11:30:00-03:00"),
      clase("tarde", "2026-12-26T18:00:00-03:00"),
    ]);
    expect(getByTestId("agenda-linea-ahora").getAttribute("aria-label")).toBe("Ahora, 12:00");
    const [manana, mediodia, tarde] = getAllByTestId("class-block-card");
    expect(manana!.getAttribute("data-estado")).toBe("finalizada");
    expect(texto(manana)).toContain("Finalizada");
    expect(mediodia!.getAttribute("data-estado")).toBe("en-curso");
    expect(mediodia!.getAttribute("aria-label")).toBe("Funcional, 11:30, 0 de sin límite cupos, en curso");
    expect(tarde!.getAttribute("data-estado")).toBeNull();
    // La línea cae dentro de la clase en curso (11:30–12:30).
    const yAhora = estilo(getByTestId("agenda-linea-ahora"), "top");
    expect(yAhora).toBeGreaterThan(estilo(mediodia!, "top"));
    expect(yAhora).toBeLessThan(estilo(mediodia!, "top") + estilo(mediodia!, "height"));
    // Scroll a la próxima clase sin terminar (la en curso), no a la finalizada.
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.calls[0]![0]).toBe(mediodia);
    expect(queryByTestId("today-btn")).toBeNull();
  });

  it("GIVEN otro día THEN no hay línea de «ahora» y aparece «Hoy», que vuelve a hoy", () => {
    const { getByTestId, queryByTestId, container } = renderDia([clase("dom", "2026-12-27T10:00:00-03:00")]);
    deslizar(container.querySelector(".s-agenda-linea__lista") as HTMLElement, -120, 5);
    expect(resumenLeido).toBe("Dom 27 dic · 1 clase");
    expect(queryByTestId("agenda-linea-ahora")).toBeNull();
    fireEvent.click(getByTestId("today-btn"));
    expect(resumenLeido).toBe("Sáb 26 dic · 0 clases");
    expect(queryByTestId("today-btn")).toBeNull();
  });

  it("GIVEN la línea de tiempo WHEN deslizo de lado THEN cambia de día, también cruzando la semana", () => {
    const { container } = renderDia([]);
    const lista = () => container.querySelector(".s-agenda-linea__lista") as HTMLElement;
    deslizar(lista(), -120, 0);
    deslizar(lista(), -120, 0);
    expect(resumenLeido).toBe("Lun 28 dic · 0 clases");
    expect(texto(container.querySelector('[data-testid="days-strip"] [aria-selected="true"]'))).toContain("28");
    deslizar(lista(), 120, 0);
    deslizar(lista(), 120, 0);
    deslizar(lista(), 120, 0);
    expect(resumenLeido).toBe("Vie 25 dic · 0 clases");
    deslizar(lista(), 10, 200);
    expect(resumenLeido).toBe("Vie 25 dic · 0 clases");
  });

  it("GIVEN la tira de días THEN cada día marca con un punto las disciplinas que tienen clases", () => {
    const { container } = renderDia([
      clase("f", "2026-12-26T09:00:00-03:00"),
      clase("b", "2026-12-26T18:00:00-03:00", { actividad: "BOXEO" }),
      clase("x", "2026-12-24T18:00:00-03:00", { actividad: "BOXEO", estado: "CANCELADA" }),
    ]);
    const tabs = Array.from(container.querySelectorAll('[data-testid="days-strip"] [role="tab"]'));
    const puntos = (i: number) => Array.from(tabs[i]!.querySelectorAll(".s-tira-dias__punto")).map((p) => p.getAttribute("data-actividad"));
    expect(puntos(5)).toEqual(["boxeo", "funcional"]);
    expect(puntos(3)).toEqual([]);
    expect(texto(tabs[5]!.querySelector(".s-tira-dias__letra"))).toBe("S");
  });

  it("GIVEN que no hay conexión WHEN se abre el Día THEN se ven las clases guardadas, la acción flotante y las de la hoja se bloquean", () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const { getAllByTestId, getByTestId, queryByTestId } = renderDia([clase("c1", "2026-12-26T18:00:00-03:00")]);
    expect(getAllByTestId("class-block-card")).toHaveLength(1);
    expect(texto(getByTestId("agenda-offline-banner"))).toBe("Sin conexión · datos guardados");
    expect(texto(getByTestId("agenda-linea-subtitulo"))).toBe("1 clase · guardadas");
    expect(queryByTestId("agenda-error-alert")).toBeNull();
    expect(deshabilitado(getByTestId("create-class-btn"))).toBe(true);
    fireEvent.click(getAllByTestId("class-block-card")[0]!);
    expect(deshabilitado(getByTestId("class-sheet-roll-call-btn"))).toBe(true);
    expect(deshabilitado(getByTestId("edit-class-dialog-btn"))).toBe(true);
    expect(texto(getByTestId("class-detail-sheet"))).toContain("Disponible con conexión");
  });

  it("GIVEN 1 clase en el día THEN la cabecera dice «Sáb 26 dic» y «1 clase», sin fechas ISO", () => {
    const { container, getByTestId } = renderDia([clase("c1", "2026-12-26T18:00:00-03:00")]);
    expect(resumenLeido).toBe("Sáb 26 dic · 1 clase");
    expect(texto(container.querySelector(".s-agenda-linea__titulo"))).toBe("Sáb 26 dic");
    expect(texto(getByTestId("agenda-linea-subtitulo"))).toBe("1 clase");
    expect(texto(container)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(texto(container)).not.toContain("1 clases");
  });

  it("estados del bloque: cancelada, llena con espera, sobrecupo, y solape en dos columnas con «+1»", () => {
    const { getAllByTestId, getByTestId } = renderDia(
      [
        clase("can", "2026-12-26T14:00:00-03:00", { estado: "CANCELADA" }),
        clase("llena", "2026-12-26T15:00:00-03:00", { capacidad: 1 }),
        clase("sobre", "2026-12-26T16:00:00-03:00", { capacidad: 1, actividad: "BOXEO" }),
        clase("s1", "2026-12-26T19:00:00-03:00"),
        clase("s2", "2026-12-26T19:00:00-03:00", { actividad: "BOXEO" }),
        clase("s3", "2026-12-26T19:15:00-03:00"),
      ],
      [
        reserva("l1", "llena", "Ana Pérez", "ANOTADO"),
        reserva("l2", "llena", "Bruno Díaz", "EN_ESPERA"),
        reserva("o1", "sobre", "Carla Gómez", "ANOTADO"),
        reserva("o2", "sobre", "Dario Ruiz", "ANOTADO"),
      ],
    );
    const [can, llena, sobre, s1, s2] = getAllByTestId("class-block-card");
    expect(can!.getAttribute("data-estado")).toBe("cancelada");
    expect(texto(can)).toContain("Cancelada");
    expect(texto(llena)).toContain("Llena · 1 espera");
    expect(texto(sobre)).toContain("Sobrecupo 2/1");
    expect([s1, s2].map((b) => [b!.getAttribute("data-columnas"), b!.getAttribute("data-columna")])).toEqual([
      ["2", "0"],
      ["2", "1"],
    ]);
    expect(getAllByTestId("class-block-card")).toHaveLength(5);
    expect(texto(getByTestId("agenda-linea-mas"))).toBe("+1");
    expect(texto(getByTestId("agenda-linea-subtitulo"))).toBe("6 clases · 1 cancelada");
    // La cancelada abre la hoja de siempre (motivo y «Des-cancelar»).
    fireEvent.click(can!);
    expect(getByTestId("reactivate-class-btn")).toBeTruthy();
  });

  it("GIVEN un día sin clases THEN se ve el vacío con su botón y sin la acción flotante; cargando muestra esqueletos", () => {
    const vacio = renderDia([]);
    expect(texto(vacio.getByTestId("agenda-linea-vacia"))).toContain("Sin clases este día");
    expect(texto(vacio.getByTestId("agenda-linea-subtitulo"))).toBe("Sin clases");
    expect(vacio.getByTestId("agenda-linea-vacia-crear")).toBeTruthy();
    expect(vacio.queryByTestId("create-class-btn")).toBeNull();
    vacio.unmount();

    prepararStore({ cargando: true });
    const carga = renderDia([]);
    expect(carga.getByTestId("agenda-linea-cargando")).toBeTruthy();
    expect(texto(carga.getByTestId("agenda-linea-subtitulo"))).toBe("Cargando…");
    expect(carga.queryByTestId("agenda-linea-vacia")).toBeNull();
  });
});

describe("GOZS-1748 · escritorio", () => {
  beforeEach(() => {
    prepararStore();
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
    expect(queryByTestId("view-day-btn")).not.toBeNull();
  });
});

describe("GOZS-1748 · piezas", () => {
  it("armarLinea: pliega desde 2 h, no menos, y respeta los expandidos", () => {
    const c = [clase("a", "2026-12-26T08:00:00-03:00"), clase("b", "2026-12-26T11:00:00-03:00"), clase("x", "2026-12-26T13:00:00-03:00")];
    const plegados = (l: ReturnType<typeof armarLinea>) => l.segmentos.filter((s) => s.tipo === "plegado").map((s) => textoHueco(s.hasta - s.desde));
    // 09:00–11:00 (2 h) se pliega; 12:00–13:00 (1 h) no.
    expect(plegados(armarLinea(c))).toEqual(["2 h sin clases"]);
    expect(plegados(armarLinea(c, { expandidos: new Set([9 * 60]) }))).toEqual([]);
  });

  it("armarLinea: una clase de 45 min ocupa 60 en pantalla y choca con la de los 50 min (columnas)", () => {
    const l = armarLinea([
      clase("a", "2026-12-26T18:00:00-03:00", { duracion_minutos: 45 }),
      clase("b", "2026-12-26T18:50:00-03:00"),
    ]);
    expect(l.bloques.map((b) => b.columnas)).toEqual([2, 2]);
  });

  it("snapAlSoltar y direccionDeslizar", () => {
    expect(snapAlSoltar("expandido", 90, 400)).toBe("peek");
    expect(snapAlSoltar("expandido", 40, 50)).toBe("peek"); // 0,8 px/ms
    expect(snapAlSoltar("expandido", 40, 400)).toBe("expandido");
    expect(snapAlSoltar("peek", 70, 400)).toBeNull();
    expect(snapAlSoltar("peek", -70, 400)).toBe("expandido");
    expect(direccionDeslizar(-80, 10)).toBe("izquierda");
    expect(direccionDeslizar(5, 90)).toBe("abajo");
    expect(direccionDeslizar(30, 0)).toBeNull();
  });
});
