import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test-utils/no-demo-literals";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";

// GOZS-1591: abrir Rutinas no pide el catálogo de ejercicios (lo pide el constructor al abrirse);
// la sección Ejercicios lo sigue pidiendo y muestra la biblioteca como antes.

const espias = vi.hoisted(() => ({ catalogoBajoDemanda: vi.fn() }));

const dataset: LiveSupabaseDataset = {
  alumnos: [],
  planes: [],
  dias: [],
  ejerciciosEnRutina: [],
  ejercicios: [],
  catalogoPendiente: true,
  currentUserId: "coach-1",
  currentUserRol: "ENTRENADOR",
};

vi.mock("@/lib/studio-hidratacion", () => ({ useCatalogoBajoDemanda: espias.catalogoBajoDemanda }));
vi.mock("@/components/coach/secciones/base", () => ({
  ConDatos: ({ children }: { children: React.ReactNode }) => children,
  useDatos: () => ({ dataset }),
}));
vi.mock("@/components/coach/studio-datos", async () => {
  const React = await import("react");
  return { useDatasetVivo: (inicial: LiveSupabaseDataset) => React.useState(inicial) };
});
vi.mock("@/lib/supabase/client", () => ({ supabase: {} }));
vi.mock("@/services/biblioteca-ejercicios-service", () => ({ buscarEjerciciosBiblioteca: vi.fn() }));
vi.mock("@/components/coach/rutinas-library", async () => {
  const React = await import("react");
  return { RutinasLibrary: () => React.createElement("section", { "data-testid": "rutinas-library" }) };
});
vi.mock("@/components/coach/ejercicios-library-tab", async () => {
  const React = await import("react");
  return {
    EjerciciosLibraryTab: () => React.createElement("div", { "data-testid": "ejercicios-library-tab" }),
  };
});

import { RutinasStudio } from "@/components/coach/secciones/rutinas-studio";
import { EjerciciosStudio } from "@/components/coach/secciones/ejercicios-studio";

beforeEach(() => {
  espias.catalogoBajoDemanda.mockReset();
});

describe("GOZS-1591 · catálogo de ejercicios fuera de Rutinas", () => {
  it("GIVEN la sección Rutinas WHEN se carga THEN no pide el catálogo de ejercicios", () => {
    const v = render(<RutinasStudio />);
    expect(v.getByTestId("rutinas-library")).toBeTruthy();
    expect(espias.catalogoBajoDemanda).not.toHaveBeenCalled();
  });

  it("GIVEN la sección Ejercicios WHEN se usa THEN sigue pidiendo el catálogo y muestra la biblioteca", async () => {
    const v = render(<EjerciciosStudio />);
    expect(espias.catalogoBajoDemanda).toHaveBeenCalled();
    expect(v.getByTestId("studio-ejercicios")).toBeTruthy();
    await vi.waitFor(() => expect(v.getByTestId("ejercicios-library-tab")).toBeTruthy());
  });
});
