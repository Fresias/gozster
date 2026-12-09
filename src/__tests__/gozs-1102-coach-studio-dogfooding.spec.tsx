import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { CobrosPanel } from "@/components/coach/cobros-panel";
import {
  esCobroPorVencer,
  esCobroVencido,
  fechaCortaPagoAR,
  fechaHoraAR,
  hoyIsoAR,
  tituloMesAR,
} from "@/components/coach/cobros-fechas";
import { tieneDeudaCuota } from "@/components/coach/cuota-estado";
import { progresionPorEjerciciosReales } from "@/components/coach/student-detail/islas/progresion-fallback";
import { derivarBadgeCabeceraPago } from "@/lib/alumno-ficha";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import type { HistoricalLoadEntry } from "@/types/historial";

const base = {
  alumnoTelefono: null,
  servicioNombre: "Funcional 2x",
  actividad: "FUNCIONAL",
  diaVencimiento: 1,
};

describe("A-N1: fechas en America/Argentina/Buenos_Aires", () => {
  it("hoyIsoAR no salta de día a las 22:00 ART (01:00 UTC del día siguiente)", () => {
    expect(hoyIsoAR(new Date("2026-12-04T01:00:00Z"))).toBe("2026-12-03");
    expect(hoyIsoAR(new Date("2026-12-03T15:00:00Z"))).toBe("2026-12-03");
  });

  it("formatea igual con TZ del proceso UTC o Argentina (SSR vs CSR)", () => {
    const original = process.env.TZ;
    const salidas: string[] = [];
    for (const tz of ["UTC", "America/Argentina/Buenos_Aires"]) {
      process.env.TZ = tz;
      salidas.push(
        [
          hoyIsoAR(new Date("2026-12-04T01:30:00Z")),
          fechaCortaPagoAR("2026-12-04T01:30:00Z"),
          tituloMesAR(new Date("2026-12-01T01:00:00Z")),
          fechaHoraAR("2026-12-04T01:30:00Z"),
        ].join("|"),
      );
    }
    process.env.TZ = original;
    expect(salidas[0]).toBe(salidas[1]);
    expect(salidas[0]).toContain("3 dic");
    expect(salidas[0]).toContain("Noviembre de 2026");
  });

  it("esCobroVencido y esCobroPorVencer son disjuntos", () => {
    const hoy = "2026-12-03";
    const casos = [
      { estado: "PENDIENTE", fechaVencimiento: "2026-12-03" },
      { estado: "PENDIENTE", fechaVencimiento: "2026-12-02" },
      { estado: "PENDIENTE", fechaVencimiento: "2026-12-10" },
      { estado: "VENCIDO", fechaVencimiento: "2026-12-10" },
      { estado: "PAGADO", fechaVencimiento: "2026-11-01" },
    ];
    for (const c of casos) {
      expect(esCobroVencido(c, hoy) && esCobroPorVencer(c, hoy)).toBe(false);
    }
    expect(esCobroVencido(casos[0]!, hoy)).toBe(false);
    expect(esCobroPorVencer(casos[0]!, hoy)).toBe(true);
    expect(esCobroVencido(casos[1]!, hoy)).toBe(true);
    expect(esCobroPorVencer(casos[1]!, hoy)).toBe(false);
    expect(esCobroVencido(casos[4]!, hoy)).toBe(false);
  });
});

