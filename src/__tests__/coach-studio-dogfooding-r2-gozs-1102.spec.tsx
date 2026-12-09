import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import * as React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

// SSR (React 19): los hooks de Zustand leen getState() (AGENTS.md).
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
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { StudentDetail } from "@/components/coach/student-detail";
import { IslaMetricas1RM } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import {
  esCobroPorVencer,
  esCobroVencido,
  fechaCortaPago,
  fechaHoraPago,
  hoyIsoGimnasio,
  resolverKpisCobros,
  tituloMesGimnasio,
} from "@/components/coach/cobros-fechas";
import { badgeEstadoPagoHeader, tieneDeudaReal } from "@/components/coach/estado-cuota";
import { crearKpisNegocioVacios, type KpisNegocio } from "@/lib/kpis-negocio";
import type { CobrosSupabaseDataset } from "@/services/cobros-service";
import type { EstadoAlumno, LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";

const ZONA_AR = "America/Argentina/Buenos_Aires";
// 30/11/2026 22:30 en Argentina = 01/12/2026 01:30 UTC: el borde donde UTC y ART no coinciden de día ni de mes.
const NOCHE_AR = new Date("2026-12-01T01:30:00Z");

const ALU_PAGO = "11111111-1111-4111-8111-111111111111";
const ALU_PEND = "22222222-2222-4222-8222-222222222222";
const ALU_SIN_PLAN = "33333333-3333-4333-8333-333333333333";

function datasetCobrosGherkin(): CobrosSupabaseDataset {
  const base = { concepto: "Funcional 2x", notas: null, created_at: "2026-11-01T12:00:00Z", updated_at: "2026-11-01T12:00:00Z" };
  return {
    cobros: [
      { ...base, id: "cob-pagado", alumno_id: ALU_PAGO, contratacion_id: "con-1", estado: "PAGADO", monto: 50000, periodo: "2026-11", fecha_vencimiento: "2026-11-30" },
      // Vence "hoy" en hora AR; en UTC ya sería "ayer".
      { ...base, id: "cob-pend", alumno_id: ALU_PEND, contratacion_id: "con-2", estado: "PENDIENTE", monto: 50000, periodo: "2026-11", fecha_vencimiento: "2026-11-30" },
    ],
    contrataciones: [],
    planesMembresia: [],
    pagos: [
      {
        id: "pago-1",
        alumno_id: ALU_PAGO,
        cobro_id: "cob-pagado",
        contratacion_id: "con-1",
        estado: "CONFIRMADO",
        medio_pago: "TRANSFERENCIA",
        monto: 50000,
        monto_cobrado: 50000,
        monto_lista: 50000,
        nota: null,
        idempotency_key: "k1",
        confirmado_por: null,
        // 30/11 23:00 ART = 01/12 02:00 UTC.
        confirmado_at: "2026-12-01T02:00:00Z",
        created_at: "2026-12-01T02:00:00Z",
        updated_at: "2026-12-01T02:00:00Z",
      },
    ],
    alumnoActividades: [],
  } as unknown as CobrosSupabaseDataset;
}

const perfilesCobros = [
  { id: ALU_PAGO, nombre_completo: "Paula Paga", email: "paula@ejemplo.test", telefono: null },
  { id: ALU_PEND, nombre_completo: "Pedro Debe", email: "pedro@ejemplo.test", telefono: null },
];

/** KPIs del servidor para ENTRENADOR: sin montos (null). */
function kpisEntrenador(): KpisNegocio {
  return crearKpisNegocioVacios("ENTRENADOR");
}

function resetCobrosStore() {
  useCobrosStore.setState({
    cobros: [],
    planes: [],
    pagosHistorial: [],
    isLiveMode: false,
    filtroEstado: "TODOS",
    busqueda: "",
    error: null,
    aviso: null,
    cargando: false,
    cargarCobros: vi.fn().mockResolvedValue(undefined),
  } as any);
}

function renderPanelEnZona(zona: string): string {
  process.env.TZ = zona;
  resetCobrosStore();
  return renderToString(
    <CobrosPanel
      initialDataset={datasetCobrosGherkin()}
      initialPerfiles={perfilesCobros}
      kpis={kpisEntrenador()}
      isLiveMode
      userRole="ENTRENADOR"
    />,
  );
}

function texto(html: string, testId: string): string {
  const m = html.match(new RegExp(`data-testid="${testId}"[^>]*>([\\s\\S]*?)</(p|button|span|div)>`));
  return (m?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/<!-- -->/g, "").trim();
}

describe("GOZS-1102 · Dogfooding #2 de Coach Studio", () => {
  const tzOriginal = process.env.TZ;

  beforeEach(() => {
    seedCobrosStore();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOCHE_AR);
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = tzOriginal;
  });

  describe("A-N1 · fechas en hora del gimnasio y Vencidos/Por vencer disjuntos", () => {
    it("GIVEN las 22:30 ART WHEN se calcula hoy THEN es el día argentino, no el UTC", () => {
      expect(hoyIsoGimnasio(NOCHE_AR)).toBe("2026-11-30");
      expect(tituloMesGimnasio(NOCHE_AR)).toBe("Noviembre de 2026");
    });

    it("GIVEN un pago a las 23:00 ART WHEN se formatea THEN el día no depende de la zona del proceso", () => {
      for (const zona of ["UTC", ZONA_AR, "Asia/Tokyo"]) {
        process.env.TZ = zona;
        expect(fechaCortaPago("2026-12-01T02:00:00Z")).toBe("30 nov");
        expect(fechaCortaPago("2026-11-30")).toBe("30 nov");
        expect(fechaHoraPago("2026-12-01T02:00:00Z")).toContain("30/11/2026");
        expect(fechaHoraPago("2026-11-30")).toBe("30/11/2026");
      }
    });

    it("GIVEN cobros de cada estado WHEN se clasifican THEN Vencido y Por vencer nunca se solapan", () => {
      const hoy = "2026-11-30";
      const casos = [
        { estado: "PENDIENTE", fechaVencimiento: "2026-11-29" },
        { estado: "PENDIENTE", fechaVencimiento: "2026-11-30" },
        { estado: "PENDIENTE", fechaVencimiento: "2026-12-05" },
        { estado: "VENCIDO", fechaVencimiento: "2026-12-05" },
        { estado: "PAGADO", fechaVencimiento: "2026-11-01" },
      ];
      for (const c of casos) {
        expect(esCobroVencido(c, hoy) && esCobroPorVencer(c, hoy)).toBe(false);
      }
      expect(casos.map((c) => esCobroVencido(c, hoy))).toEqual([true, false, false, true, false]);
      expect(casos.map((c) => esCobroPorVencer(c, hoy))).toEqual([false, true, true, false, false]);
    });

    it("GIVEN el SSR en UTC y la hidratación en ART WHEN se renderiza /studio/cobros de noche THEN el HTML es idéntico (sin React #418)", () => {
      const ssr = renderPanelEnZona("UTC");
      const csr = renderPanelEnZona(ZONA_AR);
      const i = [...ssr].findIndex((ch, idx) => ch !== csr[idx]);
      expect(i === -1 ? "" : csr.slice(Math.max(0, i - 120), i + 120)).toBe(
        i === -1 ? "" : ssr.slice(Math.max(0, i - 120), i + 120),
      );
      expect(csr).toBe(ssr);
      expect(ssr).toContain("Noviembre de 2026");
      expect(ssr).toContain("30 nov");
    });
  });

  describe("Gherkin 1 · /studio/cobros con propKpis.cobrado === null", () => {
    it("GIVEN 2 cobros de $50.000 (1 PAGADO, 1 PENDIENTE que vence hoy) WHEN se renderiza THEN KPIs reales, 'hoy' y Vencidos 0 / Por vencer 1", () => {
      const html = renderPanelEnZona("UTC");

      expect(texto(html, "kpi-ingresos-mes")).toBe("$50.000");
      expect(texto(html, "kpi-cobranza-pendiente")).toBe("$50.000");
      expect(texto(html, "kpi-vencido")).toBe("$0");
      expect(texto(html, "kpi-tasa-cobranza")).toBe("50%");
      expect(html).toContain(">hoy<");
      expect(html).not.toContain(">ayer<");
      expect(texto(html, "filtro-vencidos-btn")).toMatch(/Vencidos\s*0/);
      expect(texto(html, "filtro-pendientes-btn")).toMatch(/Por vencer\s*1/);
      expect(html.replace(/<!-- -->/g, "")).toContain("1 cuotas próximas a vencer");
    });

    it("GIVEN el store en vivo tras registrar_pago WHEN se renderiza con propKpis nulos THEN los KPIs siguen los cobros visibles", () => {
      process.env.TZ = "UTC";
      resetCobrosStore();
      const pagados: CobroItem[] = [
        { id: "a", alumnoId: ALU_PAGO, alumnoNombre: "Paula Paga", alumnoEmail: "", contratacionId: "con-1", servicioNombre: "Funcional", monto: 50000, diaVencimiento: 30, fechaVencimiento: "2026-12-30", estado: "PAGADO" } as CobroItem,
        { id: "b", alumnoId: ALU_PEND, alumnoNombre: "Pedro Debe", alumnoEmail: "", contratacionId: "con-2", servicioNombre: "Funcional", monto: 50000, diaVencimiento: 30, fechaVencimiento: "2026-12-30", estado: "PAGADO" } as CobroItem,
      ];
      useCobrosStore.setState({ cobros: pagados, isLiveMode: true });
      const html = renderToStaticMarkup(<CobrosPanel kpis={kpisEntrenador()} isLiveMode userRole="ENTRENADOR" />);

      expect(texto(html, "kpi-ingresos-mes")).toBe("$100.000");
      expect(texto(html, "kpi-cobranza-pendiente")).toBe("$0");
      expect(texto(html, "kpi-tasa-cobranza")).toBe("100%");
    });

    it("GIVEN propKpis con montos (ADMIN) WHEN hay deltas optimistas THEN se usan propKpis + deltas", () => {
      const locales = { ingresosMes: 1, cobranzaPendiente: 1, cobranzaVencida: 1, tasaCobranzaPct: 1, alumnosAlDia: 1, alumnosMorosos: 1 };
      const admin = { ...crearKpisNegocioVacios("ADMIN"), cobrado: 100000, porCobrar: 50000, vencido: 50000, alumnos_al_dia: 2, alumnos_morosos: 1 };
      const deltas = { cobrado: 50000, porCobrar: 0, vencido: 50000, alumnosAlDia: 1, alumnosMorosos: 1 };

      expect(resolverKpisCobros(admin, locales, deltas)).toEqual({
        cobrado: 150000,
        porCobrar: 50000,
        vencido: 0,
        tasaCobroPct: 75,
        alumnosAlDia: 3,
        alumnosMorosos: 0,
      });
      // ENTRENADOR: cobrado null → locales, sin deltas (el store ya recalcula tras el pago).
      expect(resolverKpisCobros(kpisEntrenador(), locales, deltas).cobrado).toBe(1);
    });
  });

  describe("Gherkin 2 · B-N2: Pago pendiente es deuda real y la ficha no dice 'Al día'", () => {
    function alumno(id: string, nombre: string): Perfil {
      return {
        id,
        nombre_completo: nombre,
        email: `${id.slice(0, 4)}@ejemplo.test`,
        telefono: null,
        rol: "ALUMNO",
        estado_membresia: "ACTIVA",
        fecha_vencimiento_cuota: null,
        fecha_baja: null,
        ultimo_entreno_at: null,
        profesor_asignado_id: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      } as unknown as Perfil;
    }

    function fila(alumno_id: string, estado: string, al_dia: boolean): EstadoAlumno {
      return { alumno_id, estado, al_dia, fecha_vencimiento: "2026-12-31", cobros_vencidos: 0 } as EstadoAlumno;
    }

    function chip(html: string, testId: string): string {
      const m = html.match(new RegExp(`data-testid="${testId}"[^>]*>(.*?)</button>`));
      return (m?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/<!-- -->/g, "").trim();
    }

    it("GIVEN un alumno con cobro PENDIENTE, uno Sin plan y uno En pausa WHEN se abre /studio THEN Pago pendiente cuenta solo al deudor", () => {
      const dataset: LiveSupabaseDataset = {
        alumnos: [alumno(ALU_PEND, "Pedro Debe"), alumno(ALU_SIN_PLAN, "Sofi SinPlan"), alumno(ALU_PAGO, "Paula Pausa")],
        planes: [],
        dias: [],
        ejerciciosEnRutina: [],
        ejercicios: [],
        estadosAlumno: [fila(ALU_PEND, "PENDIENTE", false), fila(ALU_SIN_PLAN, "SIN_CONTRATACION", false), fila(ALU_PAGO, "EN_PAUSA", false)],
      };
      const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} coachName="Coach" />);

      expect(chip(html, "chip-filtro-pago-pendiente")).toBe("Pago pendiente 1");
      const badges = html
        .split('data-testid="columna-cuota-actividad"><div')
        .slice(1)
        .map((c) => c.match(/role="status"><span>([^<]+)<\/span>/)?.[1] ?? "");
      expect(badges).toContain("Pendiente");
      expect(badges).not.toContain("Al día");
    });

    it("tieneDeudaReal solo acepta PENDIENTE o VENCIDA", () => {
      expect(["AL_DIA", "POR_VENCER", "PENDIENTE", "VENCIDA", "EN_PAUSA", "SIN_CONTRATACION"].map((estado) => tieneDeudaReal({ estado }))).toEqual([
        false,
        false,
        true,
        true,
        false,
        false,
      ]);
      expect(tieneDeudaReal(undefined)).toBe(false);
    });

    it("GIVEN perfil ACTIVA y cobro PENDIENTE de $50.000 WHEN se abre la ficha THEN el header dice 'Pago pendiente' y nunca 'Al día'", () => {
      useCoachStudioStore.setState({
        alumnos: [],
        planes: [],
        dias: [],
        ejerciciosEnRutina: [],
        ejercicios: [],
        contrataciones: [],
        alumnoActividades: [],
        filtroActividad: "TODAS",
        isLiveDatabase: true,
      } as any);
      resetCobrosStore();
      useCobrosStore.setState({
        isLiveMode: true,
        cobros: [
          { id: "cob-pend", alumnoId: ALU_PEND, alumnoNombre: "Pedro Debe", alumnoEmail: "", contratacionId: "con-2", servicioNombre: "Funcional", monto: 50000, diaVencimiento: 30, fechaVencimiento: "2026-12-30", estado: "PENDIENTE" } as CobroItem,
        ],
      });

      const html = renderToStaticMarkup(
        <StudentDetail
          alumno={alumno(ALU_PEND, "Pedro Debe")}
          activeTab="rutina_actual"
          onTabChange={vi.fn()}
          onBack={vi.fn()}
          rutinaActiva={null}
          historialPlanes={[]}
          dias={[]}
          ejerciciosEnRutina={[]}
          ejerciciosCatalogo={[]}
          onOpenHistoricalLoads={vi.fn()}
          onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
          isOffline={false}
        />,
      );

      expect(texto(html, "badge-estado-pago-header")).toBe("Pago pendiente");
    });

    it("badgeEstadoPagoHeader sigue a la isla Membresía y respeta Sin plan / Inactivo / Baja", () => {
      const pendiente = { pago: false, estado: "PENDIENTE" as const };
      expect(badgeEstadoPagoHeader({ sinPlan: false, estadoMembresia: "ACTIVA", estadoPago: pendiente }).etiqueta).toBe("Pago pendiente");
      expect(badgeEstadoPagoHeader({ sinPlan: false, estadoMembresia: "ACTIVA", estadoPago: { pago: false, estado: "VENCIDO" } }).etiqueta).toBe("Cuota vencida");
      expect(badgeEstadoPagoHeader({ sinPlan: false, estadoMembresia: "ACTIVA", estadoPago: { pago: true, estado: "PAGADO" } }).etiqueta).toBe("Al día");
      expect(badgeEstadoPagoHeader({ sinPlan: true, estadoMembresia: "ACTIVA", estadoPago: pendiente }).etiqueta).toBe("Sin plan");
      expect(badgeEstadoPagoHeader({ sinPlan: false, estadoMembresia: "INACTIVA", estadoPago: pendiente }).etiqueta).toBe("Inactivo");
      expect(badgeEstadoPagoHeader({ sinPlan: false, estadoMembresia: "BAJA", estadoPago: pendiente }).etiqueta).toBe("Baja");
    });
  });

  describe("Gherkin 3 · B-N3: Fuerza y progreso solo muestra ejercicios reales", () => {
    it("GIVEN registros de Press Plano, Remo Inclinado y Sentadilla el mismo día WHEN se renderiza THEN muestra los 3 y nunca Press Militar", () => {
      vi.useRealTimers();
      const fecha = "2026-11-20T10:00:00Z";
      const historial = [
        {
          sesion: { id: "ses-1", fecha },
          series: [
            { id: "s1", ejercicio_id: "ej-press", ejercicioNombre: "Press Plano con Barra", peso_kg: 80, reps_hechas: 5 },
            { id: "s2", ejercicio_id: "ej-remo", ejercicioNombre: "Remo Inclinado Agarre Prono con Barra", peso_kg: 70, reps_hechas: 8 },
            { id: "s3", ejercicio_id: "ej-sent", ejercicioNombre: "Sentadilla con Barra", peso_kg: 100, reps_hechas: 5 },
            { id: "s4", ejercicio_id: "ej-press", ejercicioNombre: "Press Plano con Barra", peso_kg: 82.5, reps_hechas: 5 },
          ],
        },
      ];
      const html = renderToStaticMarkup(
        <IslaMetricas1RM
          historialCargas={historial as any}
          pesoCorporalActual={80}
          pesoHistorial={[]}
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
        />,
      );

      expect(html).toContain("Press Plano con Barra");
      expect(html).toContain("Remo Inclinado Agarre Prono con Barra");
      expect(html).toContain("Sentadilla con Barra");
      expect(html).not.toContain("Press Militar");
      expect(html).not.toContain("Peso Muerto");
      expect(html).not.toContain("Sentadilla Trasera");
    });
  });
});
