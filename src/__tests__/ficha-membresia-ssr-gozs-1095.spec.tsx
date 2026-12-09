import * as React from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { derivarEstadoPagoAlumno } from "@/lib/alumno-ficha";
import { IslaTimelineRibbon } from "@/components/coach/student-detail/islas/isla-timeline-ribbon";
import type { HistoricalLoadEntry } from "@/types/historial";
import type { Contratacion, Perfil } from "@/types/database";

describe("GOZS-1095 B2: membresía coherente sin cobro pagado", () => {
  it("contratación VIGENTE sin cobro pagado no es 'Al día'", () => {
    const info = derivarEstadoPagoAlumno({
      contratacion: { estado: "VIGENTE" } as Contratacion,
      alumno: { estado_membresia: "ACTIVA" } as Perfil,
    });
    expect(info.pago).toBe(false);
    expect(info.etiquetaDetalle).not.toBe("Al día");
  });

  it("sin contratación ni cobro tampoco figura pagado", () => {
    expect(derivarEstadoPagoAlumno({ alumno: { estado_membresia: "ACTIVA" } as Perfil }).pago).toBe(false);
  });

  it("un cobro PAGADO sigue siendo 'Al día'", () => {
    const info = derivarEstadoPagoAlumno({ cobroItem: { estado: "PAGADO" } as never });
    expect(info.pago).toBe(true);
    expect(info.etiquetaDetalle).toBe("Al día");
  });
});

describe("GOZS-1095 A2: fechas deterministas (sin hydration mismatch)", () => {
  const entry = {
    sesion: { fecha: "2026-12-01T01:30:00.000Z" },
    series: [{ ejercicioNombre: "Sentadilla", peso_kg: 100, reps_hechas: 5 }],
  } as unknown as HistoricalLoadEntry;

  const render = () =>
    renderToString(
      <IslaTimelineRibbon historialCargas={[entry]} isCollapsed={false} onToggleCollapse={() => {}} />,
    );

  it("el SSR no depende de la zona horaria del proceso", () => {
    const prev = process.env.TZ;
    try {
      process.env.TZ = "Pacific/Auckland";
      const a = render();
      process.env.TZ = "America/Los_Angeles";
      const b = render();
      expect(a).toBe(b);
      expect(a).toContain("30 nov");
    } finally {
      process.env.TZ = prev;
    }
  });
});
