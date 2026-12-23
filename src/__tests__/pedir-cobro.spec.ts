import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pedirCobroDeAlumno } from "@/lib/pedir-cobro";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";

const cobro = (id: string, alumnoId: string, estado: CobroItem["estado"], fechaVencimiento: string) =>
  ({ id, alumnoId, alumnoNombre: alumnoId, estado, fechaVencimiento, monto: 1000 }) as CobroItem;
const COBROS = [
  cobro("nueva", "ana", "VENCIDO", "2026-06-10"),
  cobro("vieja", "ana", "VENCIDO", "2026-04-10"),
  cobro("pagada", "ana", "PAGADO", "2026-01-10"),
  cobro("de-otro", "beto", "VENCIDO", "2026-02-10"),
];
const pedido = () => useCobrosStore.getState().pedidoCuotas;
const inicial = useCobrosStore.getState();

beforeEach(() => {
  vi.useFakeTimers();
  useCobrosStore.setState({ cobros: [], isLiveMode: true, cuotasFrescas: false, cargando: false, pedidoCuotas: null });
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  useCobrosStore.setState(inicial, true);
});

describe("pedirCobroDeAlumno · «Renovar» desde Inicio", () => {
  it("con las cuotas leídas elige la vencida más vieja de ese alumno", () => {
    useCobrosStore.setState({ cobros: COBROS, cuotasFrescas: true });
    pedirCobroDeAlumno("ana");
    expect(pedido()).toEqual({ tipo: "cobrar", cobroId: "vieja" });
  });

  it("sin ninguna vencida deja el listado de vencidas", () => {
    useCobrosStore.setState({ cobros: COBROS, cuotasFrescas: true });
    pedirCobroDeAlumno("sin-deuda");
    expect(pedido()).toEqual({ tipo: "vencidas" });
  });

  it("si las cuotas no están, espera la lectura de Cobros sin pedir nada", () => {
    const red = vi.fn();
    vi.stubGlobal("fetch", red);
    const acciones = Object.entries(useCobrosStore.getState()).filter(([, v]) => typeof v === "function");
    const espias = Object.fromEntries(acciones.map(([k]) => [k, vi.fn()]));
    useCobrosStore.setState(espias as never);

    pedirCobroDeAlumno("ana");
    expect(pedido()).toBeNull();
    useCobrosStore.setState({ cargando: true });
    expect(pedido()).toBeNull();
    useCobrosStore.setState({ cobros: COBROS, cuotasFrescas: true, cargando: false });

    expect(pedido()).toEqual({ tipo: "cobrar", cobroId: "vieja" });
    expect(red).not.toHaveBeenCalled();
    for (const espia of Object.values(espias)) expect(espia).not.toHaveBeenCalled();
  });

  it("un segundo «Renovar» reemplaza al que esperaba, y pasado el tope desiste", () => {
    pedirCobroDeAlumno("ana");
    pedirCobroDeAlumno("beto");
    useCobrosStore.setState({ cobros: COBROS, cuotasFrescas: true });
    expect(pedido()).toEqual({ tipo: "cobrar", cobroId: "de-otro" });

    useCobrosStore.setState({ cuotasFrescas: false, pedidoCuotas: null });
    pedirCobroDeAlumno("ana");
    vi.advanceTimersByTime(10_000);
    useCobrosStore.setState({ cuotasFrescas: true });
    expect(pedido()).toBeNull();
  });
});
