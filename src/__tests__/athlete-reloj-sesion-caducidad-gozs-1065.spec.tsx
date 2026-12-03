import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFetchPlanAlumno } = vi.hoisted(() => ({
  mockFetchPlanAlumno: vi.fn(),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "u-1" } } }),
    },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/services/alumnos-service", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/services/alumnos-service")>();
  return {
    ...mod,
    fetchPlanAlumno: mockFetchPlanAlumno,
    fetchSesionesRecientesAlumno: vi.fn(async () => null),
  };
});

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState(),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

vi.mock("@/store/use-chat-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-chat-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useChatStore.getState()) : mod.useChatStore.getState(),
    mod.useChatStore,
  );
  return { ...mod, useChatStore: hook };
});

vi.mock("@/store/use-clases-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-clases-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useClasesStore.getState()) : mod.useClasesStore.getState(),
    mod.useClasesStore,
  );
  return { ...mod, useClasesStore: hook };
});

import {
  MAX_ANTIGUEDAD_SESION_MS,
  MAX_DURACION_SESION_MIN,
  calcularDuracionMinutos,
  esSesionEnCursoVigente,
  formatearCronometroSesion,
} from "@/lib/athlete/sesion-vigencia";
import { claveDia } from "@/lib/clases";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore, SESSION_COMPLETED_ACTION } from "@/store/use-offline-queue";
import { useClasesStore } from "@/store/use-clases-store";
import { InicioMisDias } from "@/components/athlete/inicio-mis-dias";
import { EjercicioActivo } from "@/components/athlete/ejercicio-activo";
import { RutinaDelDia } from "@/components/athlete/rutina-del-dia";
import { useLiveWorkout } from "@/components/athlete/use-live-workout";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";

const ALUMNO_ID = "11111111-1111-4111-8111-111111111111";
const PLAN_ID = "22222222-2222-4222-8222-222222222222";
const DIA_1_ID = "33333333-3333-4333-8333-333333333331";
const DIA_2_ID = "33333333-3333-4333-8333-333333333332";
const EJ_1_ID = "44444444-4444-4444-8444-444444444441";
const EJ_2_ID = "44444444-4444-4444-8444-444444444442";
const ER_1_ID = "55555555-5555-4555-8555-555555555551";
const ER_2_ID = "55555555-5555-4555-8555-555555555552";
const SESION_PREVIA_ID = "66666666-6666-4666-8666-666666666666";

const PLAN_PRUEBA: LiveSupabaseDataset = {
  alumnos: [
    {
      id: ALUMNO_ID,
      email: "gabriel@ejemplo.com",
      nombre_completo: "Gabriel Sánchez",
      nombre_preferido: "Gabriel",
      rol: "ALUMNO",
      estado_membresia: "ACTIVA",
      estado_cuenta: "ACTIVO",
      nivel_vista_alumno: "SIMPLE",
      profesor_asignado_id: "prof-1",
      fecha_baja: null,
      debe_cambiar_password: false,
      peso_corporal_kg: 80,
      sexo: "M",
      created_at: "2026-10-01T10:00:00-03:00",
      updated_at: new Date().toISOString(),
    } as any,
  ],
  planes: [
    {
      id: PLAN_ID,
      alumno_id: ALUMNO_ID,
      nombre: "Fuerza",
      estado: "ACTIVO",
      fecha_inicio: "2026-11-01",
      fecha_fin: null,
    } as any,
  ],
  dias: [
    { id: DIA_1_ID, plan_id: PLAN_ID, orden: 1, nombre: "Tren superior" } as any,
    { id: DIA_2_ID, plan_id: PLAN_ID, orden: 2, nombre: "Tren inferior" } as any,
  ],
  ejerciciosEnRutina: [
    {
      id: ER_1_ID,
      dia_id: DIA_1_ID,
      ejercicio_id: EJ_1_ID,
      orden: 1,
      series: 3,
      repeticiones: "8",
      descanso_segundos: 90,
      rpe_objetivo: 8,
    } as any,
    {
      id: ER_2_ID,
      dia_id: DIA_2_ID,
      ejercicio_id: EJ_2_ID,
      orden: 1,
      series: 3,
      repeticiones: "10",
      descanso_segundos: 90,
      rpe_objetivo: 8,
    } as any,
  ],
  ejercicios: [
    { id: EJ_1_ID, nombre: "Remo sentado", musculos_principales: ["Espalda"] } as any,
    { id: EJ_2_ID, nombre: "Sentadilla", musculos_principales: ["Piernas"] } as any,
  ],
};

