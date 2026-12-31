import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio/cobros",
  useSearchParams: () => new URLSearchParams(),
}));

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
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";

// GOZS-1768 (QA ronda 1): el coach con finanzas habilitadas ve los montos en solo lectura. Ingresos: ver
// ingresos-solo-lectura-coach-gozs-1768.spec.tsx. Cobrar, renovar,
// asignar plan y «Planes y precios» son del head coach: la base se los rechaza con 42501, así que la UI no
// se los ofrece. El head coach sigue viendo todo.

const USER = "00000000-0000-4000-8000-000000001768";
const MONTO = 43217; // único: si aparece, el monto se pintó

function cobro(id: string, estado: CobroItem["estado"], fechaVencimiento: string): CobroItem {
  return {
    id,
    contratacionId: `cont-${id}`,
    alumnoId: `alu-${id}`,
    alumnoNombre: `Alumno ${id}`,
    alumnoEmail: `${id}@test.local`,
    alumnoTelefono: null,
    servicioNombre: "Funcional",
    actividad: "FUNCIONAL",
    monto: MONTO,
    diaVencimiento: Number(fechaVencimiento.slice(8, 10)),
    fechaVencimiento,
    estado,
  };
}

function renderCobros(userRole: "ENTRENADOR" | "ADMIN", accesoFinanciero: boolean) {
  return renderToStaticMarkup(
    <CobrosPanel
      kpis={crearKpisNegocioVacios(userRole)}
      isLiveMode
      userRole={userRole}
      currentUserId={USER}
      accesoFinanciero={accesoFinanciero}
      initialFiltroEstado="TODOS"
      initialRowMenuOpen
    />,
  );
}

const ACCIONES = [
  'data-testid="btn-registrar-pago-cabecera"',
  'data-testid="btn-gestionar-planes"',
  'data-testid="registrar-pago-btn"',
  'data-testid="menu-item-registrar-pago"',
  'data-testid="btn-cambiar-plan-cobros"',
];

describe("GOZS-1768: Cobros e Ingresos en solo lectura para el coach con finanzas", () => {
  beforeEach(() => {
    useCobrosStore.setState({
      cobros: [cobro("v", "VENCIDO", "2020-01-05"), cobro("p", "PENDIENTE", "2099-01-05")],
      isLiveMode: true,
      cuotasFrescas: true,
      cargando: false,
      error: null,
      filtroEstado: "TODOS",
    });
    useCoachStudioStore.setState({ alumnos: [], contrataciones: [], isLiveDatabase: true });
  });

  it("TRAMPA: el coach con finanzas ve los montos pero ninguna acción de cobro ni de planes", () => {
    const html = renderCobros("ENTRENADOR", true);
    expect(html).toContain("43.217");
    expect(html).toContain('data-testid="ver-historial-btn"');
    for (const accion of ACCIONES) expect(html, accion).not.toContain(accion);
  });

  it("el head coach ve los montos y todas las acciones", () => {
    const html = renderCobros("ADMIN", true);
    expect(html).toContain("43.217");
    for (const accion of ACCIONES) expect(html, accion).toContain(accion);
  });
});
