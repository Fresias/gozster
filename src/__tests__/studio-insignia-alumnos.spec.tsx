// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** La insignia de «Alumnos» dice cuántos alumnos hay, no cuántos se leyeron (la primera página trae 50). */
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio/cobros",
  useSearchParams: () => new URLSearchParams(),
}));

import { StudioShell } from "@/components/coach/studio-shell";
import { DatosStudioContext, type DatosStudio } from "@/components/coach/studio-datos";
import { armarSemillaDirectorio, type ConteoDirectorio } from "@/services/vista-alumnos-service";
import { claveConteoAlumnos, useVistaAlumnos } from "@/store/use-vista-alumnos";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";

const U = "coach-insignia";
const conteo = (n: number): ConteoDirectorio => ({ todos: n, activos: n, al_dia: n, pendiente: 0, nuevos: 0, baja: 3 });
const leidos = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `a${i}`, nombre_completo: `Alumno ${i}`, rol: "ALUMNO" }) as unknown as Perfil);

let raiz: Root | null = null;

function insignia(total: number | null) {
  const datos = {
    userId: U,
    semillaDirectorio: total === null ? null : armarSemillaDirectorio(U, { filas: [], siguiente: null }, conteo(total)),
  } as unknown as DatosStudio;
  const caja = document.createElement("div");
  raiz = createRoot(caja);
  act(() =>
    raiz!.render(
      <DatosStudioContext.Provider value={datos}>
        <StudioShell isLiveMode>
          <p>contenido</p>
        </StudioShell>
      </DatosStudioContext.Provider>,
    ),
  );
  return () => caja.querySelector('aside.s-lado a[href="/studio/alumnos"] .s-nav__n')?.textContent ?? null;
}

describe("Barra lateral · insignia de Alumnos", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", (media: string) => ({ media, matches: true, addEventListener() {}, removeEventListener() {} }));
    useVistaAlumnos.setState({ conteos: {} });
    useCoachStudioStore.setState({ alumnos: leidos(50) });
  });

  afterEach(() => {
    act(() => raiz?.unmount());
    raiz = null;
    vi.unstubAllGlobals();
  });

  it("con más de una página, muestra el total que trae el arranque", () => {
    expect(insignia(137)()).toBe("137");
  });

  it("un conteo leído después (alta o baja) gana sobre el del arranque", () => {
    const i = insignia(137);
    act(() => useVistaAlumnos.setState({ conteos: { [claveConteoAlumnos(U, { pestana: "activos" })]: conteo(138) } }));
    expect(i()).toBe("138");
  });

  it("sin total: «50+» con la página llena y la cuenta exacta si entró todo", () => {
    const texto = insignia(null);
    expect(texto()).toBe("50+");
    act(() => useCoachStudioStore.setState({ alumnos: leidos(12) }));
    expect(texto()).toBe("12");
  });
});