function crearSesionPersistida(opts: {
  id?: string;
  diaId?: string;
  fecha: string;
  completedAt?: string;
  conSerieCompletada?: boolean;
}): LiveWorkoutSession {
  const diaId = opts.diaId ?? DIA_1_ID;
  const esDia2 = diaId === DIA_2_ID;
  return {
    id: opts.id ?? SESION_PREVIA_ID,
    nombre_rutina: `Gabriel Sánchez: ${esDia2 ? "Tren inferior" : "Tren superior"}`,
    fecha: opts.fecha,
    studentId: ALUMNO_ID,
    studentName: "Gabriel Sánchez",
    dia_id: diaId,
    molestias: [],
    ejercicios: [
      {
        id: esDia2 ? ER_2_ID : ER_1_ID,
        ejercicio_id: esDia2 ? EJ_2_ID : EJ_1_ID,
        nombre: esDia2 ? "Sentadilla" : "Remo sentado",
        musculos_principales: [esDia2 ? "Piernas" : "Espalda"],
        descanso_segundos: 90,
        rpe_objetivo: 8,
        repeticiones_objetivo: "8",
        url_video: null,
        series: [
          {
            numero_serie: 1,
            peso_kg: 20,
            reps_hechas: 8,
            rpe_real: 8,
            completada: opts.conSerieCompletada ?? true,
            completedAt: opts.completedAt,
            estimated1RM: 25,
            set_type: "NORMAL",
          },
          {
            numero_serie: 2,
            peso_kg: 20,
            reps_hechas: 8,
            rpe_real: null,
            completada: false,
            estimated1RM: 25,
            set_type: "NORMAL",
          },
        ],
      },
    ],
  };
}

