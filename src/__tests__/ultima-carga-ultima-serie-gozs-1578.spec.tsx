import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { IslaRoutineWorkbench } from "@/components/coach/student-detail/islas/isla-routine-workbench";
import { IslaMetricas1RM } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import type { HistoricalLoadEntry } from "@/types/historial";

// GOZS-1578 (B3): "Última carga" en la ficha es la última serie efectiva (sin calentamiento) de la
// sesión más reciente del ejercicio, por fecha de sesión y después por número de serie. El PR / 1RM
// sigue saliendo de la mejor serie.

const EJ = "ej-banca";
const plan = { id: "plan-1", nombre: "Fuerza", estado: "ACTIVO", fecha_fin: null } as any;
const dias = [{ id: "dia-1", plan_id: "plan-1", nombre: "Día 1", orden: 1 }] as any;
const catalogo = [{ id: EJ, nombre: "Press de banca" }] as any;
const enRutina = [
  {
    id: "er-1",
    dia_id: "dia-1",
    ejercicio_id: EJ,
    orden: 1,
    series: 3,
    repeticiones: "8",
    descanso_segundos: 120,
    rpe_objetivo: 8,
    notas: null,
    es_superserie: false,
    grupo_superserie: null,
  },
] as any;

type SerieMock = { n: number; kg: number; tipo?: string; completada?: boolean };
const sesion = (id: string, fecha: string, series: SerieMock[]): HistoricalLoadEntry =>
  ({
    sesion: { id, alumno_id: "al-1", fecha, estado: "COMPLETADA" },
    // Mismo orden que `fetchHistorialCargasAlumno`: ascendente por numero_serie.
    series: series.map((s) => ({
      id: `${id}-s${s.n}`,
      sesion_id: id,
      ejercicio_id: EJ,
      ejercicioNombre: "Press de banca",
      numero_serie: s.n,
      peso_kg: s.kg,
      reps_hechas: 8,
      rpe_real: 8,
      completada: s.completada ?? true,
      set_type: s.tipo ?? "NORMAL",
    })),
  }) as any;

function ultimaCarga(historial: HistoricalLoadEntry[]): string {
  const html = renderToStaticMarkup(
    <IslaRoutineWorkbench
      rutinaActiva={plan}
      dias={dias}
      ejerciciosEnRutina={enRutina}
      ejerciciosCatalogo={catalogo}
      isCollapsed={false}
      onToggleCollapse={vi.fn()}
      selectedDiaId="dia-1"
      historialCargas={historial}
    />,
  );
  // Columnas: Ejercicio, Series × reps, Última carga, ...
  const fila = html.match(/data-testid="workbench-exercise-row"[\s\S]*?<\/tr>/)![0];
  const celdas = [...fila.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ""));
  return celdas[2]!;
}

describe("GOZS-1578: Última carga = última serie efectiva de la sesión más reciente", () => {
  const conTresSeries = sesion("ses-hoy", "2026-12-15T18:00:00Z", [
    { n: 1, kg: 82.5 },
    { n: 2, kg: 82.5 },
    { n: 3, kg: 80 },
  ]);

  it("GIVEN series de 82,5 kg (serie 1) y 80 kg (serie 3, la última) WHEN el coach abre la ficha THEN Última carga muestra 80 kg y el 1RM sale de la mejor serie", () => {
    expect(ultimaCarga([conTresSeries])).toBe("80 kg");

    const metricas = renderToStaticMarkup(
      <IslaMetricas1RM historialCargas={[conTresSeries]} isCollapsed={false} onToggleCollapse={vi.fn()} />,
    );
    // Epley(82,5 × 8) = 104,5 kg; con la serie de 80 kg daría 101,3 kg.
    expect(metricas).toContain("104,5");
    expect(metricas).not.toContain("101,3");
  });

  it("GIVEN un calentamiento registrado después de las series efectivas WHEN se calcula Última carga THEN no se toma el calentamiento (trampa)", () => {
    const conCalentamientoAlFinal = sesion("ses-hoy", "2026-12-15T18:00:00Z", [
      { n: 1, kg: 82.5 },
      { n: 2, kg: 80 },
      { n: 3, kg: 40, tipo: "WARMUP" },
    ]);
    expect(ultimaCarga([conCalentamientoAlFinal])).toBe("80 kg");

    const conCalentamientoW = sesion("ses-hoy", "2026-12-15T18:00:00Z", [
      { n: 1, kg: 82.5 },
      { n: 2, kg: 80 },
      { n: 3, kg: 40, tipo: "W" },
    ]);
    expect(ultimaCarga([conCalentamientoW])).toBe("80 kg");
  });

  it("toma la sesión más reciente por fecha aunque el historial no venga ordenado, e ignora series no completadas", () => {
    const anterior = sesion("ses-vieja", "2026-12-01T18:00:00Z", [{ n: 1, kg: 90 }]);
    const reciente = sesion("ses-hoy", "2026-12-15T18:00:00Z", [
      { n: 1, kg: 82.5 },
      { n: 2, kg: 80 },
      { n: 3, kg: 85, completada: false },
    ]);
    expect(ultimaCarga([anterior, reciente])).toBe("80 kg");
    expect(ultimaCarga([reciente, anterior])).toBe("80 kg");
  });

  it("sin series efectivas muestra '—'", () => {
    const soloCalentamiento = sesion("ses-hoy", "2026-12-15T18:00:00Z", [{ n: 1, kg: 40, tipo: "WARMUP" }]);
    expect(ultimaCarga([soloCalentamiento])).toBe("—");
  });
});
