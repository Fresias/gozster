import { sembrarPlanAlumno } from "./helpers/plan-alumno-seed";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { useAthleteStore } from "@/store/use-athlete-store";
import { resetBackoffCola, useOfflineQueueStore } from "@/store/use-offline-queue";
import { supabase } from "@/lib/supabase/client";
import { simularLoteNoDesplegado } from "./helpers/lote-no-desplegado";
import {
  CHIPS_MOTIVOS_CAMBIO,
} from "@/components/athlete/inicio-mis-dias";
import {
  formatCambioDia,
  MOTIVOS_CAMBIO_DIA_MAP,
} from "@/components/coach/historical-loads-drawer";
import { SINT_ALUMNOS, SINT_DIAS, SINT_PLANES } from "@/__tests__/helpers/datos-sinteticos";
import type { DiaRutina, MotivoCambioDia } from "@/types/database.types";

vi.mock("@/lib/supabase/client", async () => {
  const { createSupabaseClientMock } = await import("./helpers/supabase-client-mock");
  return { supabase: createSupabaseClientMock() };
});

describe("GOZS-149: Athlete App motivo del cambio de día (chips + vista coach)", () => {
  const inicioMisDiasPath = path.resolve(__dirname, "../components/athlete/inicio-mis-dias.tsx");
  const historicalDrawerPath = path.resolve(__dirname, "../components/coach/historical-loads-drawer.tsx");
  const athleteStorePath = path.resolve(__dirname, "../store/use-athlete-store.ts");

  const inicioCode = fs.readFileSync(inicioMisDiasPath, "utf-8");
  const drawerCode = fs.readFileSync(historicalDrawerPath, "utf-8");
  const storeCode = fs.readFileSync(athleteStorePath, "utf-8");

  beforeEach(() => {
    resetBackoffCola();
    useAthleteStore.getState().resetSessionToDefaults();
    useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [], syncError: null });
    vi.restoreAllMocks();
    simularLoteNoDesplegado(supabase);
  });

  describe("1. Chips de motivo en el Sheet 'Hacer otro día'", () => {
    it("define los 5 chips con los valores y textos exactos requeridos", () => {
      expect(CHIPS_MOTIVOS_CAMBIO).toHaveLength(5);
      expect(CHIPS_MOTIVOS_CAMBIO).toEqual([
        { id: "CANSANCIO_DEPORTE", label: "Cansancio / otro deporte" },
        { id: "MOLESTIA", label: "Molestia" },
        { id: "POCO_TIEMPO", label: "Poco tiempo" },
        { id: "EQUIPO_OCUPADO", label: "Máquina ocupada" },
        { id: "ORDEN_ENTRENADOR", label: "Orden del entrenador" },
      ]);
    });

    it("el componente InicioMisDias contiene la sección con el label y los chips con altura h-11", () => {
      expect(inicioCode).toContain('data-testid="seccion-motivo-cambio-dia"');
      expect(inicioCode).toContain("¿Por qué cambiás? (opcional)");
      expect(inicioCode).toContain("h-11");
      expect(inicioCode).toContain("rounded-full");
      expect(inicioCode).toContain('data-testid={`chip-motivo-${chip.id.toLowerCase()}`}');
    });

    it("los chips son deseleccionables (toggle a null al tocar el chip activo)", () => {
      expect(inicioCode).toContain("setSheetMotivo((prev) => (prev === chip.id ? null : chip.id))");
    });

    it("el motivo es opcional: confirmar sin elegir motivo permite continuar normalmente", () => {
      const store = useAthleteStore.getState();
      // Cambiar de día sin motivo
      store.elegirOtroDia("dia-test-3", null, "dia-test-2");

      expect(useAthleteStore.getState().diaElegidoHoyId).toBe("dia-test-3");
      expect(useAthleteStore.getState().motivoCambioDia).toBeNull();
      expect(useAthleteStore.getState().diaSugeridoId).toBe("dia-test-2");
    });
  });

  describe("2. Persistencia en store y sincronización diferida al completar series o finalizar (GH #769)", () => {
    function espiarUpsertsSupabase() {
      const upserts: Array<{ table: string; payload: unknown }> = [];
      const sb = supabase as unknown as { from: (table: string) => Record<string, unknown> };
      const originalFrom = sb.from.bind(sb);
      vi.spyOn(sb, "from").mockImplementation((table: string) => {
        const builder = originalFrom(table);
        const originalUpsert = builder.upsert as (...args: unknown[]) => unknown;
        builder.upsert = (payload: unknown, ...rest: unknown[]) => {
          upserts.push({ table, payload });
          return originalUpsert(payload, ...rest);
        };
        return builder;
      });
      return upserts;
    }

    it("GIVEN un alumno que elige otro día con motivo y llama empezarDia WHEN no completa series ni finaliza THEN conserva dia_sugerido_id y motivo_cambio_dia en estado sin upsert ni evento CAMBIO_DIA_REGISTRADO", () => {
      const upserts = espiarUpsertsSupabase();
      const store = useAthleteStore.getState();
      const motivo: MotivoCambioDia = "CANSANCIO_DEPORTE";
      const alumnoReal = SINT_ALUMNOS[1]!;
      const diasAlumno = SINT_DIAS.filter((d) => d.plan_id === SINT_PLANES[1]!.id);
      const diaSugerido = diasAlumno[0]!.id;
      const diaElegido = diasAlumno[1]!.id;

      store.elegirOtroDia(diaElegido, motivo, diaSugerido);
      sembrarPlanAlumno(alumnoReal.id);
      store.empezarDia(diaElegido);

      const { currentSession, diaSugeridoId, motivoCambioDia } = useAthleteStore.getState();
      expect(currentSession.dia_id).toBe(diaElegido);
      expect(currentSession.dia_sugerido_id).toBe(diaSugerido);
      expect(currentSession.motivo_cambio_dia).toBe(motivo);
      expect(diaSugeridoId).toBe(diaSugerido);
      expect(motivoCambioDia).toBe(motivo);

      // Cero escrituras prematuras en registro_sesiones ni eventos vacíos en la cola
      expect(upserts.filter((u) => u.table === "registro_sesiones")).toHaveLength(0);
      expect(useOfflineQueueStore.getState().pendingEvents).toEqual([]);
    });

    it("GIVEN un alumno que elige otro día SIN motivo y llama empezarDia WHEN no completa series THEN guarda motivo null en currentSession sin upsert ni cola", () => {
      const upserts = espiarUpsertsSupabase();
      const store = useAthleteStore.getState();
      const alumnoReal = SINT_ALUMNOS[1]!;
      const diasAlumno = SINT_DIAS.filter((d) => d.plan_id === SINT_PLANES[1]!.id);
      const diaSugerido = diasAlumno[0]!.id;
      const diaElegido = diasAlumno[1]!.id;

      store.elegirOtroDia(diaElegido, null, diaSugerido);
      sembrarPlanAlumno(alumnoReal.id);
      store.empezarDia(diaElegido);

      const currentSession = useAthleteStore.getState().currentSession;
      expect(currentSession.dia_id).toBe(diaElegido);
      expect(currentSession.dia_sugerido_id).toBe(diaSugerido);
      expect(currentSession.motivo_cambio_dia).toBeNull();

      expect(upserts.filter((u) => u.table === "registro_sesiones")).toHaveLength(0);
      expect(useOfflineQueueStore.getState().pendingEvents).toEqual([]);
    });

    it("GIVEN un alumno que elige otro día con motivo y completa una serie WHEN corre flushQueue THEN registro_sesiones recibe dia_sugerido_id y motivo_cambio_dia", async () => {
      const upserts = espiarUpsertsSupabase();
      const store = useAthleteStore.getState();
      const motivo: MotivoCambioDia = "POCO_TIEMPO";
      const alumnoReal = SINT_ALUMNOS[1]!;
      const diasAlumno = SINT_DIAS.filter((d) => d.plan_id === SINT_PLANES[1]!.id);
      const diaSugerido = diasAlumno[0]!.id;
      const diaElegido = diasAlumno[1]!.id;

      store.elegirOtroDia(diaElegido, motivo, diaSugerido);
      sembrarPlanAlumno(alumnoReal.id);
      store.empezarDia(diaElegido);

      const primerEjercicio = useAthleteStore.getState().currentSession.ejercicios[0]!;
      useAthleteStore.getState().completeSet(primerEjercicio.id, 1);

      const queue = useOfflineQueueStore.getState().pendingEvents;
      expect(queue.some((e) => e.action === "WORKOUT_SET_COMPLETED")).toBe(true);
      expect(queue.some((e) => e.action === "CAMBIO_DIA_REGISTRADO")).toBe(false);

      await useOfflineQueueStore.getState().flushQueue();

      const sesionUpsert = upserts.find((u) => u.table === "registro_sesiones");
      expect(sesionUpsert?.payload).toMatchObject({
        id: useAthleteStore.getState().currentSession.id,
        dia_id: diaElegido,
        dia_sugerido_id: diaSugerido,
        motivo_cambio_dia: motivo,
      });
    });

    it("GIVEN un alumno que elige otro día (sin motivo) y finaliza la sesión WHEN corre syncSessionToSupabase THEN registro_sesiones recibe dia_sugerido_id y motivo_cambio_dia null", async () => {
      const upserts = espiarUpsertsSupabase();
      const store = useAthleteStore.getState();
      const alumnoReal = SINT_ALUMNOS[1]!;
      const diasAlumno = SINT_DIAS.filter((d) => d.plan_id === SINT_PLANES[1]!.id);
      const diaSugerido = diasAlumno[0]!.id;
      const diaElegido = diasAlumno[1]!.id;

      store.elegirOtroDia(diaElegido, null, diaSugerido);
      sembrarPlanAlumno(alumnoReal.id);
      store.empezarDia(diaElegido);

      const primerEjercicio = useAthleteStore.getState().currentSession.ejercicios[0]!;
      useAthleteStore.getState().completeSet(primerEjercicio.id, 1);
      useAthleteStore.getState().marcarDiaCompletado(diaElegido, { omitirRecargaProgreso: true });

      const result = await useAthleteStore.getState().syncSessionToSupabase();
      expect(result.success).toBe(true);

      const sesionUpsert = upserts.find((u) => u.table === "registro_sesiones");
      expect(sesionUpsert?.payload).toMatchObject({
        id: useAthleteStore.getState().currentSession.id,
        dia_id: diaElegido,
        dia_sugerido_id: diaSugerido,
        motivo_cambio_dia: null,
        estado: "COMPLETADA",
      });
    });

    it("GIVEN un evento legado CAMBIO_DIA_REGISTRADO aislado en la cola (sin series ni sesión finalizada) WHEN corre flushQueue THEN se descarta sin hacer upsert a registro_sesiones", async () => {
      const upserts = espiarUpsertsSupabase();
      useOfflineQueueStore.getState().enqueueEvent({
        id: "cambio-legado-1",
        action: "CAMBIO_DIA_REGISTRADO",
        payload: {
          sessionId: "00000000-0000-4000-8000-000000000769",
          alumnoId: "00000000-0000-0000-0000-000000000004",
          diaElegidoId: SINT_DIAS[1]!.id,
          diaSugeridoId: SINT_DIAS[0]!.id,
          motivoCambioDia: "MOLESTIA",
        },
      });

      await useOfflineQueueStore.getState().flushQueue();

      expect(upserts.filter((u) => u.table === "registro_sesiones")).toHaveLength(0);
      expect(useOfflineQueueStore.getState().pendingEvents).toEqual([]);
      expect(useOfflineQueueStore.getState().syncError).toBeNull();
    });

    it("deshacerCambioDia limpia diaElegidoHoyId, motivoCambioDia y diaSugeridoId", () => {
      const store = useAthleteStore.getState();
      store.elegirOtroDia("dia-3", "MOLESTIA", "dia-2");
      expect(useAthleteStore.getState().motivoCambioDia).toBe("MOLESTIA");

      store.deshacerCambioDia();
      expect(useAthleteStore.getState().diaElegidoHoyId).toBeNull();
      expect(useAthleteStore.getState().motivoCambioDia).toBeNull();
      expect(useAthleteStore.getState().diaSugeridoId).toBeNull();
    });

    it("el store persiste motivoCambioDia y diaSugeridoId en partialize", () => {
      expect(storeCode).toContain("diaSugeridoId: state.diaSugeridoId");
      expect(storeCode).toContain("motivoCambioDia: state.motivoCambioDia");
    });
  });

  describe("3. Coach Studio: Visualización en el historial de sesiones", () => {
    const mockDias: DiaRutina[] = [
      {
        id: "d-1",
        plan_id: "plan-1",
        nombre: "Full body",
        orden: 1,
        created_at: "2026-10-01",
        updated_at: "2026-10-01",
      },
      {
        id: "d-2",
        plan_id: "plan-1",
        nombre: "Tren inferior",
        orden: 2,
        created_at: "2026-10-01",
        updated_at: "2026-10-01",
      },
      {
        id: "d-3",
        plan_id: "plan-1",
        nombre: "Tren superior",
        orden: 3,
        created_at: "2026-10-01",
        updated_at: "2026-10-01",
      },
      {
        id: "d-4",
        plan_id: "plan-1",
        nombre: "Movilidad",
        orden: 4,
        created_at: "2026-10-01",
        updated_at: "2026-10-01",
      },
    ];

    it("MOTIVOS_CAMBIO_DIA_MAP mapea todos los motivos al texto en español del mockup", () => {
      expect(MOTIVOS_CAMBIO_DIA_MAP.CANSANCIO_DEPORTE).toBe("Cansancio / otro deporte");
      expect(MOTIVOS_CAMBIO_DIA_MAP.MOLESTIA).toBe("Molestia");
      expect(MOTIVOS_CAMBIO_DIA_MAP.POCO_TIEMPO).toBe("Poco tiempo");
      expect(MOTIVOS_CAMBIO_DIA_MAP.ORDEN_ENTRENADOR).toBe("Orden del entrenador");
      expect(MOTIVOS_CAMBIO_DIA_MAP.EQUIPO_OCUPADO).toBe("Máquina ocupada");
    });

    it("formatCambioDia genera la línea exacta 'Cambió Día 2 → Día 3 · Cansancio / otro deporte'", () => {
      const linea = formatCambioDia("d-2", "d-3", "CANSANCIO_DEPORTE", mockDias);
      expect(linea).toBe("Cambió Día 2 → Día 3 · Cansancio / otro deporte");
    });

    it("formatCambioDia genera 'Cambió Día 2 → Día 3' si no se seleccionó motivo opcional", () => {
      const linea = formatCambioDia("d-2", "d-3", null, mockDias);
      expect(linea).toBe("Cambió Día 2 → Día 3");
    });

    it("formatCambioDia retorna null si no hubo cambio de día", () => {
      const linea = formatCambioDia(null, "d-2", null, mockDias);
      expect(linea).toBeNull();
    });

    it("HistoricalLoadsDrawer incluye el bloque y testid para la línea discreta de cambio de día", () => {
      expect(drawerCode).toContain('data-testid="sesion-cambio-dia-info"');
      expect(drawerCode).toContain("formatCambioDia(");
      expect(drawerCode).toContain("text-warning-soft-foreground");
    });
  });
});
