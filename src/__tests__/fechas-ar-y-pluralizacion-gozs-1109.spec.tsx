// GOZS-1109 B-2 / B-3 / pluralización: fechas relativas en hora argentina (también 21:00–23:59 ART,
// cuando en UTC ya es el día siguiente), etiqueta de mes de "Cobrado", "Membresía vigente" del
// dashboard y subtítulos de /studio/cobros en singular.
process.env.TZ = "UTC"; // máquina/servidor en UTC: donde el cálculo sin America/Buenos_Aires se corre de día.

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { diasCalendarioAr } from "@/lib/clases";
import { etiquetaMesCortoAr, crearKpisNegocioVacios, type KpisNegocio } from "@/lib/kpis-negocio";
import { diasDesde, tiempoRelativo, ParaRevisarHoy } from "@/components/coach/para-revisar-hoy";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { RetentionKpiCards } from "@/components/coach/retention-kpi-cards";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";

// Viernes 04/12/2026 en ART (UTC-3).
const MANANA_04_12 = new Date("2026-12-04T10:00:00-03:00");
const NOCHE_04_12 = new Date("2026-12-04T22:30:00-03:00"); // 01:30 UTC del 05/12
const CASI_MEDIANOCHE_04_12 = new Date("2026-12-04T23:59:00-03:00");
const NOCHE_30_11 = new Date("2026-11-30T21:00:00-03:00"); // 00:00 UTC del 01/12

function cobro(p: Partial<CobroItem>): CobroItem {
  return {
    id: "c-1",
    alumnoId: "a-1",
    alumnoNombre: "Alumno Vencida",
    alumnoEmail: "a@test.local",
    alumnoTelefono: null,
    contratacionId: "k-1",
    servicioNombre: "Funcional",
    actividad: "FUNCIONAL",
    monto: 40000,
    diaVencimiento: 3,
    fechaVencimiento: "2026-12-03",
    estado: "VENCIDO",
    ...p,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("diasCalendarioAr: días de calendario en America/Argentina/Buenos_Aires", () => {
  it("fecha sin hora del 03/12 vista el 04/12 es 1 día (mañana, noche y 23:59 ART)", () => {
    for (const ahora of [MANANA_04_12, NOCHE_04_12, CASI_MEDIANOCHE_04_12]) {
      expect(diasCalendarioAr("2026-12-03", ahora)).toBe(1);
      expect(diasCalendarioAr("2026-12-04", ahora)).toBe(0);
    }
  });

  it("sesión del 03/12 a las 23:30 ART (02:30 UTC del 04/12) es ayer, no hoy", () => {
    expect(diasCalendarioAr("2026-12-04T02:30:00Z", MANANA_04_12)).toBe(1);
    expect(diasCalendarioAr("2026-12-04T02:30:00Z", NOCHE_04_12)).toBe(1);
  });

  it("sesión del 04/12 a las 22:00 ART (01:00 UTC del 05/12) es hoy a las 22:30 ART", () => {
    expect(diasCalendarioAr("2026-12-05T01:00:00Z", NOCHE_04_12)).toBe(0);
  });

  it("devuelve null con fecha vacía o inválida", () => {
    expect(diasCalendarioAr(undefined, MANANA_04_12)).toBeNull();
    expect(diasCalendarioAr("no-es-fecha", MANANA_04_12)).toBeNull();
  });
});

describe("B-3 Para revisar hoy: cuota vencida el 03/12 vista el 04/12", () => {
  it("diasDesde da 1 a cualquier hora del 04/12 ART (antes: 0 → 'Cuota vencida hoy')", () => {
    for (const ahora of [MANANA_04_12, NOCHE_04_12, CASI_MEDIANOCHE_04_12]) {
      expect(diasDesde("2026-12-03", ahora)).toBe(1);
    }
  });

  it("tiempoRelativo marca 'Ayer' a la noche ART para un evento del 03/12", () => {
    expect(tiempoRelativo("2026-12-03T20:00:00-03:00", NOCHE_04_12)).toMatch(/^Ayer, 20:00$/);
    expect(tiempoRelativo("2026-12-04T21:15:00-03:00", NOCHE_04_12)).toMatch(/^Hoy, 21:15$/);
  });

  it("la fila renderizada dice 'Cuota vencida hace 1 día', no 'Cuota vencida hoy'", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOCHE_04_12);
    const html = renderToStaticMarkup(<ParaRevisarHoy isLiveMode molestias={[]} cuotasVencidas={[cobro({})]} />);
    expect(html).toContain("Cuota vencida hace 1 día");
    expect(html).not.toContain("Cuota vencida hoy");
  });
});

