import * as React from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// OPT-03 (GOZS-1654): el cajón «Cargas y RPE históricos» trae más sesiones por scroll (centinela observado
// con IntersectionObserver) y la isla de 1RM aclara sobre cuántas sesiones cargadas calcula (opción A).

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { HistoricalLoadsDrawer } from "@/components/coach/historical-loads-drawer";
import { IslaMetricas1RM } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import { useCoachStudioStore, type FichaAlumnoEstado } from "@/store/use-coach-studio";
import type { HistoricalLoadEntry } from "@/types/historial";
import type { Perfil } from "@/types/database.types";

const ALUMNO = { id: "00000000-0000-4000-8000-0000001654a1", nombre_completo: "Alumna Scroll", rol: "ALUMNO" } as Perfil;

const entrada = (i: number): HistoricalLoadEntry =>
  ({
    sesion: {
      id: `s-${i}`,
      alumno_id: ALUMNO.id,
      fecha: new Date(Date.UTC(2026, 11, 15) - i * 86_400_000).toISOString(),
      dia_id: null,
      dia_sugerido_id: null,
      motivo_cambio_dia: null,
      volumen_total_kg: 1000,
      duracion_minutos: 50,
    },
    series: [
      {
        id: `r-${i}`,
        sesion_id: `s-${i}`,
        ejercicio_id: "e-1",
        ejercicioNombre: "Sentadilla",
        numero_serie: 1,
        peso_kg: 100 + i,
        reps_hechas: 5,
        rpe_real: 8,
        completada: true,
      },
    ],
  }) as unknown as HistoricalLoadEntry;

/** IntersectionObserver simulado: guarda los observadores para disparar la entrada en vista a mano. */
class ObservadorFalso {
  static instancias: ObservadorFalso[] = [];
  observados: Element[] = [];
  constructor(readonly callback: IntersectionObserverCallback) {
    ObservadorFalso.instancias.push(this);
  }
  observe(el: Element) {
    this.observados.push(el);
  }
  disconnect() {
    this.observados = [];
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
  entrarEnVista() {
    this.callback(
      this.observados.map((target) => ({ isIntersecting: true, target }) as IntersectionObserverEntry),
      this as unknown as IntersectionObserver,
    );
  }
}

const cargarMas = vi.fn(async () => {});
const cargarMasReal = useCoachStudioStore.getState().cargarMasHistorial;
const ficha = (cambios: Partial<FichaAlumnoEstado>) =>
  useCoachStudioStore.setState({
    fichaAlumno: { [ALUMNO.id]: { estado: "listo", siguiente: null, ...cambios } },
  });

const cajon = () => (
  <HistoricalLoadsDrawer isOpen onClose={vi.fn()} alumno={ALUMNO} historial={[1, 2, 3].map(entrada)} dias={[]} />
);

describe("OPT-03 · cajón de cargas: más sesiones por scroll", () => {
  const original = globalThis.IntersectionObserver;
  beforeEach(() => {
    ObservadorFalso.instancias = [];
    cargarMas.mockClear();
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = ObservadorFalso;
    useCoachStudioStore.setState({ isLiveDatabase: true, planes: [{ id: "p" } as never], dias: [{ id: "d" } as never], cargarMasHistorial: cargarMas });
  });
  afterEach(() => {
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = original;
    useCoachStudioStore.setState({ cargarMasHistorial: cargarMasReal, fichaAlumno: {} });
  });

  it("con página siguiente, el centinela en vista pide más sesiones una vez por entrada", () => {
    ficha({ siguiente: { fecha: "2026-12-12T00:00:00Z", id: "s-3" } });
    const r = render(cajon());

    expect(r.getByTestId("cargas-historicas-mas")).toBeTruthy();
    expect(cargarMas).not.toHaveBeenCalled();
    const observador = ObservadorFalso.instancias.at(-1)!;
    expect(observador.observados).toContain(r.getByTestId("cargas-historicas-mas"));

    act(() => observador.entrarEnVista());
    expect(cargarMas).toHaveBeenCalledTimes(1);
    expect(cargarMas).toHaveBeenCalledWith(ALUMNO.id);
  });

  it("mientras carga muestra «Cargando más sesiones…»", () => {
    ficha({ siguiente: { fecha: "2026-12-12T00:00:00Z", id: "s-3" }, cargandoMas: true });
    const r = render(cajon());
    expect(r.getByTestId("cargas-historicas-mas").textContent).toContain("Cargando más sesiones…");
  });

  it("si la página falla, avisa y «Reintentar» vuelve a pedir (sin observar mientras tanto)", () => {
    ficha({ siguiente: { fecha: "2026-12-12T00:00:00Z", id: "s-3" }, errorMas: true });
    const r = render(cajon());
    const aviso = r.getByTestId("cargas-historicas-mas");
    expect(aviso.textContent).toContain("No pudimos traer más sesiones.");
    expect(ObservadorFalso.instancias.every((o) => o.observados.length === 0)).toBe(true);

    fireEvent.click(r.getByText("Reintentar"));
    expect(cargarMas).toHaveBeenCalledTimes(1);
    expect(cargarMas).toHaveBeenCalledWith(ALUMNO.id);
  });

  it("sin página siguiente no hay centinela ni pedidos", () => {
    ficha({ siguiente: null });
    const r = render(cajon());
    expect(r.queryByTestId("cargas-historicas-mas")).toBeNull();
    expect(ObservadorFalso.instancias).toHaveLength(0);
    expect(cargarMas).not.toHaveBeenCalled();
  });
});

describe("OPT-03 · isla 1RM: aclara sobre cuántas sesiones cargadas calcula (opción A)", () => {
  const isla = (n: number) =>
    render(
      <IslaMetricas1RM
        historialCargas={Array.from({ length: n }, (_, i) => entrada(i + 1))}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

  it("con 1 sesión usa el singular", () => {
    expect(isla(1).container.textContent).toContain("últimos 2 meses · progresión sobre la última sesión cargada");
  });

  it("con 10 sesiones (la primera página de la ficha) lo dice en plural", () => {
    const texto = isla(10).container.textContent ?? "";
    expect(texto).toContain("últimos 2 meses · progresión sobre las últimas 10 sesiones cargadas");
  });

  it("sin sesiones no inventa un conteo", () => {
    const texto = isla(0).container.textContent ?? "";
    expect(texto).toContain("últimos 2 meses");
    expect(texto).not.toContain("sesiones cargadas");
  });
});
