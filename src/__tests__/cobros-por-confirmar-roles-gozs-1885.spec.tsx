import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1885 · «Cobros por confirmar» respeta roles y la organización activa: solo el head coach de la org
// activa (finanzas «completo») la ve en Cobros. El coach con finanzas en lectura y el ENTRENADOR no.
// La base lo vuelve a exigir (RLS de pagos y RPC con la organización del pedido).

const permisos = vi.hoisted(() => ({ finanzas: "completo" as "completo" | "lectura" | "ninguno" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio/cobros",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/store/use-organizacion", () => ({ usePermisosStudio: () => ({ finanzas: permisos.finanzas }) }));
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});
vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

import { CobrosPanel } from "@/components/coach/cobros-panel";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";

const USER = "00000000-0000-4000-8000-000000001885";
const SECCION = 'data-testid="cobros-por-confirmar"';

function render(userRole: "ADMIN" | "ENTRENADOR", accesoFinanciero: boolean, isLiveMode = true) {
  return renderToStaticMarkup(
    <CobrosPanel
      kpis={crearKpisNegocioVacios(userRole)}
      isLiveMode={isLiveMode}
      userRole={userRole}
      currentUserId={USER}
      accesoFinanciero={accesoFinanciero}
    />,
  );
}

describe("GOZS-1885 · quién ve «Cobros por confirmar» en Cobros", () => {
  beforeEach(() => {
    permisos.finanzas = "completo";
  });

  it("el head coach de la organización activa la ve", () => {
    const html = render("ADMIN", true);
    expect(html).toContain(SECCION);
    expect(html).toContain("Cobros por confirmar");
  });

  it("en la organización activa sin finanzas completas (coach con ve_finanzas) no aparece", () => {
    permisos.finanzas = "lectura";
    expect(render("ADMIN", true)).not.toContain(SECCION);
  });

  it("el ENTRENADOR con finanzas en solo lectura no la ve", () => {
    expect(render("ENTRENADOR", true)).not.toContain(SECCION);
  });

  it("sin datos reales (demo) no se dibuja", () => {
    expect(render("ADMIN", true, false)).not.toContain(SECCION);
  });
});
