import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { IngresosPanel, type IngresosPanelProps } from "@/components/coach/ingresos-panel";
import { DEMO_KPIS_NEGOCIO } from "@/__tests__/fixtures/coach-demo-dataset";
import { cobradoPorActividad, repartirPorActividad, trimestreDe } from "@/lib/ingresos-vista";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import type { CobroItem } from "@/store/use-cobros-store";

// Etapa 2 (D4): Ingresos es una vista de Cobros.
const AHORA = new Date("2026-12-23T15:00:00Z");
const HOY = "2026-12-23";

const KPIS: KpisNegocio = {
  ...DEMO_KPIS_NEGOCIO,
  cobrado: 800_000,
  porCobrar: 75_000,
  vencido: 120_000,
  facturado: 995_000,
  ingresos_presencial: 520_000,
  ingresos_online: 280_000,
};
const MESES = [
  { mes: "2026-09-01", categoria: "FUNCIONAL" as const, total: 999_999, cantidad: 9, cantidad_positivos: 9 },
  { mes: "2026-10-01", categoria: "FUNCIONAL" as const, total: 300_000, cantidad: 12, cantidad_positivos: 12 },
  { mes: "2026-12-01", categoria: "FUNCIONAL" as const, total: 400_000, cantidad: 16, cantidad_positivos: 16 },
  { mes: "2026-12-01", categoria: "BOXEO" as const, total: 120_000, cantidad: 6, cantidad_positivos: 6 },
  { mes: "2026-12-01", categoria: "RUTINAS" as const, total: 280_000, cantidad: 10, cantidad_positivos: 10 },
];
const cuota = (id: string, c: Partial<CobroItem>): CobroItem =>
  ({
    id,
    alumnoId: `al-${id}`,
    alumnoNombre: `Alumno ${id}`,
    alumnoEmail: "",
    alumnoTelefono: null,
    contratacionId: `co-${id}`,
    servicioNombre: "Funcional 2x semana",
    actividad: "FUNCIONAL",
    monto: 0,
    diaVencimiento: 10,
    fechaVencimiento: "2026-12-10",
    estado: "PENDIENTE",
    ...c,
  }) as CobroItem;
/** Suman exactamente lo impago de los KPIs. */
const CUOTAS = [
  cuota("v1", { monto: 50_000 }),
  cuota("v2", { monto: 70_000, actividad: "RUTINAS", servicioNombre: "Rutina online", fechaVencimiento: "2026-12-16" }),
  cuota("h1", { monto: 75_000, fechaVencimiento: HOY }),
  cuota("f1", { monto: 40_000, fechaVencimiento: "2026-12-26" }),
  cuota("p1", { monto: 25_000, estado: "PAGADO" }),
];
const pintar = (props: Partial<IngresosPanelProps> = {}) =>
  render(<IngresosPanel kpis={KPIS} detalle={{ ingresos: { meses: MESES }, cuotas: CUOTAS }} ahora={AHORA} {...props} />);
const texto = (el: { textContent: string | null }) => (el.textContent ?? "").replace(/[\u00a0\s]+/g, " ");

describe("Ingresos · totales", () => {
  it("encabezado de Cobros, lo cobrado de lo facturado y la tasa salen de los KPIs", () => {
    const v = pintar();
    expect(v.getByTestId("ingresos-panel").getAttribute("aria-labelledby")).toBe("cobros-titulo");
    expect(texto(v.getByTestId("sankey-kpi-cobrado"))).toBe("$800.000");
    expect(texto(v.getByTestId("sankey-kpi-facturado"))).toBe("$995.000");
    expect(texto(v.getByTestId("sankey-kpi-pendiente"))).toBe("$195.000");
    expect(texto(v.getByTestId("ingresos-tasa-cobro"))).toBe("80 %");
    expect(texto(v.getByTestId("sankey-metrics-strip"))).toContain("Cobrado en diciembre");
    expect(texto(v.getByTestId("ingresos-leyenda-cobrado"))).toContain("32 pagos");
    v.unmount();
  });

  it("las dos tablas de detalle suman lo facturado, con fila de total", () => {
    const v = pintar();
    const numero = (id: string) => Number(texto(v.getByTestId(id)).match(/\$(\d{1,3}(?:\.\d{3})*)/)![1]!.replace(/\./g, ""));
    expect(numero("sankey-row-cobrado") + numero("sankey-row-por-cobrar") + numero("sankey-row-vencido")).toBe(
      numero("sankey-row-facturado"),
    );
    expect(numero("sankey-row-presencial") + numero("sankey-row-online")).toBe(numero("ingresos-total-canal"));
    expect(numero("ingresos-total-canal")).toBe(995_000);
    expect(texto(v.getByTestId("sankey-row-cobrado"))).toContain("80,4 %");
    v.unmount();
  });

  it("con error de KPIs avisa y reintenta", () => {
    const onReintentar = vi.fn();
    const v = pintar({ errorCarga: "No pudimos cargar los ingresos y la cobranza.", onReintentar });
    expect(v.getByTestId("sankey-error-carga").getAttribute("role")).toBe("alert");
    fireEvent.click(v.getByText("Reintentar"));
    expect(onReintentar).toHaveBeenCalledTimes(1);
    v.unmount();
  });
});

