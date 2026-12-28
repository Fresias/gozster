import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1724 C-2 (dogfood GOZS-1723): «Registrar pago» del encabezado de Cobros solo filtraba «Vencidas» y
// enfocaba el buscador; sin vencidas no pasaba nada visible. Ahora abre la hoja de pago.

const FECHA_FIJA = vi.hoisted(() => {
  const fecha = new Date("2026-11-15T12:00:00-03:00");
  vi.useFakeTimers();
  vi.setSystemTime(fecha);
  return fecha;
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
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

import { CobrosPanel, esCobroVencido } from "@/components/coach/cobros-panel";
import { cuotasImpagas } from "@/lib/cuota-a-pagar";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { useCobrosStore } from "@/store/use-cobros-store";

const HOY = "2026-11-15";

describe("GOZS-1724 C-2 · «Registrar pago» del encabezado de Cobros", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FECHA_FIJA);
    seedCobrosStore();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("GIVEN Cobros sin cuotas vencidas WHEN el coach pulsa «Registrar pago» del encabezado THEN se abre la hoja de pago con la cuota impaga más vieja", () => {
    const sinVencidas = useCobrosStore.getState().cobros.filter((c) => !esCobroVencido(c, HOY));
    useCobrosStore.setState({ cobros: sinVencidas });
    const pendiente = cuotasImpagas(sinVencidas)[0];
    expect(pendiente).toBeDefined();

    const ui = render(<CobrosPanel />);
    expect(ui.queryByTestId("pago-alumno-resumen")).toBeNull();
    fireEvent.click(ui.getByTestId("btn-registrar-pago-cabecera"));

    const resumen = ui.getByTestId("pago-alumno-resumen");
    expect(resumen.textContent).toContain(pendiente!.alumnoNombre);
    expect(resumen.textContent).toContain(pendiente!.servicioNombre);
    expect((ui.getByTestId("input-pago-monto") as HTMLInputElement).value).toBe(String(pendiente!.monto));
  });

  it("GIVEN ninguna cuota por cobrar THEN el botón está deshabilitado y dice por qué", () => {
    useCobrosStore.setState({ cobros: useCobrosStore.getState().cobros.filter((c) => c.estado === "PAGADO") });
    const ui = render(<CobrosPanel />);
    const boton = ui.getByTestId("btn-registrar-pago-cabecera");
    expect(boton.hasAttribute("disabled")).toBe(true);
    expect(boton.getAttribute("title")).toBe("No hay cuotas por cobrar");
  });
});