describe("B-N1: KPIs de Cobros con propKpis.cobrado === null", () => {
  beforeEach(() => {
    const hoy = hoyIsoAR();
    const items: CobroItem[] = [
      {
        ...base,
        id: "c1",
        alumnoId: "a1",
        alumnoNombre: "Ana Pagada",
        alumnoEmail: "ana@example.com",
        contratacionId: "ct1",
        monto: 50000,
        fechaVencimiento: hoy,
        estado: "PAGADO",
        ultimoPago: {
          id: "p1",
          monto: 50000,
          medioPago: "TRANSFERENCIA",
          fechaPago: new Date().toISOString(),
          confirmadoPor: "coach",
        },
      },
      {
        ...base,
        id: "c2",
        alumnoId: "a2",
        alumnoNombre: "Beto Pendiente",
        alumnoEmail: "beto@example.com",
        contratacionId: "ct2",
        monto: 50000,
        fechaVencimiento: hoy,
        estado: "PENDIENTE",
      },
    ];
    useCobrosStore.setState({
      cobros: items,
      isLiveMode: false,
      filtroEstado: "TODOS",
      busqueda: "",
      error: null,
      aviso: null,
      comprobanteActivo: null,
    });
  });

  it("usa los KPIs locales y los tabs quedan Vencidos 0 / Por vencer 1", () => {
    const html = renderToStaticMarkup(
      <CobrosPanel
        kpis={
          {
            cobrado: null,
            porCobrar: null,
            vencido: null,
            tasaCobroPct: null,
          } as never
        }
      />,
    );
    const kpi = (id: string) =>
      new RegExp(`data-testid="${id}"[^>]*>([^<]*)<`).exec(html)?.[1] ?? "";
    expect(kpi("kpi-ingresos-mes")).toMatch(/50\.000/);
    expect(kpi("kpi-cobranza-pendiente")).toMatch(/50\.000/);
    expect(kpi("kpi-vencido")).toMatch(/\$0$/);
    expect(kpi("kpi-tasa-cobranza")).toContain("50%");
    expect(/filtro-vencidos-btn[\s\S]*?0\b/.test(html)).toBe(true);
  });
});

describe("B-N2: Pago pendiente y badge de cabecera", () => {
  it("Sin plan y EN_PAUSA nunca son deuda; PENDIENTE/VENCIDA sí", () => {
    const a = { estado_membresia: "ACTIVA" };
    expect(tieneDeudaCuota({ estado: "SIN_CONTRATACION" }, a, false, true)).toBe(false);
    expect(tieneDeudaCuota({ estado: "EN_PAUSA" }, a, false, true)).toBe(false);
    expect(tieneDeudaCuota(undefined, a, false, true)).toBe(false);
    expect(tieneDeudaCuota({ estado: "PENDIENTE" }, a, false, true)).toBe(true);
    expect(tieneDeudaCuota({ estado: "VENCIDA" }, a, false, true)).toBe(true);
    expect(tieneDeudaCuota({ estado: "ACTIVA" }, a, true, true)).toBe(false);
  });

  it("sin vista usa el perfil y no marca INACTIVA/BAJA", () => {
    expect(tieneDeudaCuota(null, { estado_membresia: "PENDIENTE" }, false, false)).toBe(true);
    expect(tieneDeudaCuota(null, { estado_membresia: "INACTIVA" }, false, false)).toBe(false);
  });

  it("el header nunca dice Al día con cobro PENDIENTE/VENCIDO", () => {
    expect(derivarBadgeCabeceraPago("PENDIENTE", "ACTIVA")).toEqual({
      variant: "warning",
      label: "Pago pendiente",
    });
    expect(derivarBadgeCabeceraPago("VENCIDO", "ACTIVA").label).not.toBe("Al día");
    expect(derivarBadgeCabeceraPago("PAGADO", "ACTIVA").label).toBe("Al día");
    expect(derivarBadgeCabeceraPago("PAGADO", "BAJA").label).toBe("Baja");
  });
});

describe("B-N3: Fuerza y progreso sin ejercicios fantasma", () => {
  const serie = (ejercicioNombre: string, peso_kg: number) =>
    ({ ejercicioNombre, peso_kg, reps_hechas: 8 }) as never;

  it("muestra solo los ejercicios registrados y nunca Press Militar", () => {
    const historial = [
      {
        sesion: { fecha: "2026-12-01" },
        series: [
          serie("Press Plano con Barra", 60),
          serie("Remo Inclinado Agarre Prono con Barra", 50),
          serie("Sentadilla con Barra", 80),
        ],
      },
    ] as unknown as HistoricalLoadEntry[];
    const nombres = progresionPorEjerciciosReales(historial).map((e) => e.nombre);
    expect(nombres.sort()).toEqual(
      ["Press Plano con Barra", "Remo Inclinado Agarre Prono con Barra", "Sentadilla con Barra"].sort(),
    );
    expect(nombres.join(" ")).not.toMatch(/Militar/);
  });

  it("sin historial devuelve vacío y limita a 6", () => {
    expect(progresionPorEjerciciosReales(undefined)).toEqual([]);
    const muchos = [
      { sesion: { fecha: "2026-12-01" }, series: Array.from({ length: 9 }, (_, i) => serie(`Ej ${i}`, 10)) },
    ] as unknown as HistoricalLoadEntry[];
    expect(progresionPorEjerciciosReales(muchos)).toHaveLength(6);
  });
});
