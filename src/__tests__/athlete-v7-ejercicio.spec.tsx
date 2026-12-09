import fs from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as soundModule from "@/lib/sound";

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

vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});

vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState()),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

import { EjercicioActivo, discosPorLado, hayCampoVacio, parsearPesoDecimal, rpeObjetivoPrescrito } from "@/components/athlete/ejercicio-activo";
import { RestTimer } from "@/components/athlete/rest-timer";
import { resolverPasoUnilateral, useLiveWorkout } from "@/components/athlete/use-live-workout";
import { useAthleteStore, type LiveWorkoutSession } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

const SESION_BASE: LiveWorkoutSession = {
  id: "11111111-1111-4111-8111-111111111111",
  nombre_rutina: "Lucía Fernández: DÍA 1",
  fecha: "2026-11-17",
  studentId: "22222222-2222-4222-8222-222222222222",
  studentName: "Lucía Fernández",
  dia_id: "33333333-3333-4333-8333-333333333333",
  molestias: [],
  ejercicios: [
    {
      id: "ej-sq",
      ejercicio_id: "cat-sq",
      nombre: "Sentadilla con barra",
      musculos_principales: ["Piernas"],
      usa_barra: true,
      descanso_segundos: 150,
      rpe_objetivo: 8,
      repeticiones_objetivo: "6-8",
      series: [
        { numero_serie: 1, peso_kg: 62.5, reps_hechas: 7, rpe_real: 8, completada: false, estimated1RM: 77 },
        { numero_serie: 2, peso_kg: 62.5, reps_hechas: 7, rpe_real: 8, completada: false, estimated1RM: 77 },
      ],
    },
    {
      id: "ej-zb",
      ejercicio_id: "cat-zb",
      nombre: "Zancada búlgara",
      musculos_principales: ["Piernas"],
      descanso_segundos: 90,
      rpe_objetivo: 8,
      repeticiones_objetivo: "10",
      es_unilateral: true,
      series: [
        { numero_serie: 1, peso_kg: 14.5, reps_hechas: 10, rpe_real: 8, completada: false, estimated1RM: 19 },
        { numero_serie: 2, peso_kg: 14.5, reps_hechas: 10, rpe_real: 8, completada: false, estimated1RM: 19 },
      ],
    },
  ],
};

