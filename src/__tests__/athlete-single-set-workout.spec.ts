import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";

describe("Athlete App: Ejercicio de a una serie + Registro del día editable (GOZS-148)", () => {
  const ejercicioActivoPath = path.resolve(__dirname, "../components/athlete/ejercicio-activo.tsx");
  const rutinaDelDiaPath = path.resolve(__dirname, "../components/athlete/rutina-del-dia.tsx");
  const popoverPath = path.resolve(__dirname, "../components/ui/popover.tsx");
  const tabsPath = path.resolve(__dirname, "../components/ui/tabs.tsx");

  const ejercicioActivoCode = fs.readFileSync(ejercicioActivoPath, "utf-8");
  const rutinaDelDiaCode = fs.readFileSync(rutinaDelDiaPath, "utf-8");
  const ultimaVezCode = fs.readFileSync(path.resolve(__dirname, "../components/athlete/ultima-vez.tsx"), "utf-8");

  beforeEach(() => {
    useOfflineQueueStore.setState({
      isOnline: true,
      pendingEvents: [],
      syncError: null,
    });

    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.getState().setMembershipStatus("ACTIVE");
    useAthleteStore.getState().stopTimer();
    useAthleteStore.getState().setMostrarTimerDescanso(true);
    vi.restoreAllMocks();
  });

  describe("1. Avance de a una serie y precarga de peso y reps", () => {
    it("al completar la serie 1, la marca completada y precarga peso y reps en la serie 2", () => {
      const store = useAthleteStore.getState();
      const exerciseId = "ej-sentadilla-1";

      // Ajustar serie 1 a 25 kg x 10 reps
      store.updateSetField(exerciseId, 1, "peso_kg", 25);
      store.updateSetField(exerciseId, 1, "reps_hechas", 10);

      // Completar serie 1
      store.completeSet(exerciseId, 1);

      const stateAfter = useAthleteStore.getState();
      const exercise = stateAfter.currentSession.ejercicios.find((e) => e.id === exerciseId);
      const set1 = exercise?.series.find((s) => s.numero_serie === 1);
      const set2 = exercise?.series.find((s) => s.numero_serie === 2);

      // Serie 1 completada
      expect(set1?.completada).toBe(true);
      expect(set1?.peso_kg).toBe(25);
      expect(set1?.reps_hechas).toBe(10);

      // Serie 2 aún no completada pero con peso y reps precargados de la última vez
      expect(set2?.completada).toBe(false);
      expect(set2?.peso_kg).toBe(25);
      expect(set2?.reps_hechas).toBe(10);
    });

    it("el componente ejercicio-activo muestra una sola tarjeta visible para la serie actual (FE-05)", () => {
      expect(ejercicioActivoCode).toContain('data-testid={`single-set-card-${ej.id}-${serie.numero_serie}`}');
      expect(ejercicioActivoCode).toContain('data-testid="registrar-serie-btn"');
      expect(ejercicioActivoCode).toContain("{serie.numero_serie}");
      expect(ejercicioActivoCode).toContain("{ej.series.length}");
      expect(ejercicioActivoCode).toContain('data-testid="ultima-vez"');
      expect(ejercicioActivoCode).toContain("Última vez:");
      expect(ultimaVezCode).toContain("Última vez:");
      expect(ejercicioActivoCode).not.toContain("last_session_weight_kg || serie.peso_kg");
    });

    it("GOZS-957: la lista de registradas no muestra estado por fila y ofrece el lápiz de corrección compartido", () => {
      expect(ejercicioActivoCode).toContain('data-testid="registradas"');
      expect(ejercicioActivoCode).not.toContain("serie-en-telefono");
      expect(ejercicioActivoCode).not.toContain("serie-guardada");
      expect(ejercicioActivoCode).toContain("btn-editar-serie-registrada-");
      expect(ejercicioActivoCode).toContain("<CorregirSerieSheet");
    });
  });

  describe("2. Sin chip ni ayuda de descanso en la barra de herramientas (GOZS-949)", () => {
    it("ejercicio-activo ya no renderiza el chip de descanso ni su explicación", () => {
      expect(ejercicioActivoCode).not.toContain("descanso-chip");
      expect(ejercicioActivoCode).not.toContain("descanso-popover-content");
      expect(ejercicioActivoCode).not.toContain("descansoInfo");
      expect(ejercicioActivoCode).not.toContain(
        "Es lo que tu coach recomienda entre una serie y la siguiente."
      );
      // El cronómetro de descanso entre series sigue usando ej.descanso_segundos.
      expect(ejercicioActivoCode).toContain("ej.descanso_segundos");
    });

    it("los componentes primitivos Tabs y Popover existen y son ligeros sin dependencias pesadas", () => {
      expect(fs.existsSync(popoverPath)).toBe(true);
      expect(fs.existsSync(tabsPath)).toBe(true);
      const popoverCode = fs.readFileSync(popoverPath, "utf-8");
      const tabsCode = fs.readFileSync(tabsPath, "utf-8");
      expect(popoverCode).not.toContain("@radix-ui");
      expect(tabsCode).not.toContain("@radix-ui");
    });
  });

  describe("3. Pestañas Entrenar | Registro de la sesión y edición en línea de series (FE-04)", () => {
    it("rutina-del-dia expone pestañas para Registro de la sesión", () => {
      expect(rutinaDelDiaCode).toContain('data-testid="tab-entrenar"');
      expect(rutinaDelDiaCode).toContain('data-testid="tab-registro-dia"');
      expect(rutinaDelDiaCode).toContain('data-testid="registro-dia-container"');
    });

    it("permite editar una serie ya completada y persiste en el store y cola offline", () => {
      const store = useAthleteStore.getState();
      const exerciseId = "ej-sentadilla-1";

      // 1. Completar serie 1 con 20 kg x 8 reps
      store.updateSetField(exerciseId, 1, "peso_kg", 20);
      store.updateSetField(exerciseId, 1, "reps_hechas", 8);
      store.completeSet(exerciseId, 1);

      // 2. Simular modo offline
      useOfflineQueueStore.getState().setOnlineStatus(false);
      useOfflineQueueStore.getState().clearQueue();

      // 3. Editar la serie completada en Registro del día a 25 kg x 10 reps
      store.editCompletedSet(exerciseId, 1, 25, 10);

      const stateAfter = useAthleteStore.getState();
      const updatedSet = stateAfter.currentSession.ejercicios
        .find((e) => e.id === exerciseId)
        ?.series.find((s) => s.numero_serie === 1);

      // Verificación en store local
      expect(updatedSet?.peso_kg).toBe(25);
      expect(updatedSet?.reps_hechas).toBe(10);
      expect(updatedSet?.estimated1RM).toBeCloseTo(33.333, 2);

      // Verificación en cola offline
      const pendingEvents = useOfflineQueueStore.getState().pendingEvents;
      expect(pendingEvents).toHaveLength(1);
      const event = pendingEvents[0];
      expect(event?.action).toBe("WORKOUT_SET_UPDATED");
      expect(event?.payload).toMatchObject({
        exerciseId,
        setNumber: 1,
        pesoKg: 25,
        reps: 10,
      });
    });

    it("expone filas de registro (log-row), lápiz de corrección (GOZS-957) y Terminar sesión en rutina-del-dia.tsx y handleSaveEdit en use-live-workout.ts", () => {
      const hookCode = fs.readFileSync(path.resolve(__dirname, "../components/athlete/use-live-workout.ts"), "utf-8");
      expect(rutinaDelDiaCode).toContain('data-testid={`log-row-${ej.id}-${s.numero_serie}`}');
      expect(rutinaDelDiaCode).not.toContain("En el teléfono");
      expect(rutinaDelDiaCode).toContain("btn-editar-serie-sesion-");
      expect(rutinaDelDiaCode).toContain("<CorregirSerieSheet");
      expect(hookCode).toContain("handleSaveEdit");
      expect(rutinaDelDiaCode).toContain("Terminar sesión");
      expect(rutinaDelDiaCode).toContain('data-testid="terminar-entrenamiento-btn"');
      expect(hookCode).toContain("editCompletedSet(");
    });
  });

  describe("4. Comportamiento del Timer según la preferencia mostrarTimerDescanso", () => {
    it("GIVEN mostrarTimerDescanso === true, WHEN se completa una serie, THEN inicia el temporizador", () => {
      const store = useAthleteStore.getState();
      store.setMostrarTimerDescanso(true);
      expect(useAthleteStore.getState().restTimer.isActive).toBe(false);

      store.completeSet("ej-sentadilla-1", 1);

      expect(useAthleteStore.getState().restTimer.isActive).toBe(true);
      expect(useAthleteStore.getState().restTimer.secondsRemaining).toBe(90);
    });

    it("GIVEN mostrarTimerDescanso === false, WHEN se completa una serie, THEN NO inicia el temporizador", () => {
      const store = useAthleteStore.getState();
      store.setMostrarTimerDescanso(false);
      store.stopTimer();

      expect(useAthleteStore.getState().restTimer.isActive).toBe(false);

      store.completeSet("ej-sentadilla-1", 1);

      // El temporizador debe permanecer inactivo
      expect(useAthleteStore.getState().restTimer.isActive).toBe(false);
    });
  });

  describe("5. Vista Técnica conserva extras dentro de la tarjeta única (D-20, D-21)", () => {
    it("conserva RPE, 1RM, discos por lado en Técnica y aproximación en línea", () => {
      expect(ejercicioActivoCode).toContain("!isSimpleView && !esTiempo && (");
      expect(ejercicioActivoCode).toContain('data-testid="input-rpe"');
      expect(ejercicioActivoCode).toContain("Tipo de serie");
      expect(ejercicioActivoCode).toContain('data-testid={`warmup-btn-${ej.id}`}');
      expect(ejercicioActivoCode).toContain("discosPorLado");
      expect(ejercicioActivoCode).not.toContain("PlateCalculatorModal");
      expect(ejercicioActivoCode).toContain("Math.round(serie.estimated1RM)");
    });
  });
});
