import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

// GOZS-1095: ficha del alumno en Coach Studio.
// B1 sesiones/series reales en la ficha · B2 membresía sin cobro pagado · A2 SSR sin mismatch (#418).

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

// SSR specs (React 19): los hooks de Zustand leen getState() para ver el estado sembrado.
vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState()),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState()),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});

const fetchHistorialMock = vi.hoisted(() => vi.fn());
vi.mock("@/services/alumnos-service", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/services/alumnos-service")>();
  return { ...mod, fetchHistorialCargasAlumno: fetchHistorialMock };
});

import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { createSupabaseClientMock } from "@/__tests__/helpers/supabase-client-mock";
import { contarSeriesRegistradas, derivarBadgeMembresiaFicha, derivarEstadoPagoAlumno } from "@/lib/alumno-ficha";
import { derivarContratacionDesdePerfil, esContratacionDerivada } from "@/lib/contrataciones";
import type { Perfil, RegistroSerie, RegistroSesion } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

const ALUMNO_ID = "10950000-0000-4000-8000-000000000001";
const SESION_ID = "10950000-0000-4000-8000-000000000011";
const EJERCICIO_ID = "10950000-0000-4000-8000-000000000021";

const alumno: Perfil = {
  id: ALUMNO_ID,
  nombre_completo: "Tomás Ferreyra",
  email: "tomas.ferreyra@test.ar",
  telefono: null,
  rol: "ALUMNO",
  // Default de perfiles: ACTIVA aunque no tenga ningún cobro (origen de B2).
  estado_membresia: "ACTIVA",
  profesor_asignado_id: "10950000-0000-4000-8000-0000000000c1",
  fecha_baja: null,
  fecha_vencimiento_cuota: null,
  ultimo_entreno_at: "2026-12-09T22:00:00Z",
  created_at: "2026-11-15T12:00:00Z",
  updated_at: "2026-12-09T22:00:00Z",
} as Perfil;

const sesion: RegistroSesion = {
  id: SESION_ID,
  alumno_id: ALUMNO_ID,
  cierre_automatico: false,
  clase_id: null,
  created_at: "2026-12-09T21:00:00Z",
  dia_id: null,
  dia_sugerido_id: null,
  duracion_minutos: 55,
  effective_volume_kg: 2915,
  estado: "COMPLETADA",
  fecha: "2026-12-09T21:00:00Z",
  finalizada_at: "2026-12-09T21:55:00Z",
  motivo_cambio_dia: null,
  updated_at: "2026-12-09T21:55:00Z",
  volumen_total_kg: 2915,
};

// 4 series: 80×8 + 85×7 + 90×10 + 97,5×8 = 640 + 595 + 900 + 780 = 2.915 kg.
const PESOS_REPS: Array<[number, number]> = [
  [80, 8],
  [85, 7],
  [90, 10],
  [97.5, 8],
];
const series: RegistroSerie[] = PESOS_REPS.map(([peso, reps], i) => ({
  id: `10950000-0000-4000-8000-00000000010${i}`,
  sesion_id: SESION_ID,
  ejercicio_id: EJERCICIO_ID,
  numero_serie: i + 1,
  peso_kg: peso,
  reps_hechas: reps,
  rpe_real: null,
  completada: true,
  set_type: "NORMAL",
  notas: null,
  pain_reported: false,
  pain_notes: null,
  video_url: null,
  created_at: "2026-12-09T21:10:00Z",
  updated_at: "2026-12-09T21:10:00Z",
}));

function datasetSinPlan(): LiveSupabaseDataset {
  return {
    alumnos: [alumno],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    contrataciones: [],
    cobros: [],
    planesMembresia: [],
    alumnoActividades: [],
    // v_estado_alumno sin contratación: el directorio muestra "Sin plan".
    estadosAlumno: [
      { alumno_id: ALUMNO_ID, estado: null, al_dia: false, fecha_vencimiento: null, cobros_vencidos: 0 } as any,
    ],
    datasetError: null,
    planesError: null,
  };
}

const PLAN_ID = "10950000-0000-4000-8000-000000000031";
const DIA_ID = "10950000-0000-4000-8000-000000000041";