describe("Athlete v7 · FE-05 Pantalla del ejercicio", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useOfflineQueueStore.setState({
      isOnline: true,
      pendingEvents: [],
      syncError: null,
    });
    useAthleteStore.setState({
      onboardingCompletado: true,
      diaActivoId: SESION_BASE.dia_id!,
      ejercicioAbiertoId: "ej-sq",
      sessionStartedAt: Date.now() - 60_000,
      nivelVistaAlumno: "SIMPLE",
      vistaRecomendadaCoach: "SIMPLE",
      vistaElegidaPorAlumno: null,
      mostrarTimerDescanso: true,
      toastSesion: null,
      restTimer: {
        isActive: false,
        isPaused: false,
        secondsRemaining: 0,
        totalSeconds: 0,
        exerciseName: "",
        setNumber: 1,
      },
      currentSession: structuredClone(SESION_BASE),
    });
  });

  it("CP1-CP3 & CP5: renderiza cabecera, aproximación en línea, tarjeta de serie y vista Técnica (discosPorLado)", () => {
    const htmlSimple = renderToStaticMarkup(<EjercicioActivo />);
    expect(htmlSimple).toContain("Sentadilla con barra");
    expect(htmlSimple).toContain("Aproximación");
    expect(htmlSimple).toContain("Calculada desde tu peso de trabajo (62,5 kg) · opcional");
    expect(htmlSimple).toContain("Registrar serie 1");
    expect(htmlSimple).not.toContain('data-testid="vista-tecnica"');

    useAthleteStore.setState({ nivelVistaAlumno: "TECNICA" });
    const htmlTec = renderToStaticMarkup(<EjercicioActivo />);
    expect(htmlTec).toContain('data-testid="vista-tecnica"');
    expect(htmlTec).toContain("Carga por lado");
    expect(discosPorLado(70, 20)).toEqual({ perSide: 25, discos: [25], resto: 0 });
  });

  it("CP4: ejercicio unilateral muestra selector compacto = D/I | D/I y botón 'Registrar serie 1'", () => {
    useAthleteStore.setState({ ejercicioAbiertoId: "ej-zb" });
    const html = renderToStaticMarkup(<EjercicioActivo />);

    expect(html).toContain('data-testid="badge-unilateral"');
    expect(html).toContain("Por lado");
    expect(html).toContain('data-testid="unilateral-indicator"');
    expect(html).toContain('data-testid="uni-mode-same"');
    expect(html).toContain('data-testid="uni-mode-split"');
    expect(html).toMatch(/aria-label="Mismo peso en Derecha e Izquierda"[^>]*>= D\/I</);
    expect(html).toMatch(/aria-label="Separar Derecha e Izquierda"[^>]*>D\/I</);
    expect(html).not.toContain("Igual D/I");
    expect(html).not.toContain("Separar D/I");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("Registrar serie 1");
  });

  it("CP2: ingreso manual decimal acepta punto y coma ('62,5' y '62.5' -> 62.5, nunca 625) y actualiza el store", () => {
    expect(parsearPesoDecimal("62,5")).toBe(62.5);
    expect(parsearPesoDecimal("62.5")).toBe(62.5);
    expect(parsearPesoDecimal("12.5")).toBe(12.5);
    expect(parsearPesoDecimal("62.")).toBe(62);
    expect(parsearPesoDecimal("62,")).toBe(62);
    expect(parsearPesoDecimal("")).toBe(0);
    expect(parsearPesoDecimal("-10")).toBe(0);

    let hookApi!: ReturnType<typeof useLiveWorkout>;
    function HookProbe() {
      hookApi = useLiveWorkout();
      return null;
    }

    renderToStaticMarkup(<HookProbe />);
    hookApi.handleDirectUpdatePeso(parsearPesoDecimal("12.5"));
    expect(useAthleteStore.getState().currentSession.ejercicios[0]?.series[0]?.peso_kg).toBe(12.5);

    hookApi.handleDirectUpdatePeso(parsearPesoDecimal("62.5"));
    expect(useAthleteStore.getState().currentSession.ejercicios[0]?.series[0]?.peso_kg).toBe(62.5);

    hookApi.handleDirectUpdatePeso(parsearPesoDecimal("62,5"));
    expect(useAthleteStore.getState().currentSession.ejercicios[0]?.series[0]?.peso_kg).toBe(62.5);

    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('value="62,5"');
  });

  it("CP4: flujo unilateral D/I guarda el primer lado sin enviar serie al store, cambia a I con toast y al completar ambos envía 1 sola serie con D", () => {
    useAthleteStore.setState({ ejercicioAbiertoId: "ej-zb" });

    let hookApi!: ReturnType<typeof useLiveWorkout>;
    function HookProbe() {
      hookApi = useLiveWorkout();
      return null;
    }

    renderToStaticMarkup(<HookProbe />);
    expect(hookApi.uniSide).toBe("D");
    expect(hookApi.uniPend).toEqual({ D: null, I: null });

    // Primer toque: registra D sin completar ninguna serie en el store ni encolar offline
    hookApi.handleRegistrarUnilateral(false);
    const ejTrasD = useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "ej-zb");
    expect(ejTrasD?.series[0]?.completada).toBe(false);
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(0);
    expect(useAthleteStore.getState().toastSesion).toEqual({
      mensaje: "Derecha registrada. Ahora izquierda.",
      tipo: "ok",
    });

    // Transición completa D -> I -> 1 serie enviada con payload de D y orden inverso I -> D
    const paso1 = resolverPasoUnilateral("D", { D: null, I: null }, { kg: 14.5, reps: 10 });
    expect(paso1).toEqual({
      completed: false,
      nextPend: { D: { kg: 14.5, reps: 10 }, I: null },
      nextSide: "I",
      toastMensaje: "Derecha registrada. Ahora izquierda.",
    });
    if (paso1.completed) throw new Error("Se esperaba paso intermedio");

    const paso2 = resolverPasoUnilateral(paso1.nextSide, paso1.nextPend, { kg: 12, reps: 8 });
    expect(paso2).toEqual({
      completed: true,
      nextPend: { D: null, I: null },
      nextSide: "D",
      pair: { D: { kg: 14.5, reps: 10 }, I: { kg: 12, reps: 8 } },
      payload: { pesoKg: 14.5, reps: 10 },
    });
    if (!paso2.completed) throw new Error("Se esperaba confirmación del par unilateral");

    const inverso = resolverPasoUnilateral("I", { D: null, I: null }, { kg: 14.5, reps: 10 });
    expect(inverso).toEqual({
      completed: false,
      nextPend: { D: null, I: { kg: 14.5, reps: 10 } },
      nextSide: "D",
      toastMensaje: "Izquierda registrada. Ahora derecha.",
    });

    // Al completar ambos lados se registra 1 sola serie en el store con el payload de D
    hookApi.handleRegistrarSerie(false, paso2.payload);
    const ejTrasAmbos = useAthleteStore.getState().currentSession.ejercicios.find((e) => e.id === "ej-zb");
    expect(ejTrasAmbos?.series[0]?.completada).toBe(true);
    expect(ejTrasAmbos?.series[0]?.peso_kg).toBe(14.5);
    expect(ejTrasAmbos?.series[0]?.reps_hechas).toBe(10);
    expect(ejTrasAmbos?.series[1]?.completada).toBe(false);
    expect(useOfflineQueueStore.getState().pendingEvents).toHaveLength(1);

    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('data-testid="registradas"');
    expect(html).toContain("D 14,5×10 · I 14,5×10");
  });

  it("CP6 (GOZS-957): Registradas no muestra 'En el teléfono' aun con pendingEvents, ofrece el lápiz y mantiene la barra de error", () => {
    useAthleteStore.getState().completeSet("ej-sq", 1);
    useOfflineQueueStore.setState({
      syncError: "Error de red",
      pendingEvents: [
        {
          id: "ev-1",
          action: "WORKOUT_SET_COMPLETED",
          payload: { exerciseId: "ej-sq", setNumber: 1, sessionId: SESION_BASE.id },
          createdAt: "2026-11-17T10:00:00Z",
        },
      ],
    });
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('data-testid="sync-error-notice"');
    expect(html).toContain('data-testid="registradas"');
    expect(html).not.toContain('data-testid="serie-en-telefono"');
    expect(html).not.toContain("En el teléfono");
    expect(html).not.toContain('data-testid="serie-guardada"');
    expect(html).toContain('data-testid="btn-editar-serie-registrada-ej-sq-1"');
    expect(html).toContain('aria-label="Corregir serie 1 de Sentadilla con barra"');
  });

  it("CP7: RestTimer muestra tiempo transcurrido en .a-restbar y tickTimer al terminar dispara sonido, vibración y toast", () => {
    const soundSpy = vi.spyOn(soundModule, "playRestTimerAlert");
    const vibSpy = vi.spyOn(soundModule, "triggerHapticVibration");

    useAthleteStore.getState().startRestTimer(90, "Sentadilla con barra", 2);
    useAthleteStore.getState().tickTimer();

    const html = renderToStaticMarkup(<RestTimer />);
    expect(html).toContain('class="a-restbar"');
    expect(html).toContain("0:01");
    expect(html).toContain("de 1:30 · faltan 1:29");

    useAthleteStore.getState().startRestTimer(1, "Sentadilla con barra", 2);
    useAthleteStore.getState().tickTimer();

    expect(soundSpy).toHaveBeenCalledTimes(1);
    expect(vibSpy).toHaveBeenCalledWith([300, 150, 300]);
    expect(useAthleteStore.getState().toastSesion).toEqual({
      mensaje: "Terminó el descanso. A la serie.",
      tipo: "ok",
    });
  });
  it("GOZS-1096 B3: Peso o Reps vacíos bloquean el registro (hayCampoVacio) y el botón sale disabled", () => {
    expect(hayCampoVacio("", "7")).toBe(true);
    expect(hayCampoVacio("62,5", "")).toBe(true);
    expect(hayCampoVacio("  ", null)).toBe(true);
    expect(hayCampoVacio(null, null)).toBe(false);
    expect(hayCampoVacio("0", "7")).toBe(false);
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*data-testid="registrar-serie-btn"/);
  });

  it("GOZS-1096 B3: doble click rápido en Serie 2 registra exactamente 1 serie", () => {
    const base = useAthleteStore.getState().currentSession;
    const sesion = structuredClone(base);
    sesion.ejercicios[0]!.series[0]!.completada = true; // la Serie 2 queda activa
    useAthleteStore.setState({ currentSession: sesion });
    let hookApi!: ReturnType<typeof useLiveWorkout>;
    function HookProbe() {
      hookApi = useLiveWorkout();
      return null;
    }
    renderToStaticMarkup(<HookProbe />);
    const hechas = () =>
      useAthleteStore.getState().currentSession.ejercicios[0]!.series.filter((x) => x.completada).length;
    const antes = hechas();
    hookApi.handleDirectUpdatePeso(60);
    hookApi.handleDirectUpdateReps(6);
    const registrar = hookApi.handleRegistrarSerie; // closure viejo: simula 2 clicks antes de re-render
    registrar(false);
    registrar(false);
    expect(hechas() - antes).toBe(1);
  });

  it("GOZS-1096 B4: sin rpe_objetivo no se muestra 'RPE objetivo 8' en vista Técnica", () => {
    expect(rpeObjetivoPrescrito(null)).toBeNull();
    expect(rpeObjetivoPrescrito("")).toBeNull();
    expect(rpeObjetivoPrescrito(0)).toBeNull();
    expect(rpeObjetivoPrescrito(8)).toBe(8);
    const sesion = structuredClone(SESION_BASE);
    (sesion.ejercicios[0] as { rpe_objetivo: unknown }).rpe_objetivo = null;
    useAthleteStore.setState({ currentSession: sesion, nivelVistaAlumno: "TECNICA" });
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toContain('data-testid="vista-tecnica"');
    expect(html).not.toContain("RPE objetivo");
    expect(html).not.toContain("prescrito por tu coach");
  });

  it("GOZS-1096 C2/C3: Superserie tiene input decimal de peso y CSS coarse >= 48px", () => {
    const sesion = structuredClone(SESION_BASE);
    sesion.ejercicios.forEach((e) => {
      (e as { es_superserie?: boolean; grupo_superserie?: number }).es_superserie = true;
      (e as { grupo_superserie?: number }).grupo_superserie = 1;
    });
    useAthleteStore.setState({ currentSession: sesion });
    const html = renderToStaticMarkup(<EjercicioActivo />);
    expect(html).toMatch(/data-testid="ss-peso-input-ej-sq"[^>]*/);
    expect(html).toMatch(/inputMode="decimal"[^>]*aria-label="Peso en kilogramos de Sentadilla con barra"/);
    const css = fs.readFileSync("src/app/(athlete)/athlete/athlete-v7.css", "utf8");
    const coarse = css.slice(css.lastIndexOf("@media (pointer: coarse)"));
    expect(coarse).toMatch(/\.a-mini-step button[^}]*width: 48px;[^}]*height: 48px/);
    expect(coarse).toMatch(/\.a-ss-pill[^}]*min-width: 48px;[^}]*min-height: 48px/);
  });
});
