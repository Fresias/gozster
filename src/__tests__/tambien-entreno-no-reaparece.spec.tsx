import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// GOZS-1592: un entrenador ya habilitado como alumno no vuelve a ver «También entreno…» en su cuenta.
// El menú de cuenta se dibuja abierto (el contenido del desplegable se renderiza siempre) para leer sus ítems.

const sesion = { user: { id: "coach-1", email: "coach@t", app_metadata: { rol: "ENTRENADOR" } } };

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getSession: vi.fn(async () => ({ data: { session: sesion } })),
      getUser: vi.fn(async () => ({ data: { user: sesion.user } })),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

let tambienEntrenaPropio = false;
vi.mock("@/components/coach/use-tambien-entrena-propio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/components/coach/use-tambien-entrena-propio")>();
  return {
    ...mod,
    useTambienEntrenaPropio: () => ({
      sesionStaff: { id: "coach-1", esAdmin: false },
      tambienEntrena: tambienEntrenaPropio,
      setTambienEntrena: () => {},
    }),
  };
});

vi.mock("@/components/ui/dropdown-menu", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/components/ui/dropdown-menu")>();
  return {
    ...mod,
    DropdownMenuContent: ({ children }: { children?: React.ReactNode }) => <div role="menu">{children}</div>,
  };
});

import { StudioShell } from "@/components/coach/studio-shell";

function menuCuenta(tambien: boolean) {
  tambienEntrenaPropio = tambien;
  return renderToStaticMarkup(
    <StudioShell>
      <div>Inicio</div>
    </StudioShell>,
  );
}

describe("GOZS-1592 · «También entreno…» no reaparece", () => {
  it("GIVEN un entrenador sin habilitar WHEN abre su cuenta THEN ve «También entreno…»", () => {
    const html = menuCuenta(false);
    expect(html).toContain('data-testid="menu-tambien-entrena"');
    expect(html).toContain("También entreno…");
  });

  it("GIVEN un entrenador ya habilitado como alumno WHEN vuelve a Perfil o recarga THEN «También entreno…» no aparece", () => {
    const html = menuCuenta(true);
    expect(html).toMatch(/Cerrar\s+Sesión/); // el menú de cuenta está dibujado
    expect(html).not.toContain('data-testid="menu-tambien-entrena"');
    expect(html).not.toContain("También entreno…");
  });
});
