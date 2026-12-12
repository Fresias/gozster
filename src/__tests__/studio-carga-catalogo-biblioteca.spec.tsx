import * as React from "react";
import { describe, expect, it, vi } from "vitest";

// Carga de Studio · mientras el catálogo de ejercicios llega (viaja aparte del documento), la
// Biblioteca de Ejercicios avisa que está cargando: no dice que el catálogo está vacío.

vi.mock("@/lib/supabase/client", () => {
  const cliente = { from: () => ({}), rpc: async () => ({ data: [], error: null }), auth: { getUser: async () => ({ data: { user: null } }) } };
  return { supabase: cliente, createClient: () => cliente };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/rutinas",
  useSearchParams: () => new URLSearchParams(),
}));

import { render } from "@/test-utils/no-demo-literals";
import { EjerciciosLibraryTab } from "@/components/coach/ejercicios-library-tab";

(globalThis as any).React = React;

describe("Carga de Studio · Biblioteca de Ejercicios mientras llega el catálogo", () => {
  it("GIVEN el catálogo todavía en camino WHEN se abre la Biblioteca THEN dice «Cargando ejercicios…» y no «todavía no hay ejercicios»", () => {
    const vista = render(<EjerciciosLibraryTab ejercicios={[]} ejerciciosEnRutina={[]} currentUserId="c" cargando />);

    expect(vista.getByTestId("ejercicios-cargando").textContent).toContain("Cargando ejercicios");
    expect(vista.getByTestId("ejercicios-cargando").getAttribute("role")).toBe("status");
    expect(vista.queryByTestId("empty-state-ejercicios")).toBeNull();
    expect(vista.queryByTestId("ejercicios-load-error")).toBeNull();
    vista.unmount();
  });

  it("GIVEN el catálogo ya llegó vacío WHEN se abre la Biblioteca THEN se ve el estado vacío de siempre", () => {
    const vista = render(<EjerciciosLibraryTab ejercicios={[]} ejerciciosEnRutina={[]} currentUserId="c" />);

    expect(vista.queryByTestId("ejercicios-cargando")).toBeNull();
    expect(vista.getByTestId("empty-state-ejercicios")).toBeTruthy();
    vista.unmount();
  });

  it("GIVEN la lectura del catálogo falló WHEN se abre la Biblioteca THEN se ve el error con reintento, no «Cargando»", () => {
    const vista = render(
      <EjerciciosLibraryTab
        ejercicios={[]}
        ejerciciosEnRutina={[]}
        currentUserId="c"
        cargando
        ejerciciosError="No se pudo cargar la biblioteca de ejercicios."
        onRecargar={async () => {}}
      />,
    );

    expect(vista.getByTestId("ejercicios-load-error")).toBeTruthy();
    expect(vista.queryByTestId("ejercicios-cargando")).toBeNull();
    vista.unmount();
  });
});