/** Mismo alumno con rutina activa que incluye el ejercicio entrenado (para "Última carga"). */
function datasetConRutina(): LiveSupabaseDataset {
  const ts = "2026-12-01T12:00:00Z";
  return {
    ...datasetSinPlan(),
    planes: [
      {
        id: PLAN_ID, alumno_id: ALUMNO_ID, profesor_id: null, nombre: "Fuerza base", estado: "ACTIVO",
        fecha_inicio: "2026-12-01", fecha_fin: null, comentarios: null, etiqueta: null, plan_origen_id: null,
        tags: [], tipo: "ASIGNADO", created_at: ts, updated_at: ts,
      } as any,
    ],
    dias: [{ id: DIA_ID, plan_id: PLAN_ID, nombre: "Día 1", orden: 1, created_at: ts, updated_at: ts }],
    ejerciciosEnRutina: [
      {
        id: "10950000-0000-4000-8000-000000000051", dia_id: DIA_ID, ejercicio_id: EJERCICIO_ID, orden: 1,
        series: 4, repeticiones: "8", descanso_segundos: 120, es_superserie: false, es_unilateral: false,
        force_rpe_required: false, grupo_superserie: null, notas: null, rpe_objetivo: null, tempo: null,
        tempo_activo: false, tiempo_objetivo_segundos: null, tipo_medicion: "REPS", tipo_serie: "NORMAL",
        created_at: ts, updated_at: ts,
      } as any,
    ],
    ejercicios: [
      {
        id: EJERCICIO_ID, nombre: "Sentadilla", comentario: null, creado_por: null, musculos_principales: [],
        musculos_secundarios: [], url_video: null, usa_barra: true, created_at: ts, updated_at: ts,
      } as any,
    ],
  };
}

function renderFicha(dataset = datasetSinPlan()) {
  return renderToString(
    <CoachStudioView initialDataset={dataset} initialSelectedAlumnoId={ALUMNO_ID} userRole="ADMIN" />,
  );
}

