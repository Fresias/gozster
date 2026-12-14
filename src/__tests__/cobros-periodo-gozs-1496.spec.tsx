import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";

// Hoy: lunes 14/12/2026 al mediodía AR.
const HOY = vi.hoisted(() => new Date("2026-12-14T12:00:00-03:00"));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});

import { CobrosPanel } from "@/components/coach/cobros-panel";
import { useCobrosStore } from "@/store/use-cobros-store";
import { rangoPeriodoCobros, totalCobradoEnRango } from "@/lib/kpis-negocio";

// Pagos confirmados: montos distintos por período para que cada suma sea inequívoca.
const PAGOS = [
  { id: "p-hoy", monto: 1_000, montoCobrado: 1_000, fechaPago: "2026-12-14T10:00:00-03:00" }, // semana, mes, 3 meses
  { id: "p-dic", monto: 2_000, montoCobrado: 2_000, fechaPago: "2026-12-02T10:00:00-03:00" }, // mes, 3 meses
  // Trampa: 30/11 23:30 AR = 01/12 02:30 UTC. Es de noviembre, no del mes en curso.
  { id: "p-trampa", monto: 4_000, montoCobrado: 4_000, fechaPago: "2026-12-01T02:30:00Z" }, // 3 meses
  { id: "p-oct", monto: 8_000, montoCobrado: 8_000, fechaPago: "2026-10-01T09:00:00-03:00" }, // 3 meses (borde)
  { id: "p-sep", monto: 16_000, montoCobrado: 16_000, fechaPago: "2026-09-30T23:30:00-03:00" }, // fuera
];

describe("GOZS-1496: totales de Cobros por período (cortes en hora AR)", () => {
  it("rangoPeriodoCobros: semana lunes a domingo, mes calendario y 'trimestre' = mes en curso + 2 anteriores", () => {
    expect(rangoPeriodoCobros("semana", HOY)).toEqual({ desde: "2026-12-14", hasta: "2026-12-20" });
    expect(rangoPeriodoCobros("mes", HOY)).toEqual({ desde: "2026-12-01", hasta: "2026-12-31" });
    expect(rangoPeriodoCobros("trimestre", HOY)).toEqual({ desde: "2026-10-01", hasta: "2026-12-31" });
    // Cruce de año, y un instante que en UTC ya es febrero pero en AR sigue siendo 31/01.
    expect(rangoPeriodoCobros("trimestre", new Date("2027-02-01T01:00:00Z"))).toEqual({
      desde: "2026-11-01",
      hasta: "2027-01-31",
    });
  });

  it("TRAMPA: un pago del último día del mes anterior a las 23:30 AR no cuenta en el mes actual", () => {
    expect(totalCobradoEnRango(PAGOS, rangoPeriodoCobros("mes", HOY))).toEqual({ total: 3_000, cantidad: 2 });
    expect(totalCobradoEnRango(PAGOS, rangoPeriodoCobros("mes", new Date("2026-11-20T12:00:00-03:00")))).toEqual({
      total: 4_000,
      cantidad: 1,
    });
  });

  it("semana y trimestre suman solo los pagos del rango", () => {
    expect(totalCobradoEnRango(PAGOS, rangoPeriodoCobros("semana", HOY))).toEqual({ total: 1_000, cantidad: 1 });
    expect(totalCobradoEnRango(PAGOS, rangoPeriodoCobros("trimestre", HOY))).toEqual({ total: 15_000, cantidad: 4 });
  });

  it("usa el monto cobrado (con descuento) y, si falta, el monto del pago", () => {
    const rango = { desde: "2026-12-01", hasta: "2026-12-31" };
    expect(
      totalCobradoEnRango(
        [
          { monto: 10_000, montoCobrado: 7_000, fechaPago: "2026-12-05T12:00:00-03:00" },
          { monto: 500, fechaPago: "2026-12-06" },
        ],
        rango,
      ).total,
    ).toBe(7_500);
  });
});

describe("GOZS-1496: selector de período en Cobros", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(HOY);
    seedCobrosStore();
    useCobrosStore.setState({ pagosHistorial: PAGOS, pagosIncompletos: false });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const cobrado = (html: string) =>
    html.match(/data-testid="kpi-ingresos-mes"[^>]*>(?:<[^>]+>)*([^<]+)/)?.[1]?.trim();

  it("GIVEN abro Cobros THEN veo el selector Semana/Mes/Trimestre sobre los totales, en Mes", () => {
    const html = renderToStaticMarkup(<CobrosPanel />);
    expect(html).toContain('data-testid="selector-periodo"');
    expect(html.indexOf('data-testid="selector-periodo"')).toBeLessThan(html.indexOf('data-testid="cobros-kpis"'));
    for (const etiqueta of ["Semana", "Mes", "Trimestre"]) expect(html).toContain(`>${etiqueta}<`);
    expect(html).toMatch(/aria-selected="true"[^>]*>(?:<[^>]+>)*Mes</);
  });

  it("GIVEN abro Cobros WHEN elijo 'Trimestre' THEN el Cobrado refleja los últimos 3 meses", () => {
    const html = renderToStaticMarkup(<CobrosPanel initialPeriodo="trimestre" />);
    expect(cobrado(html)).toBe("$15.000");
    expect(html).toContain("4 pagos en los últimos 3 meses");
  });

  it("GIVEN faltan páginas de pagos WHEN elijo 'Trimestre' THEN no muestra un total parcial", () => {
    useCobrosStore.setState({ pagosIncompletos: true });
    const html = renderToStaticMarkup(<CobrosPanel initialPeriodo="trimestre" />);
    expect(cobrado(html)).toBe("…");
    expect(html).toContain("Cargando pagos…");
    expect(html).not.toContain("$15.000");
  });

  it("la tasa de cobro no cambia con el período (se calcula sobre el mes)", () => {
    const tasa = (html: string) => html.match(/data-testid="kpi-tasa-cobranza"[^>]*>(?:<[^>]+>)*([^<]+)/)?.[1]?.trim();
    const mes = renderToStaticMarkup(<CobrosPanel />);
    const trimestre = renderToStaticMarkup(<CobrosPanel initialPeriodo="trimestre" />);
    expect(tasa(mes)).toMatch(/^\d+%$/);
    expect(tasa(trimestre)).toBe(tasa(mes));
  });

  it("GIVEN elijo 'Semana' THEN el Cobrado refleja solo la semana en curso", () => {
    const html = renderToStaticMarkup(<CobrosPanel initialPeriodo="semana" />);
    expect(cobrado(html)).toBe("$1.000");
    expect(html).toContain("1 pago esta semana");
  });
});
