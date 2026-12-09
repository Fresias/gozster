import { describe, expect, it } from "vitest";
import * as React from "react";
import { renderToString } from "react-dom/server";
import { derivarEstadoPagoAlumno } from "@/lib/alumno-ficha";
import type { Perfil, Contratacion } from "@/types/database.types";
import { IslaAdministrativa } from "@/components/coach/student-detail/islas/isla-administrativa";
import { IslaTimelineRibbon } from "@/components/coach/student-detail/islas/isla-timeline-ribbon";
import type { HistoricalLoadEntry } from "@/types/historial";

describe("GOZS-1095 B2: membresía coherente sin cobro pagado", () => {
  it("perfil ACTIVA o contratación VIGENTE sin cobro NO es 'Al día'", () => {
    const info = derivarEstadoPagoAlumno({
      alumno: { estado_membresia: "ACTIVA" } as Perfil,
      contratacion: { estado: "VIGENTE" } as Contratacion,
    });
    expect(info.pago).toBe(false);
    expect(info.estado).not.toBe("PAGADO");
    expect(info.etiquetaDetalle).not.toBe("Al día");
  });

  it("isla Membresía sin plan muestra 'Sin plan' y nunca 'Pagado'", () => {
    const html = renderToString(
      <IslaAdministrativa isCollapsed={false} onToggleCollapse={() => {}} />,
    );
    expect(html).toContain("Sin plan");
    expect(html).not.toContain("Pagado");
    expect(html).not.toContain("Al día");
  });
});

describe("GOZS-1095 A2: render determinista (sin mismatch de hidratación)", () => {
  const entry = {
    sesion: { id: "s1", fecha: "2026-12-01T01:30:00.000Z", duracion_minutos: 50 },
    series: [{ ejercicioNombre: "Sentadilla", peso_kg: 100, reps_hechas: 5 }],
  } as unknown as HistoricalLoadEntry;

  it("el ribbon renderiza igual en cualquier zona horaria del entorno", () => {
    const original = process.env.TZ;
    const render = () =>
      renderToString(
        <IslaTimelineRibbon
          historialCargas={[entry]}
          isCollapsed={false}
          onToggleCollapse={() => {}}
        />,
      );
    try {
      process.env.TZ = "UTC";
      const a = render();
      process.env.TZ = "Pacific/Auckland";
      const b = render();
      expect(a).toBe(b);
      expect(a).toContain("30 nov");
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});
