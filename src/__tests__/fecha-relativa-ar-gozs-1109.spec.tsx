import { describe, it, expect } from "vitest";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { diasCalendarioAr, etiquetaMesCortoAr, fechaCalendarioAr } from "@/lib/fecha-relativa-ar";
import { diasDesde, tiempoRelativo } from "@/components/coach/para-revisar-hoy";
import { pluralAr } from "@/components/coach/cobros-panel";
import { RetentionKpiCards } from "@/components/coach/retention-kpi-cards";
import { mapearRpcAKpis } from "@/lib/kpis-negocio";

// GOZS-1109 B-3: fechas relativas en días de calendario de America/Argentina/Buenos_Aires (UTC-3).
// Viernes 04/12/2026 en ART. Instantes en UTC para no depender de la TZ del proceso.
const VIE_04_MANANA = new Date("2026-12-04T13:00:00Z"); // 04/12 10:00 ART
const VIE_04_NOCHE = new Date("2026-12-05T02:30:00Z"); // 04/12 23:30 ART (ya es 05/12 en UTC)
const VIE_04_2100 = new Date("2026-12-05T00:00:00Z"); // 04/12 21:00 ART
const VIE_04_2359 = new Date("2026-12-05T02:59:00Z"); // 04/12 23:59 ART

describe("GOZS-1109 B-3: helpers de fecha relativa en ART", () => {
  it("fechaCalendarioAr: una fecha sin hora se toma tal cual; un instante se lleva a ART", () => {
    expect(fechaCalendarioAr("2026-12-03")).toBe("2026-12-03");
    expect(fechaCalendarioAr("2026-12-04T01:00:00Z")).toBe("2026-12-03"); // 03/12 22:00 ART
    expect(fechaCalendarioAr(VIE_04_NOCHE)).toBe("2026-12-04");
    expect(fechaCalendarioAr("no-es-fecha")).toBeNull();
  });

  it("diasCalendarioAr cuenta cambios de fecha, no bloques de 24 h", () => {
    // Sesión del 03/12 22:00 ART vista el 04/12 10:00 ART: 15 h después, pero es ayer.
    expect(diasCalendarioAr("2026-12-04T01:00:00Z", VIE_04_MANANA)).toBe(1);
    // Sesión del 04/12 08:00 ART vista a las 10:00: hoy.
    expect(diasCalendarioAr("2026-12-04T11:00:00Z", VIE_04_MANANA)).toBe(0);
    expect(diasCalendarioAr("2026-12-01", VIE_04_MANANA)).toBe(3);
    expect(diasCalendarioAr("2026-12-05", VIE_04_MANANA)).toBe(-1);
  });

  it("caso nocturno 21:00–23:59 ART: el día sigue siendo el 04/12 aunque en UTC ya sea 05/12", () => {
    for (const ahora of [VIE_04_2100, VIE_04_NOCHE, VIE_04_2359]) {
      expect(diasCalendarioAr("2026-12-04", ahora)).toBe(0);
      expect(diasCalendarioAr("2026-12-03", ahora)).toBe(1);
      // Sesión del 04/12 20:00 ART (04/12 23:00 UTC): hoy, no ayer.
      expect(diasCalendarioAr("2026-12-04T23:00:00Z", ahora)).toBe(0);
      // Sesión del 03/12 19:00 ART: ayer, no "hace 2 días".
      expect(diasCalendarioAr("2026-12-03T22:00:00Z", ahora)).toBe(1);
    }
  });

  it("Para revisar hoy: cuota vencida el 03/12 vista el 04/12 es 'hace 1 día', no 'hoy'", () => {
    expect(diasDesde("2026-12-03", VIE_04_MANANA)).toBe(1);
    expect(diasDesde("2026-12-03", VIE_04_NOCHE)).toBe(1);
    expect(diasDesde("2026-12-04", VIE_04_NOCHE)).toBe(0);
    expect(diasDesde(undefined, VIE_04_MANANA)).toBeNull();
  });

  it("tiempoRelativo: sesión del 03/12 dice 'Ayer' con hora ART, también de noche", () => {
    expect(tiempoRelativo("2026-12-04T01:00:00Z", VIE_04_MANANA)).toBe("Ayer, 22:00");
    expect(tiempoRelativo("2026-12-04T11:00:00Z", VIE_04_MANANA)).toBe("Hoy, 08:00");
    expect(tiempoRelativo("2026-12-04T23:00:00Z", VIE_04_NOCHE)).toBe("Hoy, 20:00");
    expect(tiempoRelativo("2026-12-01", VIE_04_MANANA)).toBe("Hace 3 días");
    expect(tiempoRelativo("Hoy", VIE_04_MANANA)).toBe("Hoy");
  });

  it("etiquetaMesCortoAr: 'dic' en diciembre, incluido el cruce 30/11 23:30 ART → 'nov'", () => {
    expect(etiquetaMesCortoAr(VIE_04_MANANA)).toBe("dic");
    expect(etiquetaMesCortoAr(new Date("2026-12-01T02:30:00Z"))).toBe("nov"); // 30/11 23:30 ART
    expect(etiquetaMesCortoAr(new Date("2026-12-01T03:30:00Z"))).toBe("dic"); // 01/12 00:30 ART
  });
});

describe("GOZS-1109 pluralización de subtítulos de cobros", () => {
  it("singular solo con 1", () => {
    expect(pluralAr(1, "pago", "pagos")).toBe("1 pago");
    expect(pluralAr(1, "cuota próxima", "cuotas próximas")).toBe("1 cuota próxima");
    expect(pluralAr(1, "alumno", "alumnos")).toBe("1 alumno");
    expect(pluralAr(0, "alumno", "alumnos")).toBe("0 alumnos");
    expect(pluralAr(2, "pago", "pagos")).toBe("2 pagos");
  });
});

describe("GOZS-1109 B-2: tarjeta 'con membresía vigente' del dashboard", () => {
  it("muestra alumnos al día del RPC (1), no la cartera activa (4)", () => {
    const kpis = mapearRpcAKpis({ activos_fin: 4, alumnos_al_dia: 1, alumnos_morosos: 1, ingresos: null }, "nov", "ENTRENADOR");
    const html = renderToStaticMarkup(
      <RetentionKpiCards
        metricas={{ cantActivas: 4, cantSinPlanEntrenamiento: 0, cantClientesPerdidosMes: 0 }}
        kpis={kpis}
        onAssignPlanClick={() => {}}
      />,
    );
    expect(html).toMatch(/data-testid="kpi-cant-activas"[^>]*>1</);
    expect(html).toContain("con membresía vigente");
  });
});
