import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { supabase } from "@/lib/supabase/client";
import { simularLoteNoDesplegado } from "./helpers/lote-no-desplegado";
import { setStorageUser } from "@/lib/user-storage";
import { acotarDuracionParaPersistir, MAX_DURACION_SESION_MIN } from "@/lib/athlete/sesion-vigencia";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const ALUMNO_ID = "11111111-1111-4111-8111-111111111111";
const DIA_ID = "33333333-3333-4333-8333-333333333333";
const SESION_ID = "66666666-6666-4666-8666-666666666666";

function sesionConSerie(completedAtMs: number): LiveWorkoutSession {
  return {
    id: SESION_ID,
    nombre_rutina: "Tren superior",
    fecha: "2026-11-29",
    studentId: ALUMNO_ID,
    dia_id: DIA_ID,
    ejercicios: [
      {
        id: "55555555-5555-4555-8555-555555555552",
        ejercicio_id: "44444444-4444-4444-8444-444444444442",
        nombre: "Remo sentado",
        musculos_principales: ["Espalda"],
        descanso_segundos: 90,
        rpe_objetivo: 8,
        repeticiones_objetivo: "10",
        series: [
          {
            numero_serie: 1,
            peso_kg: 50,
            reps_hechas: 10,
            rpe_real: null,
            completada: true,
            estimated1RM: 66,
            completedAt: new Date(completedAtMs).toISOString(),
            set_type: "NORMAL",
          },
        ],
      },
    ],
  };
}

function espiarUpserts(): any[] {
  const sesionUpserts: any[] = [];
  vi.spyOn(supabase, "from").mockImplementation(((table: string) => ({
    upsert: vi.fn().mockImplementation(async (payload: any) => {
      if (table === "registro_sesiones") sesionUpserts.push(payload);
      return { error: null };
    }),
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [] }),
    }),
  })) as any);
  return sesionUpserts;
}

describe("GOZS-1065 · acotarDuracionParaPersistir (CHECK DB [0, 480])", () => {
  it("acota por encima del tope, redondea y anula valores inválidos", () => {
    expect(acotarDuracionParaPersistir(4500)).toBe(MAX_DURACION_SESION_MIN);
    expect(acotarDuracionParaPersistir(481)).toBe(MAX_DURACION_SESION_MIN);
    expect(acotarDuracionParaPersistir(42.4)).toBe(42);
    expect(acotarDuracionParaPersistir(0)).toBe(0);
    expect(acotarDuracionParaPersistir(-1)).toBeNull();
    expect(acotarDuracionParaPersistir(Number.NaN)).toBeNull();
    expect(acotarDuracionParaPersistir(Number.POSITIVE_INFINITY)).toBeNull();
    expect(acotarDuracionParaPersistir(null)).toBeNull();
    expect(acotarDuracionParaPersistir(undefined)).toBeNull();
  });
});

describe("GOZS-1065 · syncSessionToSupabase nunca envía duracion_minutos fuera de rango", () => {
  beforeEach(() => {
    setStorageUser(null);
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.setState({
      planAlumno: null,
      sesionesCompletadas: [],
      historialSesiones: [],
      toastSesion: null,
      sessionStartedAt: null,
    });
    vi.restoreAllMocks();
    simularLoteNoDesplegado(supabase);
  });

  afterEach(() => {
    setStorageUser(null);
    vi.restoreAllMocks();
  });

  it("GIVEN una duración histórica de 4500 min en el historial WHEN se sincroniza THEN el upsert lleva 360", async () => {
    const sesionUpserts = espiarUpserts();
    const sesion = sesionConSerie(Date.now() - 20 * 60_000);
    useAthleteStore.setState({
      currentSession: sesion,
      sessionStartedAt: null,
      historialSesiones: [{ sesion: { ...sesion, duracion_minutos: 4500 } } as any],
    });

    await useAthleteStore.getState().syncSessionToSupabase();
    expect(sesionUpserts[0].duracion_minutos).toBe(MAX_DURACION_SESION_MIN);
  });

  it("GIVEN una duración histórica negativa WHEN se sincroniza THEN el upsert lleva null", async () => {
    const sesionUpserts = espiarUpserts();
    const sesion = sesionConSerie(Date.now() - 20 * 60_000);
    useAthleteStore.setState({
      currentSession: sesion,
      sessionStartedAt: null,
      historialSesiones: [{ sesion: { ...sesion, duracion_minutos: -5 } } as any],
    });

    await useAthleteStore.getState().syncSessionToSupabase();
    expect(sesionUpserts[0].duracion_minutos).toBeNull();
  });

  it("GIVEN un sessionStartedAt de hace 75 h WHEN se sincroniza THEN el upsert queda <= 360", async () => {
    const sesionUpserts = espiarUpserts();
    useAthleteStore.setState({
      currentSession: sesionConSerie(Date.now() - 75 * 60 * 60_000),
      sessionStartedAt: Date.now() - 75 * 60 * 60_000,
    });

    await useAthleteStore.getState().syncSessionToSupabase();
    expect(sesionUpserts[0].duracion_minutos).toBeLessThanOrEqual(MAX_DURACION_SESION_MIN);
    expect(sesionUpserts[0].duracion_minutos).toBeGreaterThanOrEqual(1);
  });
});