describe("Ingresos · reparto por actividad", () => {
  const cobrado = cobradoPorActividad({ meses: MESES }, { desde: "2026-12-01", hasta: HOY }).porActividad;
  const totales = { cobrado: 800_000, porCobrar: 75_000, vencido: 120_000 };

  it("cruza lo cobrado con las cuotas impagas y cierra con los totales", () => {
    const r = repartirPorActividad({ totales, cobrado, cuotas: CUOTAS, hoyIso: HOY });
    expect(r.conEstados).toBe(true);
    expect(r.filas).toEqual([
      { actividad: "FUNCIONAL", cobrado: 400_000, porCobrar: 75_000, vencido: 50_000 },
      { actividad: "RUTINAS", cobrado: 280_000, porCobrar: 0, vencido: 70_000 },
      { actividad: "BOXEO", cobrado: 120_000, porCobrar: 0, vencido: 0 },
    ]);
  });

  it("lo que falta para llegar al total va sin actividad, no repartido", () => {
    const r = repartirPorActividad({ totales: { ...totales, vencido: 150_000 }, cobrado, cuotas: CUOTAS, hoyIso: HOY });
    expect(r.filas.find((f) => f.actividad === null)).toEqual({ actividad: null, cobrado: 0, porCobrar: 0, vencido: 30_000 });
  });

  it("TRAMPA: si las cuotas suman más que el total, muestra solo lo cobrado y lo dice", () => {
    const deMas = [...CUOTAS, cuota("x", { monto: 10_000 })];
    const r = repartirPorActividad({ totales, cobrado, cuotas: deMas, hoyIso: HOY });
    expect(r.conEstados).toBe(false);
    expect(r.filas.every((f) => f.porCobrar === 0 && f.vencido === 0)).toBe(true);
    const v = pintar({ detalle: { ingresos: { meses: MESES }, cuotas: deMas } });
    expect(v.getByTestId("ingresos-sin-cruce")).toBeTruthy();
    expect(texto(v.getByTestId("ingresos-total-canal"))).toContain("Total cobrado");
    v.unmount();
  });

  it("si con todas las cuotas ya cierra, no manda a «Sin actividad» lo de un alumno inactivo", () => {
    const r = repartirPorActividad({ totales, cobrado, cuotas: CUOTAS, hoyIso: HOY, esActivo: () => false });
    expect(r.filas.some((f) => f.actividad === null)).toBe(false);
  });

  it("no cuenta a los alumnos que no están activos, igual que los KPIs", () => {
    const cuotas = [...CUOTAS, cuota("x", { monto: 10_000 })];
    expect(repartirPorActividad({ totales, cobrado, cuotas, hoyIso: HOY, esActivo: (id) => id !== "al-x" }).conEstados).toBe(true);
  });
});

describe("Ingresos · período", () => {
  it("el trimestre suma pagos reales de sus meses y no estira lo impago", () => {
    expect(trimestreDe(HOY)).toEqual({ etiqueta: "T4 2026", rango: { desde: "2026-10-01", hasta: HOY } });
    expect(trimestreDe("2027-02-10").etiqueta).toBe("T1 2027");
    const v = pintar();
    expect(texto(v.getByTestId("filter-periodo-mes"))).toBe("Diciembre 2026");
    fireEvent.click(v.getByTestId("filter-periodo-trimestre"));
    expect(texto(v.getByTestId("sankey-kpi-cobrado"))).toBe("$1.100.000");
    expect(texto(v.getByTestId("sankey-row-vencido"))).toContain("$120.000");
    expect(texto(v.getByTestId("sankey-row-por-cobrar"))).toContain("$75.000");
    v.unmount();
  });
});

describe("Ingresos · cuotas vencidas y permiso", () => {
  it("lista las vencidas, de la más vieja a la más nueva, y «Renovar» pasa la cuota", () => {
    const onRenovar = vi.fn();
    const v = pintar({ onRenovar });
    expect(v.getAllByTestId("ingresos-vencida").map((f) => texto(f).includes("Alumno v1"))).toEqual([true, false]);
    fireEvent.click(v.getByLabelText("Renovar cuota de Alumno v1"));
    expect(onRenovar).toHaveBeenCalledWith(CUOTAS[0]);
    v.unmount();
  });

  it("si falla el detalle, los totales quedan y se ofrece reintentar", () => {
    const onReintentar = vi.fn();
    const v = pintar({ detalle: { ingresos: null, cuotas: [], fallo: true, onReintentar } });
    expect(texto(v.getByTestId("sankey-kpi-cobrado"))).toBe("$800.000");
    fireEvent.click(v.getByTestId("btn-reintentar-ingresos-detalle"));
    expect(onReintentar).toHaveBeenCalledTimes(1);
    v.unmount();
  });

  it("sin permiso financiero no hay montos, reparto, vencidas ni detalle", () => {
    const v = pintar({ kpis: { ...KPIS, cobrado: null, porCobrar: null, vencido: null, facturado: null }, onPlanes: () => {} });
    expect(texto(v.container)).not.toMatch(/\$\d/);
    expect(texto(v.getByTestId("sankey-kpi-cobrado"))).toContain("***");
    expect(v.getByTestId("ingresos-sin-permiso")).toBeTruthy();
    for (const id of ["ingresos-por-actividad", "ingresos-vencidas", "ingresos-detalle"]) {
      expect(v.queryByTestId(id)).toBeNull();
    }
    expect(v.queryByText("Planes y precios")).toBeNull();
    v.unmount();
  });
});
