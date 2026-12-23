import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio/cobros",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});

vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

import { CobrosPanel } from "@/components/coach/cobros-panel";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import {
  esCobroVencido,
  filasCobrosPorContrato,
  mapearCobrosDataset,
  useCobrosStore,
  vencimientoVisible,
  vigenciaTrasPagar,
  type FiltroCobros,
} from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { CobrosSupabaseDataset } from "@/services/cobros-service";
import type { Cobro, Contratacion, Pago } from "@/types/database.types";

/**
 * GOZS-1485: en Cobros, «Vence» es el vencimiento vigente de la cuota (último ciclo), no la fecha
 * de alta ni la del primer pago; y los filtros «Vencidos» / «Por vencer» usan esa misma fecha.
 */

const HOY = "2026-12-14";
const ALUMNO = "00000000-0000-4000-8000-0000000a1485";
const CONTRATO = "00000000-0000-4000-8000-0000000c1485";

function cuota(id: string, venc: string, estado: "PAGADO" | "PENDIENTE"): Cobro {
  return {
    id,
    contratacion_id: CONTRATO,
    alumno_id: ALUMNO,
    periodo: `${venc.slice(0, 7)}-01`,
    monto: 50_000,
    fecha_vencimiento: venc,
    estado,
    concepto: "Funcional 3x",
    notas: null,
    created_at: `${venc}T12:00:00Z`,
    updated_at: `${venc}T12:00:00Z`,
  } as unknown as Cobro;
}

function pago(id: string, cobroId: string, fecha: string): Pago {
  return {
    id,
    contratacion_id: CONTRATO,
    alumno_id: ALUMNO,
    cobro_id: cobroId,
    monto: 50_000,
    monto_cobrado: 50_000,
    monto_lista: 50_000,
    estado: "CONFIRMADO",
    medio_pago: "TRANSFERENCIA",
    confirmado_at: `${fecha}T12:00:00Z`,
    created_at: `${fecha}T12:00:00Z`,
    nota: null,
  } as unknown as Pago;
}

function contrato(fechaFin: string): Contratacion {
  return {
    id: CONTRATO,
    alumno_id: ALUMNO,
    tipo_servicio: "PRESENCIAL",
    estado: "VENCIDA",
    dia_vencimiento: 3,
    fecha_inicio: "2026-10-03",
    fecha_fin: fechaFin,
    plan_membresia_id: null,
    actividad: "FUNCIONAL",
    precio_pactado: 50_000,
  } as unknown as Contratacion;
}

/** Alta el 2026-10-03 (pagada), ciclo de noviembre pagado; la cuota de diciembre vence el 2026-12-03. */
const DATASET_GHERKIN: CobrosSupabaseDataset = {
  cobros: [
    cuota("c-oct", "2026-10-03", "PAGADO"),
    cuota("c-nov", "2026-11-03", "PAGADO"),
    cuota("c-dic", "2026-12-03", "PENDIENTE"),
  ],
  contrataciones: [contrato("2026-12-03")],
  planesMembresia: [],
  alumnoActividades: [],
  pagos: [pago("p-oct", "c-oct", "2026-10-03"), pago("p-nov", "c-nov", "2026-11-03")],
};

/** Escenario trampa: varios pagos registrados y la vigencia ya corrida al último ciclo. */
const DATASET_VARIOS_PAGOS: CobrosSupabaseDataset = {
  ...DATASET_GHERKIN,
  cobros: [cuota("c-oct", "2026-10-03", "PAGADO"), cuota("c-nov", "2026-11-03", "PAGADO")],
  contrataciones: [{ ...contrato("2026-12-03"), estado: "POR_VENCER" } as unknown as Contratacion],
};

function cargar(dataset: CobrosSupabaseDataset) {
  const perfiles = [{ id: ALUMNO, nombre_completo: "Vera Vence", email: "vera@test.local", telefono: null }];
  useCobrosStore.setState({
    cobros: mapearCobrosDataset(dataset, perfiles).cobros,
    isLiveMode: true,
    cargando: false,
    error: null,
    filtroEstado: "TODOS",
  });
}

function renderCobros(filtro: FiltroCobros) {
  return renderToStaticMarkup(
    <CobrosPanel kpis={crearKpisNegocioVacios("ENTRENADOR")} isLiveMode={true} userRole="ENTRENADOR" initialFiltroEstado={filtro} />,
  );
}

function filas(html: string): string[] {
  return html.split('data-testid="cobro-row"').slice(1);
}