function textoPlano(html: string) {
  return html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

function seccion(html: string, testId: string, largo = 4000) {
  const i = html.indexOf(`data-testid="${testId}"`);
  return i === -1 ? "" : textoPlano(html.slice(i, i + largo));
}

beforeEach(() => {
  fetchHistorialMock.mockReset();
  useCoachStudioStore.setState({
    historialCargas: {},
    selectedAlumnoId: null,
    chatAlumnoId: null,
    isChatOpen: false,
    activeTab: "rutina_actual",
    isLiveDatabase: false,
  });
  useCobrosStore.setState({ cobros: [], planes: [] });
});

describe("GOZS-1095 B1: la ficha lee sesiones y series reales del alumno", () => {
  it("fetchHistorialCargasAlumno arma 1 sesión con sus 4 series y el nombre del ejercicio", async () => {
    const { fetchHistorialCargasAlumno } =
      await vi.importActual<typeof import("@/services/alumnos-service")>("@/services/alumnos-service");
    const client = createSupabaseClientMock({
      tables: {
        registro_sesiones: [sesion],
        registro_series: series.map((s) => ({ ...s, ejercicios: { nombre: "Sentadilla" } })),
      },
    });

    const historial = await fetchHistorialCargasAlumno(ALUMNO_ID, client as any);

    expect(historial).toHaveLength(1);
    expect(historial![0]!.sesion.volumen_total_kg).toBe(2915);
    expect(historial![0]!.series.map((s) => s.numero_serie)).toEqual([1, 2, 3, 4]);
    expect(historial![0]!.series.every((s) => s.ejercicioNombre === "Sentadilla")).toBe(true);
    expect(contarSeriesRegistradas(historial)).toBe(4);
  });

  it("si la lectura falla devuelve null (la ficha conserva lo previo, no pisa con vacío)", async () => {
    const { fetchHistorialCargasAlumno } =
      await vi.importActual<typeof import("@/services/alumnos-service")>("@/services/alumnos-service");
    const client = createSupabaseClientMock();
    const fallo = { data: null, error: { message: "RLS" } };
    const builder: any = { then: (r: any) => Promise.resolve(fallo).then(r) };
    for (const m of ["select", "eq", "order", "limit", "in", "range"]) builder[m] = () => builder;
    (client as any).from = () => builder;

    expect(await fetchHistorialCargasAlumno(ALUMNO_ID, client as any)).toBeNull();
  });

  it("GIVEN 1 sesión de 2.915 kg con 4 series WHEN el coach abre la ficha THEN ve 1 sesión, 4 registros, última carga y 1RM (nunca '0 en total' ni '—')", async () => {
    const historial: HistoricalLoadEntry[] = [
      { sesion, series: series.map((s) => ({ ...s, ejercicioNombre: "Sentadilla" })) },
    ];
    fetchHistorialMock.mockResolvedValue(historial);

    await useCoachStudioStore.getState().cargarHistorialCargasAlumno(ALUMNO_ID);
    expect(fetchHistorialMock).toHaveBeenCalledWith(ALUMNO_ID);

    const html = renderFicha(datasetConRutina());
    const texto = textoPlano(html);

    expect(texto).toContain("1 en total");
    expect(texto).not.toContain("0 en total");
    expect(texto).toContain("Registros (4)");
    expect(texto).not.toContain("Registros (0)");
    // Epley del mejor set: 97,5 × (1 + 8/30) = 123,5 kg.
    expect(texto).toMatch(/1RM estimado: 123[,.]5/);
    expect(texto).not.toContain("Sin series registradas");
    // Última carga del ejercicio de la rutina: la de la sesión sincronizada.
    expect(seccion(html, "isla-routine-workbench", 20000)).toContain("80 kg");
  });

  it("una lectura fallida no borra el historial ya cargado", async () => {
    fetchHistorialMock.mockResolvedValueOnce([{ sesion, series: [] }]).mockResolvedValueOnce(null);
    await useCoachStudioStore.getState().cargarHistorialCargasAlumno(ALUMNO_ID);
    await useCoachStudioStore.getState().cargarHistorialCargasAlumno(ALUMNO_ID);
    expect(useCoachStudioStore.getState().historialCargas[ALUMNO_ID]).toHaveLength(1);
  });
});

describe("GOZS-1095 B2: membresía de la ficha sin cobro pagado", () => {
  it("la contratación derivada del perfil se reconoce como derivada (no es un plan real)", () => {
    expect(esContratacionDerivada(derivarContratacionDesdePerfil(alumno))).toBe(true);
    expect(esContratacionDerivada({ id: "10950000-0000-4000-8000-0000000000f1" })).toBe(false);
  });

  it("sin plan, el estado de pago nunca es 'Pagó' aunque el perfil diga ACTIVA", () => {
    const info = derivarEstadoPagoAlumno({
      contratacion: derivarContratacionDesdePerfil(alumno),
      alumno,
      sinPlan: true,
    });
    expect(info.pago).toBe(false);
    expect(info.etiquetaDetalle).toBe("Sin plan");
    expect(
      derivarBadgeMembresiaFicha({ estadoMembresia: "ACTIVA", tienePlanComercial: false, estadoPago: "PAGADO" }).texto,
    ).toBe("Sin plan");
  });

  it("GIVEN un alumno sin cobro ni contratación ('Sin plan') WHEN el coach abre su ficha THEN header e isla Membresía no muestran 'Al día · Pagado'", () => {
    const html = renderFicha();

    const header = seccion(html, "student-detail-header", 6000);
    expect(header).toContain("Sin plan");
    expect(header).not.toContain("Al día");

    const isla = seccion(html, "isla-administrativa", 12000);
    expect(isla).toContain("Sin plan");
    expect(isla).not.toContain("Al día");
    expect(isla).not.toMatch(/Pagado|Pagó/);
  });

  it("con un cobro PAGADO la ficha sigue mostrando 'Al día' (sin regresión)", () => {
    const cobro: CobroItem = {
      id: "10950000-0000-4000-8000-0000000000b1",
      alumnoId: ALUMNO_ID,
      alumnoNombre: alumno.nombre_completo,
      alumnoEmail: alumno.email ?? "",
      alumnoTelefono: null,
      contratacionId: "10950000-0000-4000-8000-0000000000a1",
      servicioNombre: "Rutinas Online",
      actividad: "RUTINAS",
      monto: 30000,
      montoLista: 30000,
      diaVencimiento: 10,
      fechaVencimiento: "2027-01-10",
      estado: "PAGADO",
    } as CobroItem;
    useCobrosStore.setState({ cobros: [cobro] });

    const header = seccion(renderFicha(), "student-detail-header", 6000);
    expect(header).toContain("Al día");
    expect(header).not.toContain("Sin plan");
  });
});

describe("GOZS-1095 A2: /studio + ficha se hidratan sin mismatch (React #418)", () => {
  const tzOriginal = process.env.TZ;

  afterEach(() => {
    process.env.TZ = tzOriginal;
    vi.useRealTimers();
  });

  it("GIVEN el servidor en UTC y el coach en Argentina a las 22:30 THEN el HTML del servidor y el del primer render del cliente son idénticos", () => {
    // 01:30 UTC del jueves 10 = 22:30 del miércoles 9 en Buenos Aires.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T01:30:00Z") });
    fetchHistorialMock.mockResolvedValue([]);

    const renderInicio = () =>
      renderToString(<CoachStudioView initialDataset={datasetSinPlan()} coachName="Gabriel" userRole="ADMIN" />);

    process.env.TZ = "UTC";
    const inicioServidor = renderInicio();
    const fichaServidor = renderFicha();

    process.env.TZ = "America/Argentina/Buenos_Aires";
    const inicioCliente = renderInicio();
    const fichaCliente = renderFicha();

    // Login limpio en /studio (Inicio con el saludo del día) y apertura de la ficha.
    expect(inicioServidor).toContain("Gabriel");
    expect(fichaServidor).toContain('data-testid="student-detail-header"');
    expect(inicioCliente).toBe(inicioServidor);
    expect(fichaCliente).toBe(fichaServidor);
  });
});
