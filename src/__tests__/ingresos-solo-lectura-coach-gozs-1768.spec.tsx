import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// GOZS-1768 (QA ronda 1): en Ingresos, el coach con finanzas habilitadas ve los montos en solo lectura.
// «Planes y precios», «Registrar pago» y «Renovar» son del head coach (la base se los rechaza con 42501),
// así que la sección no le pasa esas acciones al panel.

const h = vi.hoisted(() => ({ datos: { userId: "u-1768", userRole: "ENTRENADOR", dataset: { accesoFinanciero: true } as any } }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio/cobros/ingresos",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/coach/secciones/base", () => ({
  ConDatos: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useDatos: () => h.datos,
}));
vi.mock("@/components/coach/use-kpis-negocio-cliente", async () => {
  const { crearKpisNegocioVacios } = await import("@/lib/kpis-negocio");
  return { useKpisNegocioCliente: () => ({ kpis: crearKpisNegocioVacios("ADMIN"), error: null, reintentar: vi.fn() }) };
});
// El panel real se prueba aparte: acá interesa qué acciones le pasa la sección según el rol.
vi.mock("@/components/coach/ingresos-panel", () => ({
  IngresosPanel: (p: Record<string, unknown>) => (
    <div
      data-ve-montos={String(p.veMontos)}
      data-planes={String(typeof p.onPlanes === "function")}
      data-registrar={String(typeof p.onRegistrarPago === "function")}
      data-renovar={String(typeof p.onRenovar === "function")}
    />
  ),
}));

import { IngresosStudio } from "@/components/coach/secciones/ingresos-studio";

function render(userRole: string) {
  h.datos = { userId: "u-1768", userRole, dataset: { accesoFinanciero: true } };
  return renderToStaticMarkup(<IngresosStudio />);
}

describe("GOZS-1768: Ingresos en solo lectura para el coach con finanzas", () => {
  it("TRAMPA: el coach con finanzas ve montos, sin planes, registrar pago ni renovar", () => {
    const html = render("ENTRENADOR");
    expect(html).toContain('data-ve-montos="true"');
    expect(html).toContain('data-planes="false"');
    expect(html).toContain('data-registrar="false"');
    expect(html).toContain('data-renovar="false"');
  });

  it("el head coach recibe las tres acciones", () => {
    const html = render("ADMIN");
    expect(html).toContain('data-ve-montos="true"');
    expect(html).toContain('data-planes="true"');
    expect(html).toContain('data-registrar="true"');
    expect(html).toContain('data-renovar="true"');
  });
});
