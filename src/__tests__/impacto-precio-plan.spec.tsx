import * as React from "react";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** Cambiar el precio de un plan alcanza a quienes ya lo tienen: hay que verlo antes de guardar. */
const leer = vi.hoisted(() => vi.fn());
vi.mock("@/services/planes-membresia-service", async (orig) => ({ ...(await orig<object>()), leerImpactoPrecioPlan: leer }));

import { PlanFormDialog } from "@/components/coach/cobros/plan-form-dialog";
import type { FormularioPlan } from "@/components/coach/cobros/use-formulario-plan";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

const plan = { id: "22222222-2222-4222-8222-222222222221", nombre: "Funcional", precio: 25000, duracion_meses: 1 };
const guardar = vi.fn();
const form = (precio: number, planEnEdicion: unknown = plan) =>
  ({
    abierto: true,
    planEnEdicion,
    valores: { nombre: "Funcional", actividad: "FUNCIONAL", duracion: 1, limiteSemanal: 2, precio, notas: "", fechaVigencia: "2027-02-01" },
    error: null,
    guardando: false,
    cambiarAbierto: vi.fn(),
    cambiar: vi.fn(),
    cambiarActividad: vi.fn(),
    cambiarFechaVigencia: vi.fn(),
    guardar,
  }) as unknown as FormularioPlan;
const Dialogo = ({ f }: { f: FormularioPlan }) => <PlanFormDialog formulario={f} hoyIso="2026-12-24" />;
const deshabilitado = (ui: ReturnType<typeof render>) => ui.getByTestId("btn-guardar-plan").hasAttribute("disabled");
const esperar = (ui: ReturnType<typeof render>, testId: string) =>
  act(async () => {
    await vi.waitFor(() => expect(ui.queryByTestId(testId)).not.toBeNull(), { timeout: 3000 });
  });

describe("impacto de cambiar el precio de un plan", () => {
  beforeEach(() => {
    leer.mockReset();
    guardar.mockReset();
  });

  it("dice desde cuándo, a cuántos y, por nombre, cuánto pasa a pagar cada arancel especial", async () => {
    leer.mockResolvedValue({ cambian: 12, de_otros: 3, especiales_de_otros: 1, inactivos: 1, especiales: [{ alumno: "Persona Beca", arancel: 0, nuevo: 0, calculado: true, cuenta: [] }, { alumno: "Persona Descuento", arancel: 20040, nuevo: 22000, calculado: true, cuenta: [{ arancel: 20040, lista_antes: 25000, lista_despues: 27500, exacto: 22044, queda: 22000 }] }, { alumno: "Persona Rara", arancel: 100, nuevo: 100, calculado: false, cuenta: [] }] });
    const ui = render(<Dialogo f={form(27500)} />);
    expect(deshabilitado(ui)).toBe(true);
    await esperar(ui, "impacto-precio");
    const texto = ui.getByTestId("impacto-precio").textContent;
    expect(leer).toHaveBeenCalledWith(plan.id, 27500, "2027-02-01");
    expect(texto).toContain("Desde el 1 feb 2027 cambian de arancel 12 alumnos");
    expect(texto).toContain("Persona Beca$0, sigue igual");
    expect(texto).toContain("Persona DescuentoDe $20.040 a $22.000");
    expect(texto).toContain("Persona Rara$100, no cambia: falta el precio anterior");
    expect(texto).toContain("De otros entrenadores: cambian 3 alumnos; con arancel especial hay 1");
    expect(texto).toContain("Si vuelve 1 alumno en pausa o de baja, es con el precio de ese momento");
    expect(deshabilitado(ui)).toBe(false);

    // El «?» va solo donde hubo cuenta y muestra de dónde sale el redondeo.
    const ayudas = ui.getAllByTestId("impacto-precio-cuenta-btn");
    expect(ayudas).toHaveLength(1);
    expect(texto).not.toContain("×");
    fireEvent.click(ayudas[0]!);
    expect(ui.getByTestId("impacto-precio-cuenta-btn").getAttribute("aria-expanded")).toBe("true");
    expect(ui.getByTestId("impacto-precio").textContent).toContain("$20.040 × $27.500 ÷ $25.000 = $22.044. Redondeado a $100: $22.000.");
  });

  it("TRAMPA · al cambiar el precio, lo leído para el anterior ya no habilita guardar", async () => {
    leer.mockResolvedValue({ cambian: 1, de_otros: 0, especiales_de_otros: 0, inactivos: 0, especiales: [] });
    const ui = render(<Dialogo f={form(27500)} />);
    await esperar(ui, "impacto-precio");
    ui.rerender(<Dialogo f={form(30000)} />);
    expect(deshabilitado(ui)).toBe(true);
    expect(ui.queryByTestId("impacto-precio")).toBeNull();
  });

  it("si no se puede leer, no deja guardar y ofrece reintentar", async () => {
    leer.mockRejectedValue(new Error("Failed to fetch"));
    const ui = render(<Dialogo f={form(27500)} />);
    await esperar(ui, "impacto-precio-error");
    expect(deshabilitado(ui)).toBe(true);
  });

  it("sin la migración aplicada, el formulario anda y dice que el arancel no cambia solo", async () => {
    leer.mockResolvedValue(null);
    const ui = render(<Dialogo f={form(27500)} />);
    await esperar(ui, "impacto-precio-sin-aplicar");
    expect(deshabilitado(ui)).toBe(false);
  });

  it("GOZS-1724 C-3 · TRAMPA: un plan con alumnos que pagan no anuncia el impacto de pasar a $0; muestra el motivo y no deja guardar", async () => {
    leer.mockResolvedValue({ cambian: 1, de_otros: 0, especiales_de_otros: 0, inactivos: 0, especiales: [] });
    const ui = render(<Dialogo f={form(0)} />);
    await esperar(ui, "impacto-precio-cero-rechazo");
    expect(ui.queryByTestId("impacto-precio")).toBeNull();
    const texto = ui.getByTestId("impacto-precio-cero-rechazo").textContent ?? "";
    expect(texto).toContain("Este plan no puede pasar a $0");
    expect(texto).toContain("Este plan tiene alumnos que pagan");
    expect(texto).not.toContain("Reintentar");
    expect(deshabilitado(ui)).toBe(true);
  });

  it("GOZS-1724 C-3 · un plan sin alumnos que pagan (solo becas de $0) sí puede pasar a $0", async () => {
    leer.mockResolvedValue({ cambian: 0, de_otros: 0, especiales_de_otros: 0, inactivos: 0, especiales: [{ alumno: "Persona Beca", arancel: 0, nuevo: 0, calculado: true, cuenta: [] }] });
    const ui = render(<Dialogo f={form(0)} />);
    await esperar(ui, "impacto-precio");
    expect(ui.queryByTestId("impacto-precio-cero-rechazo")).toBeNull();
    expect(deshabilitado(ui)).toBe(false);
  });

  it("crear un plan, o editar otra cosa que el precio, no pregunta nada", () => {
    expect(deshabilitado(render(<Dialogo f={form(25000)} />))).toBe(false);
    expect(deshabilitado(render(<Dialogo f={form(30000, null)} />))).toBe(false);
    expect(leer).not.toHaveBeenCalled();
  });
});
