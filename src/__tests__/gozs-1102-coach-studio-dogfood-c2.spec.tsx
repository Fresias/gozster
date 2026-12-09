import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1102 (Dogfood Corrida #2): B-N1, A-N1, B-N2 y B-N3 en Coach Studio.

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
import {
  calcularKpisCobrosLocales,
  esCobroPorVencer,
  esCobroVencido,
  fechaCortaPagoAR,
  hoyIsoAR,
  mananaIsoAR,
  resolverKpisCobros,
} from "@/components/coach/cobros-fechas";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { IslaMetricas1RM } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import type { EstadoAlumno, LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import type { Perfil } from "@/types/database.types";

const ALU_PAGO = "11111111-1111-4111-8111-111111111111";
const ALU_PEND = "22222222-2222-4222-8222-222222222222";
const ALU_SIN_PLAN = "33333333-3333-4333-8333-333333333333";

// 22:30 del 3/12/2026 en Argentina = 01:30 del 4/12/2026 en UTC.
const NOCHE_AR = new Date("2026-12-04T01:30:00Z");

function cobro(over: Partial<CobroItem>): CobroItem {
  return {
    id: over.contratacionId ?? "c",
    alumnoId: ALU_PAGO,
    alumnoNombre: "Alumno Prueba",
    alumnoEmail: "alumno@ejemplo.test",
    alumnoTelefono: null,
    contratacionId: "c",
    servicioNombre: "Funcional",
    actividad: "FUNCIONAL",
    monto: 50000,
    diaVencimiento: 3,
    fechaVencimiento: "2026-12-03",
    estado: "PENDIENTE",
    ...over,
  } as CobroItem;
}

const COBROS_GHERKIN: CobroItem[] = [
  cobro({
    alumnoId: ALU_PAGO,
    alumnoNombre: "Paula Pagó",
    contratacionId: "cont-pagado",
    estado: "PAGADO",
    fechaVencimiento: "2026-12-01",
    ultimoPago: {
      id: "pago-1",
      monto: 50000,
      medioPago: "TRANSFERENCIA",
      fechaPago: "2026-12-04T01:00:00Z",
      confirmadoPor: "Coach",
    },
  }),
  cobro({
    alumnoId: ALU_PEND,
    alumnoNombre: "Pedro Pendiente",
    contratacionId: "cont-pendiente",
    estado: "PENDIENTE",
    fechaVencimiento: "2026-12-03",
  }),
];

function texto(html: string, testId: string): string {
  const m = html.match(new RegExp(`data-testid="${testId}"[^>]*>([\\s\\S]*?)</(p|button|span)>`));
  return (m?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/<!-- -->/g, "").replace(/\s+/g, " ").trim();
}

function conTZ<T>(tz: string, fn: () => T): T {
  const previa = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (previa === undefined) delete process.env.TZ;
    else process.env.TZ = previa;
  }
}

function renderCobros(): string {
  useCobrosStore.setState({ cobros: COBROS_GHERKIN, isLiveMode: true, filtroEstado: "TODOS" });
  return renderToStaticMarkup(
    <CobrosPanel kpis={crearKpisNegocioVacios("ENTRENADOR")} isLiveMode userRole="ENTRENADOR" />,
  );
}

describe("GOZS-1102 A-N1: fechas de Cobros en hora Argentina", () => {
  it("GIVEN las 22:30 ART WHEN se calcula hoy THEN es el día AR, no el UTC", () => {
    expect(NOCHE_AR.toISOString().slice(0, 10)).toBe("2026-12-04");
    expect(hoyIsoAR(NOCHE_AR)).toBe("2026-12-03");
    expect(mananaIsoAR(NOCHE_AR)).toBe("2026-12-04");
    expect(mananaIsoAR(new Date("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
  });

  it("GIVEN un pago a las 22:00 ART WHEN se formatea la fecha corta THEN muestra el día AR en cualquier TZ del proceso", () => {
    const iso = "2026-12-04T01:00:00Z";
    expect(conTZ("UTC", () => fechaCortaPagoAR(iso))).toBe("3 dic");
    expect(conTZ("America/Argentina/Buenos_Aires", () => fechaCortaPagoAR(iso))).toBe("3 dic");
  });

  it("GIVEN cualquier cobro WHEN se clasifica THEN Vencidos y Por vencer son disjuntos", () => {
    const hoy = "2026-12-03";
    const casos = [
      cobro({ estado: "PENDIENTE", fechaVencimiento: "2026-12-02" }),
      cobro({ estado: "PENDIENTE", fechaVencimiento: "2026-12-03" }),
      cobro({ estado: "PENDIENTE", fechaVencimiento: "2026-12-10" }),
      cobro({ estado: "VENCIDO", fechaVencimiento: "2026-12-10" }),
      cobro({ estado: "PAGADO", fechaVencimiento: "2026-11-01" }),
    ];
    for (const c of casos) {
      expect(esCobroVencido(c, hoy) && esCobroPorVencer(c, hoy)).toBe(false);
    }
    expect(casos.map((c) => esCobroVencido(c, hoy))).toEqual([true, false, false, true, false]);
    expect(casos.map((c) => esCobroPorVencer(c, hoy))).toEqual([false, true, true, false, false]);
  });
});

describe("GOZS-1102 B-N1: KPIs de Cobros para ENTRENADOR", () => {
  it("GIVEN propKpis.cobrado === null WHEN se resuelven los KPIs THEN usa los cobros visibles", () => {
    const locales = calcularKpisCobrosLocales(COBROS_GHERKIN, "2026-12-03");
    const r = resolverKpisCobros(crearKpisNegocioVacios("ENTRENADOR"), locales, {
      cobrado: 0,
      porCobrar: 0,
      vencido: 0,
      alumnosAlDia: 0,
      alumnosMorosos: 0,
    });
    expect(r).toMatchObject({ cobrado: 50000, porCobrar: 50000, vencido: 0, tasaCobroPct: 50 });
  });

  it("GIVEN propKpis de ADMIN con montos WHEN hay deltas optimistas THEN mantiene propKpis + deltas", () => {
    const admin = { ...crearKpisNegocioVacios("ADMIN"), cobrado: 100000, porCobrar: 50000, vencido: 50000 };
    const locales = calcularKpisCobrosLocales(COBROS_GHERKIN, "2026-12-03");
    const r = resolverKpisCobros(admin, locales, {
      cobrado: 50000,
      porCobrar: 50000,
      vencido: 0,
      alumnosAlDia: 0,
      alumnosMorosos: 0,
    });
    expect(r).toMatchObject({ cobrado: 150000, porCobrar: 0, vencido: 50000, tasaCobroPct: 75 });
  });
});

describe("GOZS-1102 Gherkin 1: /studio/cobros SSR + hidratación", () => {
  beforeEach(() => {
    seedCobrosStore();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOCHE_AR);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("GIVEN 2 cobros de $50.000 y propKpis.cobrado null WHEN se renderiza THEN KPIs reales, 'hoy' y tabs disjuntos", () => {
    const html = conTZ("UTC", renderCobros);

    expect(texto(html, "kpi-ingresos-mes")).toBe("$50.000");
    expect(texto(html, "kpi-cobranza-pendiente")).toBe("$50.000");
    expect(texto(html, "kpi-tasa-cobranza")).toBe("50%");
    expect(texto(html, "filtro-vencidos-btn")).toBe("Vencidos 0");
    expect(texto(html, "filtro-pendientes-btn")).toBe("Por vencer 1");
    expect(html).toContain(">hoy<");
    expect(html).not.toContain(">ayer<");
  });

  it("GIVEN servidor en UTC y navegador en ART WHEN se renderiza THEN el HTML es idéntico (sin React #418)", () => {
    const offsetUtc = conTZ("UTC", () => new Date().getTimezoneOffset());
    const offsetAr = conTZ("America/Argentina/Buenos_Aires", () => new Date().getTimezoneOffset());
    // Garantiza que el cambio de TZ del proceso realmente surte efecto en este runtime.
    expect(offsetUtc).not.toBe(offsetAr);

    const ssr = conTZ("UTC", renderCobros);
    const csr = conTZ("America/Argentina/Buenos_Aires", renderCobros);
    expect(csr).toBe(ssr);
    expect(ssr).toContain("3 dic");
  });
});

function perfil(id: string, nombre: string): Perfil {
  return {
    id,
    nombre_completo: nombre,
    email: `${id.slice(0, 4)}@ejemplo.test`,
    telefono: null,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    fecha_vencimiento_cuota: null,
    profesor_asignado_id: null,
    fecha_baja: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  } as unknown as Perfil;
}

function estadoVista(alumno_id: string, e: EstadoAlumno["estado"], al_dia: boolean): EstadoAlumno {
  return { alumno_id, estado: e, al_dia, fecha_vencimiento: "2026-12-31", cobros_vencidos: 0 } as EstadoAlumno;
}

describe("GOZS-1102 B-N2 / Gherkin 2: Pago pendiente sin 'Sin plan' y header alineado", () => {
  beforeEach(() => {
    seedCobrosStore();
  });

  it("GIVEN un alumno PENDIENTE y otro sin plan WHEN se ve /studio THEN Pago pendiente cuenta solo al de deuda real", () => {
    const dataset: LiveSupabaseDataset = {
      alumnos: [perfil(ALU_PAGO, "Ana AlDía"), perfil(ALU_PEND, "Pedro Pendiente"), perfil(ALU_SIN_PLAN, "Sara SinPlan")],
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
      estadosAlumno: [estadoVista(ALU_PAGO, "AL_DIA", true), estadoVista(ALU_PEND, "PENDIENTE", false)],
    };
    const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} coachName="Coach" />);
    const chip = (id: string) =>
      (html.match(new RegExp(`data-testid="${id}"[^>]*>(.*?)</button>`))?.[1] ?? "").replace(/<[^>]+>/g, "").trim();

    expect(chip("chip-filtro-pago-pendiente")).toBe("Pago pendiente 1");
    expect(chip("chip-filtro-al-dia")).toBe("Al día 1");
  });

  it("GIVEN perfil ACTIVA con cobro PENDIENTE WHEN se abre la ficha THEN el header dice 'Pago pendiente', nunca 'Al día'", () => {
    const alumno = perfil(ALU_PEND, "Pedro Pendiente");
    useCobrosStore.setState({
      cobros: [cobro({ alumnoId: ALU_PEND, contratacionId: "cont-pendiente", estado: "PENDIENTE" })],
    });
    useCoachStudioStore.setState({ selectedAlumnoId: alumno.id });
    const props: StudentDetailProps = {
      alumno,
      activeTab: "rutina_actual",
      onTabChange: vi.fn(),
      onBack: vi.fn(),
      rutinaActiva: null,
      historialPlanes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejerciciosCatalogo: [],
      onOpenHistoricalLoads: vi.fn(),
      onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
      isOffline: false,
      onOpenChat: vi.fn(),
    };
    const html = renderToStaticMarkup(<StudentDetail {...props} />);
    const header = html.substring(
      html.indexOf('data-testid="student-detail-header"'),
      html.indexOf('data-testid="student-detail-modular-canvas"'),
    );

    const badge = header.match(/data-testid="badge-estado-pago"[^>]*>([^<]*)</)?.[1];
    expect(badge).toBe("Pago pendiente");
    expect(header).not.toContain(">Al día<");
  });
});

describe("GOZS-1102 B-N3 / Gherkin 3: Fuerza y progreso sin ejercicios fantasma", () => {
  it("GIVEN registros reales de 3 ejercicios el mismo día WHEN se renderiza THEN muestra esos 3 y nunca Press Militar", () => {
    const fecha = "2026-12-01T10:00:00Z";
    const historial = [
      {
        sesion: { id: "ses-1", fecha },
        series: [
          { id: "s1", ejercicio_id: "ej-press", ejercicioNombre: "Press Plano con Barra", peso_kg: 60, reps_hechas: 8 },
          { id: "s2", ejercicio_id: "ej-remo", ejercicioNombre: "Remo Inclinado Agarre Prono con Barra", peso_kg: 50, reps_hechas: 10 },
          { id: "s3", ejercicio_id: "ej-sent", ejercicioNombre: "Sentadilla con Barra", peso_kg: 80, reps_hechas: 6 },
        ],
      },
    ];
    const html = renderToStaticMarkup(
      <IslaMetricas1RM historialCargas={historial as any} isCollapsed={false} onToggleCollapse={vi.fn()} />,
    );

    expect(html).toContain("Press Plano con Barra");
    expect(html).toContain("Remo Inclinado Agarre Prono con Barra");
    expect(html).toContain("Sentadilla con Barra");
    expect(html).not.toContain("Press Militar");
    expect(html).not.toContain("Peso Muerto");
  });
});