describe("GOZS-1485: Cobros — «Vence» muestra el vencimiento vigente de la cuota", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${HOY}T15:00:00Z`));
    useCoachStudioStore.setState({ alumnos: [], contrataciones: [], isLiveDatabase: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("GIVEN alta el 2026-10-03 y cuota que vence el 2026-12-03 WHEN abro Cobros THEN «Vence» muestra 3 dic 2026", () => {
    cargar(DATASET_GHERKIN);
    const fila = filas(renderCobros("TODOS")).find((f) => f.includes("Vera Vence"));
    expect(fila).toBeDefined();
    expect(fila).toContain("3 dic 2026");
    expect(fila).not.toContain("3 oct 2026");
    expect(fila).not.toContain("3 nov 2026");
  });

  it("GIVEN ese mismo alumno WHEN filtro «Vencidos» con hoy 2026-12-14 THEN aparece en la lista (y no en «Por vencer» ni «Pagados»)", () => {
    cargar(DATASET_GHERKIN);
    expect(filas(renderCobros("VENCIDOS")).some((f) => f.includes("Vera Vence") && f.includes("3 dic 2026"))).toBe(true);
    expect(filas(renderCobros("PENDIENTES")).some((f) => f.includes("Vera Vence"))).toBe(false);
    expect(filas(renderCobros("PAGADOS")).some((f) => f.includes("Vera Vence"))).toBe(false);
  });

  it("TRAMPA: GIVEN un alumno con varios pagos registrados WHEN abro Cobros THEN «Vence» es el del último ciclo, no el del primer pago ni la fecha de alta", () => {
    cargar(DATASET_VARIOS_PAGOS);
    const filasAlumno = filas(renderCobros("TODOS")).filter((f) => f.includes("Vera Vence"));
    expect(filasAlumno).toHaveLength(1);
    expect(filasAlumno[0]).toContain("3 dic 2026");
    expect(filasAlumno[0]).not.toContain("3 oct 2026");
    // La celda «Vence», exacta: el 3 de noviembre sí aparece en la fila, como fecha del último pago.
    expect(filasAlumno[0]!.match(/class="block s-t-num text-foreground">([^<]*)</)?.[1]).toBe("3 dic 2026");
  });

  it("GIVEN cualquier fila WHEN se filtra «Vencidos» o «Por vencer» THEN el filtro usa la misma fecha que muestra «Vence»", () => {
    cargar(DATASET_GHERKIN);
    for (const fila of filasCobrosPorContrato(useCobrosStore.getState().cobros)) {
      const vence = vencimientoVisible(fila);
      if (fila.estado === "PAGADO") continue;
      // En una cuota impaga «Vence» es su propio vencimiento, el que evalúan los filtros.
      expect(vence).toBe(fila.fechaVencimiento);
      expect(esCobroVencido(fila, HOY)).toBe(vence < HOY);
    }
  });
});

describe("GOZS-1485: registrar un pago en la sesión corre «Vence» al ciclo siguiente", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${HOY}T15:00:00Z`));
    useCoachStudioStore.setState({ alumnos: [], contrataciones: [], isLiveDatabase: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("vigenciaTrasPagar: solo la cuota del ciclo vigente corre la vigencia, anclada al día de vencimiento", () => {
    // Cuota del alta: vence antes de la vigencia → no la mueve.
    expect(vigenciaTrasPagar({ fechaVencimiento: "2026-10-03", vigenciaHasta: "2026-11-03", diaVencimiento: 3 })).toBeNull();
    // Cuota del ciclo (vence en la vigencia) → un mes desde la fecha que vencía.
    expect(vigenciaTrasPagar({ fechaVencimiento: "2026-12-03", vigenciaHasta: "2026-12-03", diaVencimiento: 3 })).toBe("2027-01-03");
    // Fin de mes: el día 31 se recorta al último día del mes siguiente.
    expect(vigenciaTrasPagar({ fechaVencimiento: "2027-01-31", vigenciaHasta: "2027-01-31", diaVencimiento: 31 })).toBe("2027-02-28");
    // Sin vigencia conocida no inventa una fecha.
    expect(vigenciaTrasPagar({ fechaVencimiento: "2026-12-03", vigenciaHasta: undefined, diaVencimiento: 3 })).toBeNull();
  });

  it("GIVEN la cuota de diciembre vencida WHEN registro el pago THEN «Vence» pasa a 3 ene 2027 y sale de «Vencidos»", async () => {
    cargar(DATASET_GHERKIN);
    await useCobrosStore.getState().registrarPago({
      contratacionId: CONTRATO,
      cobroId: "c-dic",
      monto: 50_000,
      medioPago: "TRANSFERENCIA",
    });
    const fila = filas(renderCobros("TODOS")).find((f) => f.includes("Vera Vence"));
    expect(fila).toContain("3 ene 2027");
    expect(fila).not.toContain("3 dic 2026");
    expect(filas(renderCobros("VENCIDOS")).some((f) => f.includes("Vera Vence"))).toBe(false);
  });
});
