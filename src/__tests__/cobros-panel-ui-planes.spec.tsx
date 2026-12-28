import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { CobrosPanel } from "@/components/coach/cobros-panel";
import { useCobrosStore } from "@/store/use-cobros-store";
import { getMananaFechaString } from "@/lib/planes";

describe("UI Coach Studio / Cobros: Botones y diálogos para crear/modificar planes (GOZS-255)", () => {
  beforeEach(() => {
    seedCobrosStore();
  });

  it("GIVEN el coach en /studio/cobros THEN renderiza botones para gestionar y crear planes", () => {
    const html = renderToStaticMarkup(<CobrosPanel />);

    // Botones en la cabecera
    expect(html).toContain('data-testid="btn-gestionar-planes"');
    expect(html).toContain("Planes y precios");
    // Objetivo Cobros.html: dos acciones en la cabecera; crear plan vive en "Planes y precios"
    expect(html).toContain('data-testid="btn-registrar-pago-cabecera"');
    expect(html).toContain("Crear plan");
  });

  it("GIVEN el diálogo de gestión de planes THEN incluye aviso de vigencia futura y tabla de planes", () => {
    const html = renderToStaticMarkup(<CobrosPanel />);

    expect(html).toContain('data-testid="gestion-planes-dialog"');
    expect(html).toContain('data-testid="aviso-vigencia-futura-banner"');
    expect(html).toContain("Regla de vigencia futura");
    expect(html).toContain("No alteran pagos ya cobrados ni cuotas vencidas");

    // Tabla con planes
    expect(html).toContain('data-testid="planes-table"');
    expect(html).toContain('data-testid="btn-crear-plan"');
  });

  it("GIVEN el formulario de crear/modificar plan THEN contiene aviso, selector de actividades y opciones trimestral/semestral/anual", () => {
    const html = renderToStaticMarkup(<CobrosPanel />);

    // Diálogo del formulario
    expect(html).toContain('data-testid="plan-form-dialog"');
    expect(html).toContain('data-testid="aviso-vigencia-futura"');

    // Inputs requeridos
    expect(html).toContain('data-testid="input-plan-nombre"');
    expect(html).toContain('data-testid="select-plan-actividad"');
    expect(html).toContain('value="FUNCIONAL"');
    expect(html).toContain('value="BOXEO"');
    expect(html).toContain('value="RUTINAS"');
    expect(html).toContain('value="FUNCIONAL_BOXEO"');

    // Duraciones: Mensual, Trimestral, Semestral, Anual
    expect(html).toContain('data-testid="select-plan-duracion"');
    expect(html).toContain('value="1"');
    expect(html).toContain("Mensual (1 mes)");
    expect(html).toContain('value="3"');
    expect(html).toContain("Trimestral (3 meses)");
    expect(html).toContain('value="6"');
    expect(html).toContain("Semestral (6 meses)");
    expect(html).toContain('value="12"');
    expect(html).toContain("Anual (12 meses)");

    // Límite semanal y precio
    expect(html).toContain('data-testid="select-plan-limite"');
    expect(html).toContain('data-testid="input-plan-precio"');

    // Fecha de vigencia futura con mínimo mañana
    const manana = getMananaFechaString();
    expect(html).toContain('data-testid="input-plan-fecha-vigencia"');
    expect(html).toContain(`min="${manana}"`);

    // Botones de acción
    expect(html).toContain('data-testid="btn-guardar-plan"');
    expect(html).toContain('data-testid="btn-cancelar-plan"');
  });
});

describe("GOZS-1174: min de vigencia en zona America/Argentina/Buenos_Aires", () => {
  beforeEach(() => {
    seedCobrosStore();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["2026-12-05T23:30:00-03:00", "2026-12-06"],
    ["2026-12-05T10:00:00-03:00", "2026-12-06"],
  ])("GIVEN reloj %s THEN min=%s", (ahora, esperado) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(ahora));
    expect(getMananaFechaString()).toBe(esperado);
    const html = renderToStaticMarkup(<CobrosPanel />);
    expect(html).toContain(`min="${esperado}"`);
  });
});

describe("GOZS-1639: «Planes y precios» solo para quien puede guardar planes y precios", () => {
  beforeEach(() => {
    seedCobrosStore();
  });

  const COACH = "00000000-0000-0000-0000-00000016c0ac";

  it("GIVEN un ENTRENADOR sin acceso financiero THEN no se le ofrece gestionar planes ni precios", () => {
    const html = renderToStaticMarkup(<CobrosPanel currentUserId={COACH} userRole="ENTRENADOR" accesoFinanciero={false} />);
    expect(html).not.toContain('data-testid="btn-gestionar-planes"');
    expect(html).not.toContain("Planes y precios");
  });

  // GOZS-1768: el ENTRENADOR con acceso financiero ve montos en solo lectura; guardar planes y precios es del
  // head coach (la base se lo rechaza con 42501).
  it("GIVEN un ENTRENADOR con acceso financiero THEN tampoco se le ofrece «Planes y precios»", () => {
    const html = renderToStaticMarkup(<CobrosPanel currentUserId={COACH} userRole="ENTRENADOR" accesoFinanciero />);
    expect(html).not.toContain('data-testid="btn-gestionar-planes"');
    expect(html).not.toContain("Planes y precios");
  });

  it("GIVEN un ADMIN (head coach) THEN ve «Planes y precios»", () => {
    const html = renderToStaticMarkup(<CobrosPanel currentUserId={COACH} userRole="ADMIN" accesoFinanciero={false} />);
    expect(html).toContain('data-testid="btn-gestionar-planes"');
    expect(html).toContain("Planes y precios");
  });
});
