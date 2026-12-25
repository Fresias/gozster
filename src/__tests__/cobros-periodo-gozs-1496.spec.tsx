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
import { cobradoEnRangoDesdeIngresos, rangoPeriodoCobros, totalCobradoEnRango } from "@/lib/kpis-negocio";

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
    for (const etiqueta of ["Semana", "Mes", "Últimos 3 meses"]) expect(html).toContain(`>${etiqueta}<`);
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

  it("la tasa de cobro es del período elegido: lo cobrado en él sobre eso más lo impago hasta su fin", () => {
    const tasa = (html: string) => html.match(/data-testid="kpi-tasa-cobranza"[^>]*>(?:<[^>]+>)*([^<]+)/)?.[1]?.trim();
    const mes = renderToStaticMarkup(<CobrosPanel />);
    const trimestre = renderToStaticMarkup(<CobrosPanel initialPeriodo="trimestre" />);
    expect(tasa(mes)).toMatch(/^\d+(,\d)? %$/);
    const pesos = (id: string) => {
      const cifra = trimestre.split(`data-testid="${id}"`)[1]!.match(/\$([\d.]+)/)![1]!;
      return Number(cifra.split(".").join(""));
    };
    const [c, p, v] = [pesos("kpi-ingresos-mes"), pesos("kpi-cobranza-pendiente"), pesos("kpi-vencido")];
    expect(c).toBe(15_000);
    expect(tasa(trimestre)).toBe(`${Math.round((c / (c + p + v)) * 100)} %`);
  });

  it("GIVEN elijo 'Semana' THEN el Cobrado refleja solo la semana en curso", () => {
    const html = renderToStaticMarkup(<CobrosPanel initialPeriodo="semana" />);
    expect(cobrado(html)).toBe("$1.000");
    expect(html).toContain("1 pago esta semana");
  });
});

// OPT-12 (GOZS-1657): con el agregado de `kpi_ingresos_mensuales`, semana suma su detalle por día y
// trimestre sus meses, más los pagos registrados en la sesión. Ya no depende de tener todos los pagos.
describe("OPT-12: totales por período desde el agregado del servidor", () => {
  const AGREGADO = {
    desde: "2025-01-01",
    hasta: "2026-12-31",
    anio_ultimo_pago: 2026,
    meses: [
      { mes: "2026-09-01", categoria: "FUNCIONAL" as const, total: 16_000, cantidad: 1, cantidad_positivos: 1 },
      { mes: "2026-10-01", categoria: "FUNCIONAL" as const, total: 8_000, cantidad: 1, cantidad_positivos: 1 },
      // El pago de las 23:30 AR del 30/11 ya viene agrupado en noviembre por el servidor.
      { mes: "2026-11-01", categoria: "BOXEO" as const, total: 4_000, cantidad: 1, cantidad_positivos: 1 },
      { mes: "2026-12-01", categoria: "FUNCIONAL" as const, total: 3_000, cantidad: 2, cantidad_positivos: 2 },
      { mes: "2026-12-01", categoria: "RUTINAS" as const, total: 0, cantidad: 1, cantidad_positivos: 0 },
    ],
    dias: [
      { dia: "2026-12-14", total: 1_000, cantidad: 1 },
      { dia: "2026-12-21", total: 50_000, cantidad: 1 }, // fuera de la semana
    ],
  };
  const LOCAL = { id: "p-local", monto: 500, montoCobrado: 500, fechaPago: "2026-12-15T09:00:00-03:00" };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(HOY);
    seedCobrosStore();
    useCobrosStore.getState().guardarIngresosMensuales("coach|2026", AGREGADO);
    useCobrosStore.setState({ pagosHistorial: [LOCAL], pagosIncompletos: false });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const cobrado = (html: string) =>
    html.match(/data-testid="kpi-ingresos-mes"[^>]*>(?:<[^>]+>)*([^<]+)/)?.[1]?.trim();

  it("cobradoEnRangoDesdeIngresos: semana por días y trimestre por meses, con los pagos locales", () => {
    expect(cobradoEnRangoDesdeIngresos(AGREGADO, rangoPeriodoCobros("semana", HOY), "dia")).toEqual({
      total: 1_000,
      cantidad: 1,
    });
    expect(cobradoEnRangoDesdeIngresos(AGREGADO, rangoPeriodoCobros("trimestre", HOY), "mes", [LOCAL])).toEqual({
      total: 8_000 + 4_000 + 3_000 + 500,
      cantidad: 1 + 1 + 2 + 1 + 1,
    });
  });

  it("GIVEN el agregado WHEN elijo 'Trimestre' THEN el Cobrado suma los 3 meses del agregado y el pago de la sesión", () => {
    const html = renderToStaticMarkup(<CobrosPanel initialPeriodo="trimestre" />);
    expect(cobrado(html)).toBe("$15.500");
  });

  it("GIVEN el agregado WHEN elijo 'Semana' THEN el Cobrado suma los días desde el lunes y el pago de la sesión", () => {
    const html = renderToStaticMarkup(<CobrosPanel initialPeriodo="semana" />);
    expect(cobrado(html)).toBe("$1.500");
    expect(html).toContain("2 pagos esta semana");
  });
});

// OPT-12: las cuotas pagadas llegan de a páginas y las impagas hasta el tope de PostgREST.
describe("OPT-12: más cuotas pagadas a demanda y aviso de tope", () => {
  beforeEach(() => {
    seedCobrosStore();
  });

  it("GIVEN hay más cuotas pagadas THEN se ofrece pedirlas; sin cursor, no", () => {
    useCobrosStore.setState({ cursorCuotasPagadas: { fecha_vencimiento: "2026-01-10", id: "c-1" } });
    expect(renderToStaticMarkup(<CobrosPanel />)).toContain('data-testid="cobros-ver-mas-pagadas"');
    useCobrosStore.setState({ cursorCuotasPagadas: null });
    expect(renderToStaticMarkup(<CobrosPanel />)).not.toContain('data-testid="cobros-ver-mas-pagadas"');
  });

  it("GIVEN las impagas llegaron al tope de 1.000 THEN se avisa que puede haber más; si no, no", () => {
    useCobrosStore.setState({ cuotasImpagasAlTope: true });
    const html = renderToStaticMarkup(<CobrosPanel />);
    expect(html).toContain('data-testid="cobros-aviso-tope-impagas"');
    expect(html).toContain("Hay más de 1.000 cuotas sin pagar");
    useCobrosStore.setState({ cuotasImpagasAlTope: false });
    expect(renderToStaticMarkup(<CobrosPanel />)).not.toContain('data-testid="cobros-aviso-tope-impagas"');
  });
});
