import * as React from "react";
import { describe, expect, it, vi } from "vitest";

// OPT-03 (GOZS-1654), decisión de Gabriel (opción a): "N en total", "Registros (N)", la insignia PR y el 1RM
// salen de `ficha_alumno` (todo el historial), no de las 10 sesiones cargadas. Cada caso renderiza con más
// sesiones de las cargadas y fallaría si se volviera a contar la página.

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { IslaTimelineRibbon } from "@/components/coach/student-detail/islas/isla-timeline-ribbon";
import { IslaMetricas1RM } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import { IslaRoutineWorkbench } from "@/components/coach/student-detail/islas/isla-routine-workbench";
import { StudentDetail } from "@/components/coach/student-detail";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { HistoricalLoadEntry } from "@/types/historial";
import type { Perfil } from "@/types/database.types";

const EJ = "e-sentadilla";
// 10 sesiones cargadas (las más nuevas de 15), una por día, con peso creciente 100..109 kg × 5 reps.
const cargadas: HistoricalLoadEntry[] = Array.from({ length: 10 }, (_, i) => {
  const n = i + 1;
  return {
    sesion: { id: `s-${n}`, fecha: new Date(Date.UTC(2026, 11, 1 + n, 18)).toISOString(), dia_id: null },
    series: [
      {
        id: `r-${n}`,
        sesion_id: `s-${n}`,
        ejercicio_id: EJ,
        ejercicioNombre: "Sentadilla",
        numero_serie: 1,
        peso_kg: 99 + n,
        reps_hechas: 5,
        completada: true,
      },
    ],
  } as unknown as HistoricalLoadEntry;
});

describe("OPT-03 · timeline con el total y los PR del servidor", () => {
  it("con 15 sesiones y 10 cargadas dice «15 en total», no 10", () => {
    const r = render(
      <IslaTimelineRibbon historialCargas={cargadas} totalSesiones={15} isCollapsed={false} onToggleCollapse={vi.fn()} />,
    );
    const texto = r.container.textContent ?? "";
    expect(texto).toContain("15 en total");
    expect(texto).not.toContain("10 en total");
  });

  it("la frecuencia semanal usa el total y la primera sesión del historial", () => {
    // 15 sesiones desde el 2/11 hasta el 11/12 (≈5,6 semanas) → 2,7 por semana; con lo cargado serían 10 en 9 días.
    const r = render(
      <IslaTimelineRibbon
        historialCargas={cargadas}
        totalSesiones={15}
        primeraSesionFecha={new Date(Date.UTC(2026, 10, 2, 18)).toISOString()}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );
    expect(r.container.textContent).toContain("15 en total · 2,7 por semana");
  });

  it("la insignia PR compite contra sesiones viejas no cargadas: solo marca lo que dice el servidor", () => {
    // Contando solo lo cargado, cada sesión supera a la anterior (9 PR). Una sesión vieja no cargada llegó a
    // 108,5 kg: según el servidor, solo la de 109 kg es PR.
    const r = render(
      <IslaTimelineRibbon
        historialCargas={cargadas}
        totalSesiones={15}
        prsServidor={[{ sesion_id: "s-10", ejercicio_id: EJ, peso_kg: 109 }]}
        mejorPesoGlobal={109}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );
    const prs = r.container.querySelectorAll('[data-testid="ribbon-node-pr"]');
    expect(prs).toHaveLength(1);
    expect(prs[0]!.getAttribute("title")).toContain("109 kg");
  });

  it("sin datos del servidor conserva el cálculo sobre lo cargado (modo sin base)", () => {
    const r = render(<IslaTimelineRibbon historialCargas={cargadas} isCollapsed={false} onToggleCollapse={vi.fn()} />);
    expect(r.container.textContent).toContain("10 en total");
    expect(r.container.querySelectorAll('[data-testid="ribbon-node-pr"]').length).toBeGreaterThan(1);
  });
});

describe("OPT-03 · 1RM con las marcas del servidor", () => {
  it("usa el mejor peso de todo el historial aunque no esté en las sesiones cargadas", () => {
    // Lo cargado da 109 × 5 → Epley 127,2 kg. Una sesión vieja tuvo 120 × 5 → Epley 140 kg.
    const r = render(
      <IslaMetricas1RM
        historialCargas={cargadas}
        mejoresServidor={[
          { ejercicio_id: EJ, ejercicioNombre: "Sentadilla", reps: 5, peso_kg: 120 },
          { ejercicio_id: EJ, ejercicioNombre: "Sentadilla", reps: 8, peso_kg: 90 },
        ]}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );
    expect(r.getByTestId("metricas-1rm-epley").textContent).toBe("140 kg");
  });

  it("sin marcas del servidor calcula sobre lo cargado", () => {
    const r = render(<IslaMetricas1RM historialCargas={cargadas} isCollapsed={false} onToggleCollapse={vi.fn()} />);
    expect(r.getByTestId("metricas-1rm-epley").textContent).toBe("127,2 kg");
  });
});

describe("OPT-03 · «Registros (N)» con el total del servidor", () => {
  it("con 15 sesiones y 10 cargadas la pestaña dice Registros (15)", () => {
    const r = render(
      <IslaRoutineWorkbench
        rutinaActiva={null}
        dias={[]}
        ejerciciosEnRutina={[]}
        ejerciciosCatalogo={[]}
        historialCargas={cargadas}
        totalRegistros={15}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
        activeTab="rutina_actual"
        onTabChange={vi.fn()}
      />,
    );
    expect(r.getByTestId("tab-registros-sesiones").textContent).toMatch(/^Registros\s*15$/);
  });
});

describe("OPT-03 · la ficha usa el total del servidor en todas sus pestañas «Registros»", () => {
  it("con ficha_alumno en el store (15 sesiones) y 10 cargadas, ningún «Registros» dice 10", () => {
    const alumno = { id: "00000000-0000-4000-8000-0000001654a1", nombre_completo: "Alumna Total", rol: "ALUMNO" } as Perfil;
    useCoachStudioStore.setState({
      isLiveDatabase: true,
      cargarFichaAlumno: async () => {},
      fichaAlumno: {
        [alumno.id]: {
          estado: "listo",
          totalSesiones: 15,
          marcas: { mejores: [], prs: [] },
          adherencia: { fechas: [], primera: null },
          cuestionario: null,
          cuestionarioRequerido: false,
          siguiente: { fecha: "2026-12-02T18:00:00Z", id: "s-1" },
        },
      },
    });
    const r = render(
      <StudentDetail
        alumno={alumno}
        activeTab="registros_sesiones"
        onTabChange={vi.fn()}
        onBack={vi.fn()}
        rutinaActiva={null}
        historialPlanes={[]}
        dias={[]}
        ejerciciosEnRutina={[]}
        ejerciciosCatalogo={[]}
        historialCargas={cargadas}
        onOpenHistoricalLoads={vi.fn()}
        onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
        isOffline={false}
        cuestionario={null}
      />,
    );
    const pestanas = [...r.container.querySelectorAll('[data-testid="tab-registros-sesiones"]')].map((el) => el.textContent);
    expect(pestanas.length).toBeGreaterThan(0);
    expect(pestanas.every((t) => /^Registros\s*15$/.test(t ?? ""))).toBe(true);
    expect(r.container.textContent).toContain("15 en total");
  });
});
