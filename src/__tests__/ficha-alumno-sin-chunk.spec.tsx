import * as React from "react";
import { describe, expect, it, vi } from "vitest";

// OPT-03 (GOZS-1654), QA: el store baja el servicio de la ficha con import(). Si el chunk no carga (sin red y sin
// caché, o con el hash de otro deploy), la ficha no puede quedar «cargando» para siempre: termina en error, sin
// rechazo sin manejar, y el entrenador ve el error inline con «Reintentar» (spec: offline muestra el error inline).

vi.mock("@/services/ficha-alumno-service", () => {
  throw new TypeError("Failed to fetch dynamically imported module: /_next/static/chunks/ficha.js");
});
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { StudentDetail } from "@/components/coach/student-detail";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";

const ALUMNO = { id: "00000000-0000-4000-8000-0000001654a1", nombre_completo: "Alumna Sin Red", rol: "ALUMNO" } as Perfil;

describe("OPT-03 · el chunk de la ficha no carga", () => {
  it("cargarFichaAlumno resuelve (sin rechazo) y deja la ficha en error, no en «cargando»", async () => {
    useCoachStudioStore.setState({ isLiveDatabase: true, fichaAlumno: {} });
    await expect(useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO.id)).resolves.toBeUndefined();
    expect(useCoachStudioStore.getState().fichaAlumno[ALUMNO.id]).toMatchObject({ estado: "error", sinAcceso: false });
  });

  // «Ficha · carga por paneles»: la falla de `ficha_alumno` ya no se dibuja adentro de cada tarjeta (la
  // adherencia) sino en el panel que sale de esa fuente, con su «Reintentar». El cuestionario de Membresía, que
  // no depende de esa fuente para dibujarse, conserva su error en línea.
  it("la ficha muestra la falla con «Reintentar» en el panel que sale de `ficha_alumno` y en el cuestionario", async () => {
    useCoachStudioStore.setState({ isLiveDatabase: true, fichaAlumno: {} });
    await useCoachStudioStore.getState().cargarFichaAlumno(ALUMNO.id);
    const r = render(
      <StudentDetail
        alumno={ALUMNO}
        activeTab="registros_sesiones"
        onTabChange={vi.fn()}
        onBack={vi.fn()}
        rutinaActiva={null}
        historialPlanes={[]}
        dias={[]}
        ejerciciosEnRutina={[]}
        ejerciciosCatalogo={[]}
        onOpenHistoricalLoads={vi.fn()}
        onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
        isOffline
      />,
    );
    for (let i = 0; i < 20; i++) await Promise.resolve();
    expect(r.getByTestId("coach-cuestionario-error")).toBeTruthy();
    expect(r.getByTestId("btn-reintentar-cuestionario")).toBeTruthy();
    expect(r.getByTestId("isla-falla-routine_workbench")).toBeTruthy();
    expect(r.getByTestId("isla-reintentar-routine_workbench")).toBeTruthy();
    // Ni «cargando» para siempre ni silueta: terminó en falla.
    expect(r.queryByTestId("adherencia-cargando")).toBeNull();
    expect(r.queryByTestId("isla-silueta-routine_workbench")).toBeNull();
  });
});
