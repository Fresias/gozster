import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1710: «Orden del entrenador» como motivo del cambio de día, en Athlete (hoja «¿Por qué
// cambiás?») y en Studio (historial de cargas).

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/athlete",
  useSearchParams: () => new URLSearchParams(),
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { InicioMisDias } from "@/components/athlete/inicio-mis-dias";
import { HistoricalLoadsDrawer } from "@/components/coach/historical-loads-drawer";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useClasesStore } from "@/store/use-clases-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { supabase } from "@/lib/supabase/client";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { DiaRutina, Perfil } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

const PLAN: LiveSupabaseDataset = {
  alumnos: [{ id: "al-1", nombre_completo: "Alumna 1710", rol: "ALUMNO", estado_membresia: "ACTIVA" } as never],
  planes: [
    { id: "plan-1", alumno_id: "al-1", nombre: "PLAN", estado: "ACTIVO", tipo: "DE_ALUMNO", fecha_inicio: "2026-12-01", fecha_fin: null } as never,
  ],
  dias: [
    { id: "d1", plan_id: "plan-1", orden: 1, nombre: "DÍA 1" } as never,
    { id: "d2", plan_id: "plan-1", orden: 2, nombre: "DÍA 2" } as never,
    { id: "d3", plan_id: "plan-1", orden: 3, nombre: "DÍA 3" } as never,
  ],
  ejerciciosEnRutina: [
    { id: "er1", dia_id: "d1", ejercicio_id: "e1", orden: 1, series: 3, repeticiones: "10", descanso_segundos: 90, es_superserie: false } as never,
    { id: "er2", dia_id: "d2", ejercicio_id: "e1", orden: 1, series: 3, repeticiones: "10", descanso_segundos: 90, es_superserie: false } as never,
    { id: "er3", dia_id: "d3", ejercicio_id: "e1", orden: 1, series: 3, repeticiones: "10", descanso_segundos: 90, es_superserie: false } as never,
  ],
  ejercicios: [{ id: "e1", nombre: "Sentadilla", musculos_principales: ["Piernas"] } as never],
};

describe("GOZS-1710 · Athlete: chip «Orden del entrenador» en «¿Por qué cambiás?»", () => {
  beforeEach(() => {
    vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
      data: { session: { user: { id: "11111111-1111-4111-8111-111111111111" } } },
      error: null,
    } as never);
    useAthleteStore.getState().resetSessionToDefaults();
    useAthleteStore.setState({
      planAlumno: PLAN,
      cargandoPlan: false,
      errorPlan: false,
      sesionesCompletadas: [],
      fechasSesionesServidor: [],
      historialSesiones: [],
      membershipStatus: "ACTIVE",
      diaElegidoHoyId: null,
      motivoCambioDia: null,
      diaSugeridoId: null,
    });
    useClasesStore.setState({ clases: [], misReservas: [], agendaReservas: [], testAhora: null });
    useOfflineQueueStore.setState({ isOnline: true });
  });

  it("GIVEN el atleta cambia de día WHEN abre «¿Por qué cambiás?» THEN ve el chip, lo elige y al confirmar queda ORDEN_ENTRENADOR; el día salteado sigue «Pendiente · te toca el próximo»", () => {
    const ui = render(<InicioMisDias />);

    fireEvent.click(ui.getByTestId("hacer-otro-dia-btn"));
    fireEvent.click(ui.getByTestId("sheet-option-dia-d2"));

    const chip = ui.getByTestId("chip-motivo-orden_entrenador");
    expect(chip.textContent).toBe("Orden del entrenador");
    expect(chip.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(chip);
    expect(ui.getByTestId("chip-motivo-orden_entrenador").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(ui.getByTestId("confirmar-cambio-dia-btn"));

    const st = useAthleteStore.getState();
    expect(st.diaElegidoHoyId).toBe("d2");
    expect(st.diaSugeridoId).toBe("d1");
    expect(st.motivoCambioDia).toBe("ORDEN_ENTRENADOR");

    // El día que tocaba y se salteó conserva el mismo estado que con cualquier otro motivo.
    expect(ui.getByText("Pendiente · te toca el próximo")).toBeTruthy();
  });
});

describe("GOZS-1710 · Studio: historial muestra «Orden del entrenador»", () => {
  it("GIVEN una sesión con ORDEN_ENTRENADOR WHEN el entrenador abre el historial THEN dice «Cambió Día 1 → Día 2 · Orden del entrenador»", () => {
    const alumno = { id: "al-1", nombre_completo: "Alumna 1710", rol: "ALUMNO" } as Perfil;
    const dias = [
      { id: "d1", plan_id: "plan-1", orden: 1, nombre: "Día 1" },
      { id: "d2", plan_id: "plan-1", orden: 2, nombre: "Día 2" },
    ] as DiaRutina[];
    const entrada = {
      sesion: {
        id: "s-1",
        alumno_id: alumno.id,
        fecha: "2026-12-20T12:00:00.000Z",
        dia_id: "d2",
        dia_sugerido_id: "d1",
        motivo_cambio_dia: "ORDEN_ENTRENADOR",
        volumen_total_kg: 1000,
        duracion_minutos: 50,
      },
      series: [
        {
          id: "r-1",
          sesion_id: "s-1",
          ejercicio_id: "e1",
          ejercicioNombre: "Sentadilla",
          numero_serie: 1,
          peso_kg: 60,
          reps_hechas: 10,
          rpe_real: 8,
          completada: true,
        },
      ],
    } as unknown as HistoricalLoadEntry;

    const ui = render(
      <HistoricalLoadsDrawer isOpen onClose={vi.fn()} alumno={alumno} historial={[entrada]} dias={dias} />,
    );
    expect(ui.getByText("Cambió Día 1 → Día 2 · Orden del entrenador")).toBeTruthy();
    expect(ui.queryByText(/ORDEN_ENTRENADOR/)).toBeNull();
  });
});