describe("B-3 Inicio: tarjeta 'Cobrado' con filtro Mes", () => {
  it("etiquetaMesCortoAr da 'dic' el 04/12 (incluido 23:59 ART) y 'nov' el 30/11 a las 21:00 ART", () => {
    expect(etiquetaMesCortoAr(MANANA_04_12)).toBe("dic");
    expect(etiquetaMesCortoAr(CASI_MEDIANOCHE_04_12)).toBe("dic");
    expect(etiquetaMesCortoAr(NOCHE_30_11)).toBe("nov");
  });

  it("el badge del Cobrado dice 'dic' en diciembre, no 'nov' fijo", () => {
    vi.useFakeTimers();
    vi.setSystemTime(MANANA_04_12);
    const html = renderToStaticMarkup(
      <BusinessKpiStrip kpis={crearKpisNegocioVacios("ADMIN")} rol="ADMIN" periodo="mes" alumnosAlDia={1} totalAlumnos={4} />,
    );
    expect(html).toContain(">dic<");
    expect(html).not.toContain(">nov<");
    expect(html).toContain("1 de 4");
  });
});

describe("B-2 /studio/dashboard: membresía vigente = alumnos al día", () => {
  it("con 4 en cartera y 1 al día muestra '1 con membresía vigente', nunca '4 con membresía vigente'", () => {
    const kpis: KpisNegocio = {
      ...crearKpisNegocioVacios("ADMIN"),
      alumnos_activos: 4,
      cantActivas: 4,
      alumnos_al_dia: 1,
      alumnosAlDia: 1,
    };
    const html = renderToStaticMarkup(
      <RetentionKpiCards
        metricas={{ cantActivas: 4, cantSinPlanEntrenamiento: 0, cantClientesPerdidosMes: 0 }}
        kpis={kpis}
        onAssignPlanClick={() => {}}
      />,
    );
    expect(html).toContain('data-testid="kpi-cant-activas"');
    expect(html).toMatch(/data-testid="kpi-membresia-vigente"[^>]*>1<\/span> con membresía vigente/);
    expect(html).not.toMatch(/>4<\/span>\s*<span[^>]*>con membresía vigente/);
  });
});

describe("Pluralización de subtítulos en /studio/cobros", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(MANANA_04_12);
    useCobrosStore.setState({
      cobros: [
        cobro({ id: "c-pagado", alumnoId: "a-pagado", contratacionId: "k-pagado", estado: "PAGADO", fechaVencimiento: "2027-01-01" }),
        cobro({ id: "c-pend", alumnoId: "a-pend", contratacionId: "k-pend", estado: "PENDIENTE", fechaVencimiento: "2026-12-06" }),
      ],
    } as never);
  });

  it("con valores 1 se lee '1 pago este mes', '1 cuota próxima a vencer' y '1 alumno al día'", () => {
    const kpis: KpisNegocio = {
      ...crearKpisNegocioVacios("ADMIN"),
      alumnos_al_dia: 1,
      alumnosAlDia: 1,
    };
    const html = renderToStaticMarkup(<CobrosPanel kpis={kpis} />).replace(/<!-- -->/g, "");
    expect(html).toContain("1 pago este mes");
    expect(html).toContain("1 cuota próxima a vencer");
    expect(html).toMatch(/1 alumno al día/);
    expect(html).not.toMatch(/\b1 pagos\b|\b1 cuotas\b|\b1 alumnos al día/);
  });
});
