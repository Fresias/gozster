import * as React from "react";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1724 B-1 (dogfood GOZS-1723): al programar un precio futuro, «Precio vigente» pasaba al precio nuevo
 * hasta recargar. Tiene que seguir en el de hoy y anunciar el cambio con su fecha.
 */
const servicio = vi.hoisted(() => ({
  actualizarPlanMembresia: vi.fn(),
  leerPreciosProgramados: vi.fn(),
}));
vi.mock("@/services/planes-membresia-service", async (orig) => ({ ...(await orig<object>()), ...servicio }));

import { GestionPlanes } from "@/components/coach/cobros/gestion-planes";
import { useCobrosStore } from "@/store/use-cobros-store";
import type { PlanMembresiaConVigencia } from "@/lib/planes";
import { render } from "@/test-utils/no-demo-literals";

const PLAN_ID = "33333333-3333-4333-8333-333333333331";
const HOY = "2026-12-25";
const plan: PlanMembresiaConVigencia = {
  id: PLAN_ID,
  nombre: "Funcional x2",
  precio: 30000,
  duracion_meses: 1,
  limite_semanal: 2,
  cantidad_actividades: 1,
  notas: null,
  activo: true,
  actividad_tipo: "FUNCIONAL",
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
} as PlanMembresiaConVigencia;

const pesos = (n: number) => `$${n.toLocaleString("es-AR")}`;

function Pantalla() {
  const planes = useCobrosStore((s) => s.planes);
  return <GestionPlanes abierto onAbiertoChange={() => {}} planes={planes} hoyIso={HOY} formatearDinero={pesos} />;
}

const celdaPrecio = (ui: ReturnType<typeof render>) =>
  Array.from(ui.getByTestId(`plan-row-${PLAN_ID}`).querySelectorAll("td"))
    .find((td) => td.getAttribute("data-rot") === "Precio vigente")?.textContent;

describe("GOZS-1724 B-1 · precio programado sin recargar", () => {
  beforeEach(() => {
    vi.useRealTimers();
    servicio.actualizarPlanMembresia.mockReset().mockResolvedValue(undefined);
    servicio.leerPreciosProgramados.mockReset().mockResolvedValue([]);
    useCobrosStore.setState({ planes: [plan], isLiveMode: true, aviso: null, error: null });
  });

  it("GIVEN un plan a $30.000 WHEN se programan $32.000 desde el 01/02/2027 THEN «Precio vigente» sigue en $30.000 y dice «Cambia a $32.000 el 1 feb 2027»", async () => {
    const ui = render(<Pantalla />);
    expect(celdaPrecio(ui)).toBe("$30.000");

    // La base ya tiene el precio futuro cuando se relee tras guardar.
    servicio.leerPreciosProgramados.mockResolvedValue([
      { id: "p-1", plan_membresia_id: PLAN_ID, precio: 32000, vigente_desde: "2027-02-01" },
    ]);
    await act(async () => {
      await useCobrosStore.getState().modificarPlan({ planId: PLAN_ID, precio: 32000, fechaVigencia: "2027-02-01" });
    });
    expect(servicio.actualizarPlanMembresia).toHaveBeenCalledWith(PLAN_ID, expect.any(Object), {
      precio: 32000,
      vigente_desde: "2027-02-01",
    });

    await act(async () => {
      await vi.waitFor(() => expect(ui.queryByTestId(`precio-programado-${PLAN_ID}`)).not.toBeNull(), { timeout: 3000 });
    });
    expect(celdaPrecio(ui)).toBe("$30.000");
    const fila = ui.getByTestId(`plan-row-${PLAN_ID}`).textContent ?? "";
    expect(fila).toContain("Actual");
    expect(fila).not.toContain("Desde 1 feb 2027");
    expect(ui.getByTestId(`precio-programado-${PLAN_ID}`).textContent).toContain("Cambia a $32.000 el 1 feb 2027");
    // Lo que se asigna hoy (modal de asignar plan) sale de este mismo precio.
    expect(useCobrosStore.getState().planes[0]?.precio).toBe(30000);
  });

  it("en modo demo el cambio programado también se anuncia sin pisar el precio de hoy, y al cancelarlo desaparece", async () => {
    useCobrosStore.setState({ isLiveMode: false });
    const ui = render(<Pantalla />);
    await act(async () => {
      await useCobrosStore.getState().modificarPlan({ planId: PLAN_ID, precio: 32000, fechaVigencia: "2027-02-01" });
    });
    expect(celdaPrecio(ui)).toBe("$30.000");
    expect(ui.getByTestId(`precio-programado-${PLAN_ID}`).textContent).toContain("Cambia a $32.000 el 1 feb 2027");

    await act(async () => {
      await useCobrosStore.getState().cancelarPrecioProgramado({ planId: PLAN_ID, precioId: null, vigenteDesde: "2027-02-01" });
    });
    expect(ui.queryByTestId(`precio-programado-${PLAN_ID}`)).toBeNull();
    expect(celdaPrecio(ui)).toBe("$30.000");
  });
});

describe("GOZS-1724 C-3 · rechazo de la base al pasar un plan a $0", () => {
  beforeEach(() => {
    servicio.actualizarPlanMembresia.mockReset();
    useCobrosStore.setState({ planes: [plan], isLiveMode: true, aviso: null, error: null });
  });

  it("el motivo llega al formulario y no al error general de Cobros (el que ofrece «Reintentar»)", async () => {
    const motivo =
      "Este plan tiene alumnos que pagan: si pasa a $0 quedan todos becados y un aumento posterior ya no los alcanza.";
    servicio.actualizarPlanMembresia.mockRejectedValue(new Error(motivo));

    await expect(
      useCobrosStore.getState().modificarPlan({ planId: PLAN_ID, precio: 0, fechaVigencia: "2027-02-01" }),
    ).rejects.toThrow("Este plan tiene alumnos que pagan");
    expect(useCobrosStore.getState().error).toBeNull();
    expect(useCobrosStore.getState().planes[0]?.precio).toBe(30000);
    expect(useCobrosStore.getState().planes[0]?.precio_programado).toBeUndefined();
  });
});
