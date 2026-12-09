import * as React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1095: ficha del alumno en Coach Studio.
// B1: sesiones + series reales hidratadas en la ficha (1 sesión, 4 registros, última carga, 1RM).
// B2: sin cobro/contratación pagada no se muestra "Al día · Pagado".
// A2: el HTML del servidor (= primer render del cliente) no depende de la hora/zona horaria.

vi.mock("next/navigation", () => ({
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

// SSR con React 19: los hooks de Zustand leen getState() (AGENTS.md).
vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});

const fetchHistorialMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/alumnos-service", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/services/alumnos-service")>();
  return {
    ...mod,
    fetchHistorialCargasAlumno: (...args: Parameters<typeof mod.fetchHistorialCargasAlumno>) =>
      fetchHistorialMock.getMockImplementation() ? fetchHistorialMock(...args) : mod.fetchHistorialCargasAlumno(...args),
  };
});

import { fetchHistorialCargasAlumno, type LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { useClasesStore } from "@/store/use-clases-store";
import { useChatStore } from "@/store/use-chat-store";
import { IslaTimelineRibbon } from "@/components/coach/student-detail/islas/isla-timeline-ribbon";
import { IslaMetricas1RM } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { derivarEstadoPagoAlumno } from "@/lib/alumno-ficha";
import { derivarContratacionDesdePerfil } from "@/lib/contrataciones";
import { seedClasesStore, seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { Perfil, RegistroSerie, RegistroSesion } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

const ALUMNO_ID = "10950000-0000-4000-8000-0000000000a1";
const SESION_ID = "10950000-0000-4000-8000-000000000031";
const EJERCICIO_ID = "10950000-0000-4000-8000-000000000051";

const alumno: Perfil = {
  ...MOCK_ALUMNOS[0]!,
  id: ALUMNO_ID,
  nombre_completo: "Alumna Sin Plan",
  email: "sin.plan@ficticio.ar",
  rol: "ALUMNO",
  // Default de perfiles: es la trampa de B2 (no implica cobro pagado).
  estado_membresia: "ACTIVA",
  fecha_vencimiento_cuota: null,
  profesor_asignado_id: "coach-1095",
  fecha_baja: null,
};

const sesion: RegistroSesion = {
  id: SESION_ID,
  alumno_id: ALUMNO_ID,
  cierre_automatico: false,
  clase_id: null,
  created_at: "2026-12-09T12:00:00Z",
  dia_id: null,
  dia_sugerido_id: null,
  duracion_minutos: 45,
  effective_volume_kg: 2915,
  estado: "COMPLETADA",
  fecha: "2026-12-09T12:00:00Z",
  finalizada_at: "2026-12-09T12:45:00Z",
  motivo_cambio_dia: null,
  updated_at: "2026-12-09T12:45:00Z",
  volumen_total_kg: 2915,
};

// 80x10 + 85x9 + 90x7 + 90x8 = 800 + 765 + 630 + 720 = 2.915 kg
const CARGAS: Array<[number, number]> = [
  [80, 10],
  [85, 9],
  [90, 7],
  [90, 8],
];

const series: RegistroSerie[] = CARGAS.map(([peso, reps], i) => ({
  id: `10950000-0000-4000-8000-00000000010${i}`,
  sesion_id: SESION_ID,
  ejercicio_id: EJERCICIO_ID,
  numero_serie: i + 1,
  peso_kg: peso,
  reps_hechas: reps,
  rpe_real: 8,
  completada: true,
  set_type: "NORMAL",
  notas: null,
  pain_notes: null,
  pain_reported: false,
  video_url: null,
  created_at: "2026-12-09T12:00:00Z",
  updated_at: "2026-12-09T12:00:00Z",
}));

/** Cliente PostgREST mínimo: devuelve filas por tabla y registra los filtros pedidos. */
function clienteFalso(filas: Record<string, unknown[]>, error: Record<string, unknown> = {}) {
  const llamadas: Array<{ tabla: string; op: string; args: unknown[] }> = [];
  const client = {
    from(tabla: string) {
      const builder: any = {};
      for (const op of ["select", "eq", "in", "order", "limit", "gte"]) {
        builder[op] = (...args: unknown[]) => {
          llamadas.push({ tabla, op, args });
          return builder;
        };
      }
      builder.then = (resolve: (v: unknown) => unknown) =>
        resolve(error[tabla] ? { data: null, error: error[tabla] } : { data: filas[tabla] ?? [], error: null });
      return builder;
    },
  };
  return { client: client as any, llamadas };
}

const filasSeries = series.map((s) => ({ ...s, ejercicios: { nombre: "Sentadilla 1095" } }));

function historialEsperado(): HistoricalLoadEntry[] {
  return [{ sesion, series: series.map((s) => ({ ...s, ejercicioNombre: "Sentadilla 1095" })) }];
}

function datasetVivo(): LiveSupabaseDataset {
  return {
    alumnos: [alumno],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    contrataciones: [],
    planesMembresia: [],
    cobros: [],
    alumnoActividades: [],
    estadosAlumno: [
      {
        alumno_id: ALUMNO_ID,
        estado: "SIN_CONTRATACION",
        al_dia: false,
        cobros_vencidos: 0,
        contratacion_id: null,
        estado_contratacion: null,
        fecha_vencimiento: null,
        primer_vencimiento_impago: null,
        profesor_asignado_id: "coach-1095",
      },
    ],
    datasetError: null,
    planesError: null,
  };
}

function resetStores() {
  useCoachStudioStore.setState({
    alumnos: [],
    contrataciones: [],
    estadosAlumno: undefined,
    historialCargas: {},
    selectedAlumnoId: null,
    isLiveDatabase: false,
  });
  useCobrosStore.setState({ cobros: [], planes: [], pagosHistorial: [] });
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
  useClasesStore.setState({ clases: [], testAhora: null });
  useChatStore.getState().resetToDefaults();
}

beforeEach(() => {
  resetStores();
  fetchHistorialMock.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("GOZS-1095 B1: sesiones y series reales en la ficha del alumno", () => {
  it("fetchHistorialCargasAlumno arma 1 sesión con sus 4 series y el nombre del ejercicio", async () => {
    const { client, llamadas } = clienteFalso({
      registro_sesiones: [sesion],
      registro_series: filasSeries,
    });

    const historial = await fetchHistorialCargasAlumno(ALUMNO_ID, client);

    expect(historial).toEqual(historialEsperado());
    expect(llamadas).toContainEqual({ tabla: "registro_sesiones", op: "eq", args: ["alumno_id", ALUMNO_ID] });
    expect(llamadas).toContainEqual({ tabla: "registro_series", op: "in", args: ["sesion_id", [SESION_ID]] });
    // No filtra por estado: una sesión sincronizada cuenta aunque siga EN_CURSO.
    expect(llamadas.some((l) => l.tabla === "registro_sesiones" && l.op === "eq" && l.args[0] === "estado")).toBe(false);
  });

  it("conserva una sesión EN_CURSO con series y descarta la EN_CURSO vacía; null si falla la lectura", async () => {
    const enCurso = { ...sesion, estado: "EN_CURSO" };
    const fantasma = { ...sesion, id: "10950000-0000-4000-8000-000000000032", estado: "EN_CURSO" };
    const { client } = clienteFalso({ registro_sesiones: [enCurso, fantasma], registro_series: filasSeries });
    const historial = await fetchHistorialCargasAlumno(ALUMNO_ID, client);
    expect(historial?.map((e) => e.sesion.id)).toEqual([SESION_ID]);

    const { client: roto } = clienteFalso({}, { registro_sesiones: { message: "boom" } });
    expect(await fetchHistorialCargasAlumno(ALUMNO_ID, roto)).toBeNull();
  });

  it("cargarHistorialCargasAlumno hidrata historialCargas del alumno en modo vivo (antes quedaba en {})", async () => {
    fetchHistorialMock.mockImplementation(async () => historialEsperado());
    useCoachStudioStore.setState({ isLiveDatabase: true, alumnos: [alumno] });

    await useCoachStudioStore.getState().cargarHistorialCargasAlumno(ALUMNO_ID);

    const entries = useCoachStudioStore.getState().getHistorialCargasAlumno(ALUMNO_ID);
    expect(entries).toHaveLength(1);
    expect(entries[0]!.series).toHaveLength(4);
    expect(fetchHistorialMock).toHaveBeenCalledWith(ALUMNO_ID);
  });

  it("si la lectura falla (null) no borra el historial ya cargado", async () => {
    useCoachStudioStore.setState({ isLiveDatabase: true, historialCargas: { [ALUMNO_ID]: historialEsperado() } });
    fetchHistorialMock.mockImplementation(async () => null);

    await useCoachStudioStore.getState().cargarHistorialCargasAlumno(ALUMNO_ID);

    expect(useCoachStudioStore.getState().historialCargas[ALUMNO_ID]).toHaveLength(1);
  });

  it("las islas muestran 1 sesión y 1RM estimado calculado (no '0 en total' ni '—')", () => {
    const historial = historialEsperado();
    const timeline = renderToStaticMarkup(<IslaTimelineRibbon historialCargas={historial} isCollapsed={false} onToggleCollapse={vi.fn()} />);
    expect(timeline).toContain("1 en total");
    expect(timeline).not.toContain("0 en total");

    const metricas = renderToStaticMarkup(<IslaMetricas1RM historialCargas={historial} isCollapsed={false} onToggleCollapse={vi.fn()} />);
    expect(metricas).toMatch(/1RM estimado: [\d.,]+ ?kg \(Sentadilla 1095\)/);
    expect(metricas).not.toContain("Sin series registradas");
  });

  it("la ficha cuenta 4 registros (series) para 1 sesión con 4 series", () => {
    useCoachStudioStore.setState({ isLiveDatabase: true, selectedAlumnoId: ALUMNO_ID });
    const html = renderToStaticMarkup(<StudentDetail {...propsFicha()} historialCargas={historialEsperado()} />);
    expect(html).toMatch(/Registros \((<!-- -->)?4(<!-- -->)?\)/);
    expect(html).not.toMatch(/Registros \((<!-- -->)?[01](<!-- -->)?\)/);
  });
});

function propsFicha(): StudentDetailProps {
  return {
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
    // coach-studio-view siempre inyecta getContratacionAlumno(), que sin contratación real deriva del perfil.
    contratacion: derivarContratacionDesdePerfil(alumno),
  };
}

describe("GOZS-1095 B2: membresía coherente con contrataciones/cobros reales", () => {
  it("v_estado_alumno SIN_CONTRATACION manda aunque el perfil diga ACTIVA", () => {
    const info = derivarEstadoPagoAlumno({
      alumno,
      contratacion: derivarContratacionDesdePerfil(alumno),
      estadoAlumno: { estado: "SIN_CONTRATACION", al_dia: false },
      soloDatosReales: true,
    });
    expect(info.pago).toBe(false);
    expect(info.sinPlan).toBe(true);
    expect(info.etiquetaDetalle).not.toBe("Al día");
  });

  it("en vivo, sin fila de la vista, una contratación derivada del perfil no cuenta como pagada", () => {
    const info = derivarEstadoPagoAlumno({
      alumno,
      contratacion: derivarContratacionDesdePerfil(alumno),
      soloDatosReales: true,
    });
    expect(info).toMatchObject({ pago: false, sinPlan: true });
  });

  it("v_estado_alumno AL_DIA sigue mostrando Pagado; VENCIDA, Vencido", () => {
    expect(derivarEstadoPagoAlumno({ estadoAlumno: { estado: "AL_DIA", al_dia: true }, soloDatosReales: true })).toMatchObject({
      pago: true,
      estado: "PAGADO",
    });
    expect(derivarEstadoPagoAlumno({ estadoAlumno: { estado: "VENCIDA", al_dia: false }, soloDatosReales: true })).toMatchObject({
      pago: false,
      estado: "VENCIDO",
    });
  });

  it("fuera de modo vivo (demo/tests) conserva la inferencia previa desde el perfil", () => {
    expect(derivarEstadoPagoAlumno({ alumno, contratacion: derivarContratacionDesdePerfil(alumno) })).toMatchObject({
      pago: true,
    });
  });

  it("GIVEN alumno Sin plan WHEN el coach abre la ficha THEN header e isla Membresía no muestran 'Al día · Pagado'", () => {
    useCoachStudioStore.setState({
      isLiveDatabase: true,
      selectedAlumnoId: ALUMNO_ID,
      alumnos: [alumno],
      estadosAlumno: datasetVivo().estadosAlumno,
    });
    const html = renderToStaticMarkup(<StudentDetail {...propsFicha()} />);

    const header = html.substring(
      html.indexOf('data-testid="student-detail-header"'),
      html.indexOf('data-testid="student-detail-modular-canvas"'),
    );
    expect(header).toContain('data-testid="badge-estado-pago"');
    expect(header).toContain("Sin plan");
    expect(header).not.toContain(">Al día<");

    const isla = html.substring(html.indexOf('data-testid="isla-administrativa"'));
    expect(isla).toContain("Sin cobros ni suscripción activa");
    expect(isla).not.toContain("Al día");
    expect(isla).not.toMatch(/Pagado/);
  });
});

describe("GOZS-1095 A2: /studio sin hydration mismatch (React #418)", () => {
  function poblarStoresPersistidos() {
    // Lo que el cliente rehidrata de localStorage antes del primer render.
    seedCobrosStore();
    seedClasesStore(new Date());
    useOfflineQueueStore.setState({
      isOnline: false,
      pendingEvents: [{ id: "evt-1095" } as any],
    });
    useChatStore.setState({
      conversations: { [ALUMNO_ID]: { unreadCount: 3, messages: [] } as any },
    });
  }

  function renderStudio() {
    return renderToString(<CoachStudioView initialDataset={datasetVivo()} coachName="Coach Test" />);
  }

  // Guardia: zustand 5 hidrata con getInitialState(), así que los stores persistidos no
  // deben filtrarse al HTML inicial (si alguien lee getState() en render, esto falla).
  it("el HTML de /studio no cambia con el estado persistido (cobros, clases, cola offline)", () => {
    const servidor = renderStudio();
    poblarStoresPersistidos();
    const primerRenderCliente = renderStudio();

    expect(primerRenderCliente).toBe(servidor);
    expect(primerRenderCliente).not.toContain("Modo Offline Activo");
  });

  it("el HTML de /studio no depende de la fecha/zona horaria del render", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T02:30:00Z")); // 8/12 23:30 en Buenos Aires
    const servidorUtc = renderStudio();
    vi.setSystemTime(new Date("2026-12-10T02:30:00Z"));
    const otroDia = renderStudio();
    expect(otroDia).toBe(servidorUtc);
  });
});