describe("GOZS-1065 (Refs #787) · Caducidad de sesión en curso, H:MM:SS y tope de duración", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useOfflineQueueStore.setState({ isOnline: false, pendingEvents: [], syncError: null });
    useClasesStore.setState({ testAhora: null });
    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.setState({
      planAlumno: PLAN_PRUEBA,
      sesionesCompletadas: [],
      historialSesiones: [],
      sessionStartedAt: null,
      diaActivoId: null,
      ejercicioAbiertoId: null,
    });
  });

  describe("esSesionEnCursoVigente (helper puro)", () => {
    it("caduca una sesión del día calendario anterior en zona AR aunque haya pasado menos de 12 h (cruce de medianoche AR)", () => {
      // 23:45 AR del 01/12/2026 = 02:45 UTC del 02/12/2026
      const inicioAyerNoche = Date.parse("2026-12-01T23:45:00-03:00");
      // 00:15 AR del 02/12/2026 = 03:15 UTC del 02/12/2026 (solo 30 min después, mismo día UTC pero día distinto AR)
      const ahoraHoyMadrugada = Date.parse("2026-12-02T00:15:00-03:00");

      const sesion = crearSesionPersistida({
        fecha: "2026-12-01",
        completedAt: new Date(inicioAyerNoche).toISOString(),
      });

      expect(esSesionEnCursoVigente(sesion, inicioAyerNoche, ahoraHoyMadrugada)).toBe(false);
    });

    it("caduca una sesión del mismo día si supera las 12 h (12 h + 1 ms)", () => {
      const inicioHoy = Date.parse("2026-12-02T07:00:00-03:00");
      const ahoraMasDe12h = inicioHoy + MAX_ANTIGUEDAD_SESION_MS + 1;

      const sesion = crearSesionPersistida({
        fecha: "2026-12-02",
        completedAt: new Date(inicioHoy).toISOString(),
      });

      expect(esSesionEnCursoVigente(sesion, inicioHoy, ahoraMasDe12h)).toBe(false);
    });

    it("mantiene vigente una sesión del mismo día con antigüedad exacta <= 12 h", () => {
      const inicioHoy = Date.parse("2026-12-02T07:00:00-03:00");
      const ahoraExacto12h = inicioHoy + MAX_ANTIGUEDAD_SESION_MS;

      const sesion = crearSesionPersistida({
        fecha: "2026-12-02",
        completedAt: new Date(inicioHoy).toISOString(),
      });

      expect(esSesionEnCursoVigente(sesion, inicioHoy, ahoraExacto12h)).toBe(true);
    });

    it("usa completedAt más temprano si sessionStartedAt es null", () => {
      const ahora = Date.parse("2026-12-02T16:00:00-03:00");
      const ayer = Date.parse("2026-12-01T16:00:00-03:00");

      const sesionVieja = crearSesionPersistida({
        fecha: "2026-12-02", // incluso con fecha sobrescrita por bug viejo
        completedAt: new Date(ayer).toISOString(),
      });
      expect(esSesionEnCursoVigente(sesionVieja, null, ahora)).toBe(false);

      const sesionHoy = crearSesionPersistida({
        fecha: "2026-12-02",
        completedAt: new Date(ahora - 45 * 60_000).toISOString(),
      });
      expect(esSesionEnCursoVigente(sesionHoy, null, ahora)).toBe(true);
    });

    it("sin timestamps recurre a session.fecha contra el día calendario AR", () => {
      const ahora = Date.parse("2026-12-02T16:00:00-03:00");
      const sinTimestampsAyer = crearSesionPersistida({
        fecha: "2026-11-29",
        completedAt: undefined,
      });
      const sinTimestampsHoy = crearSesionPersistida({
        fecha: "2026-12-02",
        completedAt: undefined,
      });

      expect(esSesionEnCursoVigente(sinTimestampsAyer, null, ahora)).toBe(false);
      expect(esSesionEnCursoVigente(sinTimestampsHoy, null, ahora)).toBe(true);
    });
  });

  describe("Store: caducidad en cargarPlanAlumno, loadStudentSession y empezarDia", () => {
    it("GIVEN una sesión de hace 75 h (3 días atrás) con series completadas WHEN se ejecuta loadStudentSession o empezarDia THEN arranca sesión limpia con nuevo UUID, series sin completar y sessionStartedAt = null sin cerrar en servidor", () => {
      const hace75h = Date.now() - 75 * 60 * 60 * 1000;
      const fechaVieja = claveDia(new Date(hace75h));
      const sesionVieja = crearSesionPersistida({
        fecha: fechaVieja,
        completedAt: new Date(hace75h).toISOString(),
      });

      useAthleteStore.setState({
        currentSession: sesionVieja,
        sessionStartedAt: hace75h,
      });

      useAthleteStore.getState().empezarDia(DIA_1_ID);

      const state = useAthleteStore.getState();
      expect(state.currentSession.id).not.toBe(SESION_PREVIA_ID);
      expect(state.sessionStartedAt).toBeNull();
      expect(state.currentSession.fecha).toBe(claveDia(new Date()));
      expect(
        state.currentSession.ejercicios.every((ej) => ej.series.every((s) => !s.completada)),
      ).toBe(true);
      // Coherente con GH #775: no marca COMPLETADA ni encola cierre silencioso.
      expect(state.sesionesCompletadas).toHaveLength(0);
      expect(
        useOfflineQueueStore
          .getState()
          .pendingEvents.some((ev) => ev.action === SESSION_COMPLETED_ACTION),
      ).toBe(false);
    });

    it("GIVEN una sesión abandonada de ayer en Día 2 WHEN cargarPlanAlumno() corre al reabrir la app THEN no retoma prev.dia_id caducado y arranca sesión fresca con sessionStartedAt = null", async () => {
      const ayerMs = Date.now() - 26 * 60 * 60 * 1000;
      const sesionDia2Ayer = crearSesionPersistida({
        diaId: DIA_2_ID,
        fecha: claveDia(new Date(ayerMs)),
        completedAt: new Date(ayerMs).toISOString(),
      });

      mockFetchPlanAlumno.mockResolvedValueOnce(PLAN_PRUEBA);
      useAthleteStore.setState({
        currentSession: sesionDia2Ayer,
        sessionStartedAt: ayerMs,
      });

      await useAthleteStore.getState().cargarPlanAlumno();

      const state = useAthleteStore.getState();
      expect(state.currentSession.dia_id).toBe(DIA_1_ID);
      expect(state.currentSession.id).not.toBe(SESION_PREVIA_ID);
      expect(state.sessionStartedAt).toBeNull();
      expect(
        state.currentSession.ejercicios.every((ej) => ej.series.every((s) => !s.completada)),
      ).toBe(true);
    });

    it("GIVEN una sesión de hace > 12 h WHEN se llama loadStudentSession THEN caduca limpiamente", () => {
      const hace13h = Date.now() - 13 * 60 * 60 * 1000;
      const sesion13h = crearSesionPersistida({
        fecha: claveDia(new Date(hace13h)),
        completedAt: new Date(hace13h).toISOString(),
      });

      useAthleteStore.setState({
        currentSession: sesion13h,
        sessionStartedAt: hace13h,
      });

      expect(useAthleteStore.getState().loadStudentSession(ALUMNO_ID, DIA_1_ID)).toBe(true);

      const state = useAthleteStore.getState();
      expect(state.currentSession.id).not.toBe(SESION_PREVIA_ID);
      expect(state.sessionStartedAt).toBeNull();
      expect(state.currentSession.ejercicios[0]!.series[0]!.completada).toBe(false);
    });

    it("GIVEN una sesión válida del mismo día y <= 12 h WHEN loadStudentSession retoma el día THEN conserva UUID, series, sessionStartedAt y preserva currentSession.fecha original", () => {
      vi.useFakeTimers();
      try {
        const inicioMs = Date.parse("2026-12-02T09:00:00-03:00");
        const ahoraMs = Date.parse("2026-12-02T11:30:00-03:00");
        vi.setSystemTime(ahoraMs);

        const fechaOriginal = "2026-12-02T09:00:00-03:00";
        const sesionVigente = crearSesionPersistida({
          fecha: fechaOriginal,
          completedAt: new Date(inicioMs).toISOString(),
        });

        useAthleteStore.setState({
          currentSession: sesionVigente,
          sessionStartedAt: inicioMs,
        });

        expect(useAthleteStore.getState().loadStudentSession(ALUMNO_ID, DIA_1_ID)).toBe(true);

        const state = useAthleteStore.getState();
        expect(state.currentSession.id).toBe(SESION_PREVIA_ID);
        expect(state.sessionStartedAt).toBe(inicioMs);
        expect(state.currentSession.fecha).toBe(fechaOriginal);
        expect(state.currentSession.ejercicios[0]!.series[0]!.completada).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("InicioMisDias: desbloqueo de cambio de día ante sesión caduca", () => {
    it("GIVEN una sesión caduca de hace 75 h con series tildadas WHEN renderiza InicioMisDias THEN muestra 'Empezar Día 1' (no 'Seguir Día 1') y no bloquea el cambio de día", () => {
      const ahora = Date.parse("2026-12-02T16:00:00-03:00");
      const hace75h = ahora - 75 * 60 * 60 * 1000;
      useClasesStore.setState({ testAhora: new Date(ahora).toISOString() });
      useAthleteStore.setState({
        currentSession: crearSesionPersistida({
          fecha: claveDia(new Date(hace75h)),
          completedAt: new Date(hace75h).toISOString(),
        }),
        sessionStartedAt: hace75h,
      });

      const html = renderToStaticMarkup(React.createElement(InicioMisDias));
      expect(html).toContain("Empezar");
      expect(html).not.toContain("Seguir Día 1");
    });

    it("GIVEN una sesión vigente de hoy con series tildadas WHEN renderiza InicioMisDias THEN muestra 'Seguir Día 1'", () => {
      const ahora = Date.parse("2026-12-02T16:00:00-03:00");
      const hace30m = ahora - 30 * 60_000;
      useClasesStore.setState({ testAhora: new Date(ahora).toISOString() });
      useAthleteStore.setState({
        currentSession: crearSesionPersistida({
          fecha: "2026-12-02",
          completedAt: new Date(hace30m).toISOString(),
        }),
        sessionStartedAt: hace30m,
      });

      const html = renderToStaticMarkup(React.createElement(InicioMisDias));
      expect(html).toContain("Seguir");
    });

    it("GIVEN una sesión de hoy ya finalizada (en sesionesCompletadas) WHEN renderiza InicioMisDias THEN no la trata como en curso", () => {
      const ahora = Date.parse("2026-12-02T16:00:00-03:00");
      const hace30m = ahora - 30 * 60_000;
      useClasesStore.setState({ testAhora: new Date(ahora).toISOString() });
      const sesionCerrada = crearSesionPersistida({
        fecha: "2026-12-02",
        completedAt: new Date(hace30m).toISOString(),
      });
      useAthleteStore.setState({
        currentSession: sesionCerrada,
        sessionStartedAt: null,
        // Semana completa: el héroe vuelve al Día 1, que es justamente la sesión recién cerrada.
        sesionesCompletadas: [
          { id: "22222222-2222-4222-8222-222222222222", dia_id: DIA_2_ID, fecha: new Date(ahora - 26 * 60 * 60 * 1000).toISOString() },
          { id: sesionCerrada.id, dia_id: DIA_1_ID, fecha: new Date(hace30m).toISOString() },
        ],
      });

      const html = renderToStaticMarkup(React.createElement(InicioMisDias));
      expect(html).toContain("Día 1");
      expect(html).not.toContain("Seguir Día 1");
    });
  });

  describe("calcularDuracionMinutos y cota MAX_DURACION_SESION_MIN = 360", () => {
    it("usa el lapso real entre series completadas cuando sessionStartedAt tiene un gap de 75 h", () => {
      expect(MAX_DURACION_SESION_MIN).toBe(360);

      const inicioViejo = Date.parse("2026-11-29T13:00:00-03:00");
      const cierre75hDespues = inicioViejo + 75 * 60 * 60 * 1000;
      const primeraSerie = Date.parse("2026-11-29T13:05:00-03:00");
      const ultimaSerie = Date.parse("2026-11-29T13:47:00-03:00"); // 42 min reales

      const sesion = {
        ejercicios: [
          {
            series: [
              { completada: true, completedAt: new Date(primeraSerie).toISOString() },
              { completada: true, completedAt: new Date(ultimaSerie).toISOString() },
            ],
          },
        ],
      };

      expect(calcularDuracionMinutos(inicioViejo, sesion, cierre75hDespues)).toBe(42);
    });

    it("acota a MAX_DURACION_SESION_MIN (360) ante gap de 75 h sin lapso recuperable entre series", () => {
      const inicioViejo = Date.parse("2026-11-29T13:00:00-03:00");
      const cierre75hDespues = inicioViejo + 75 * 60 * 60 * 1000;

      // Solo 1 serie completada (span = 0) -> cae a tope 360 min (nunca 4500)
      const sesionUnaSerie = {
        ejercicios: [
          {
            series: [{ completada: true, completedAt: new Date(inicioViejo).toISOString() }],
          },
        ],
      };
      expect(calcularDuracionMinutos(inicioViejo, sesionUnaSerie, cierre75hDespues)).toBe(360);

      // Span entre series > 360 min -> cae a tope 360 min
      const sesionSpanAbsurdo = {
        ejercicios: [
          {
            series: [
              { completada: true, completedAt: new Date(inicioViejo).toISOString() },
              { completada: true, completedAt: new Date(cierre75hDespues).toISOString() },
            ],
          },
        ],
      };
      expect(calcularDuracionMinutos(inicioViejo, sesionSpanAbsurdo, cierre75hDespues)).toBe(360);
    });

    it("marcarDiaCompletado con sessionStartedAt de hace 75 h guarda una duración acotada <= 360", () => {
      const hace75h = Date.now() - 75 * 60 * 60 * 1000;
      const sesion = crearSesionPersistida({
        fecha: claveDia(new Date(hace75h)),
        completedAt: new Date(hace75h).toISOString(),
      });

      useAthleteStore.setState({
        currentSession: sesion,
        sessionStartedAt: hace75h,
        diaActivoId: DIA_1_ID,
      });

      useAthleteStore.getState().marcarDiaCompletado(DIA_1_ID, { omitirRecargaProgreso: true });

      const hist = useAthleteStore.getState().historialSesiones[0];
      expect(hist?.sesion.duracion_minutos).toBeLessThanOrEqual(MAX_DURACION_SESION_MIN);
      expect(hist?.sesion.duracion_minutos).toBe(360);
    });

    it("useLiveWorkout expone duracionCierreMinutos acotada y consistente con historialSesiones para CierreDiaModal", () => {
      const hace75h = Date.now() - 75 * 60 * 60 * 1000;
      const sesion = crearSesionPersistida({
        fecha: claveDia(new Date(hace75h)),
        completedAt: new Date(hace75h).toISOString(),
      });

      const CapturaDuracion = () => {
        const { duracionCierreMinutos } = useLiveWorkout();
        return React.createElement("span", null, `DUR:${duracionCierreMinutos}`);
      };

      // Sin historial todavía, pero con sessionStartedAt de hace 75 h -> acotada a 360 (jamás ~4500)
      useAthleteStore.setState({
        currentSession: sesion,
        sessionStartedAt: hace75h,
        historialSesiones: [],
      });
      const htmlSinHist = renderToStaticMarkup(React.createElement(CapturaDuracion));
      expect(htmlSinHist).toContain("DUR:360");

      // Con duración guardada en historialSesiones (48 min) y sessionStartedAt ya reseteado -> usa 48
      useAthleteStore.setState({
        sessionStartedAt: null,
        historialSesiones: [
          {
            sesion: {
              id: sesion.id,
              alumno_id: ALUMNO_ID,
              dia_id: DIA_1_ID,
              fecha: new Date().toISOString(),
              duracion_minutos: 48,
              volumen_total_kg: 160,
              effective_volume_kg: 160,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            } as any,
            series: [],
          },
        ],
      });
      const htmlConHist = renderToStaticMarkup(React.createElement(CapturaDuracion));
      expect(htmlConHist).toContain("DUR:48");
    });
  });

  describe("formatearCronometroSesion y render en EjercicioActivo + RutinaDelDia", () => {
    it("formatea < 3600 s como MM:SS y >= 3600 s como H:MM:SS", () => {
      expect(formatearCronometroSesion(0)).toBe("00:00");
      expect(formatearCronometroSesion(-10)).toBe("00:00");
      expect(formatearCronometroSesion(65)).toBe("01:05");
      expect(formatearCronometroSesion(3599)).toBe("59:59");
      expect(formatearCronometroSesion(3600)).toBe("1:00:00");
      expect(formatearCronometroSesion(3912)).toBe("1:05:12");
      expect(formatearCronometroSesion(7325)).toBe("2:02:05");
      expect(formatearCronometroSesion(269978)).toBe("74:59:38");
    });

    it("EjercicioActivo y RutinaDelDia muestran H:MM:SS para >= 3600 s y MM:SS para < 3600 s", () => {
      vi.useFakeTimers();
      try {
        const ahora = Date.parse("2026-12-02T16:00:00-03:00");
        vi.setSystemTime(ahora);

        const sesion = crearSesionPersistida({
          fecha: "2026-12-02",
          completedAt: new Date(ahora - 3912_000).toISOString(),
        });

        // >= 3600 s -> 1:05:12
        useAthleteStore.setState({
          currentSession: sesion,
          diaActivoId: DIA_1_ID,
          ejercicioAbiertoId: ER_1_ID,
          sessionStartedAt: ahora - 3912_000,
        });

        const htmlEjHoras = renderToStaticMarkup(React.createElement(EjercicioActivo));
        const htmlRutHoras = renderToStaticMarkup(React.createElement(RutinaDelDia));
        expect(htmlEjHoras).toContain("1:05:12");
        expect(htmlRutHoras).toContain("1:05:12");

        // < 3600 s -> 15:30
        useAthleteStore.setState({
          sessionStartedAt: ahora - (15 * 60 + 30) * 1000,
        });
        const htmlEjMin = renderToStaticMarkup(React.createElement(EjercicioActivo));
        const htmlRutMin = renderToStaticMarkup(React.createElement(RutinaDelDia));
        expect(htmlEjMin).toContain("15:30");
        expect(htmlRutMin).toContain("15:30");
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
