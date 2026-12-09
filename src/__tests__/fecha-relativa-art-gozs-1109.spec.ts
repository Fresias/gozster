import { describe, expect, it } from "vitest";
import { diasCalendarioAr, etiquetaDiasAtras, mesCortoAr, pluralizar } from "@/lib/fecha-relativa";
import { tiempoRelativo } from "@/components/coach/para-revisar-hoy";

// Viernes 04/12/2026 en ART (UTC-3)
const MEDIODIA = new Date("2026-12-04T15:00:00Z");
const NOCHE_2330 = new Date("2026-12-05T02:30:00Z"); // 23:30 ART del 04/12
const NOCHE_2100 = new Date("2026-12-05T00:00:00Z"); // 21:00 ART del 04/12

describe("fecha relativa en America/Argentina/Buenos_Aires", () => {
  it("cuota vencida el 03/12 es 'hace 1 día' y sesión del 03/12 es 'Ayer', también de noche", () => {
    for (const ahora of [MEDIODIA, NOCHE_2100, NOCHE_2330]) {
      expect(diasCalendarioAr("2026-12-03", ahora)).toBe(1);
      expect(etiquetaDiasAtras(diasCalendarioAr("2026-12-03T15:00:00Z", ahora)!)).toBe("Ayer");
    }
    expect(diasCalendarioAr("2026-12-04", NOCHE_2330)).toBe(0);
  });

  it("una sesión de las 22:00 ART del 04/12 (01:00Z del 05/12) es 'Hoy' a las 23:30 ART", () => {
    expect(etiquetaDiasAtras(diasCalendarioAr("2026-12-05T01:00:00Z", NOCHE_2330)!)).toBe("Hoy");
    expect(tiempoRelativo("2026-12-05T01:00:00Z", NOCHE_2330)).toMatch(/^Hoy, /);
  });

  it("el mes del badge sigue el mes civil ART", () => {
    expect(mesCortoAr(MEDIODIA)).toBe("dic");
    expect(mesCortoAr(new Date("2026-12-01T01:00:00Z"))).toBe("nov"); // 22:00 ART del 30/11
    expect(mesCortoAr(new Date("2026-12-01T03:00:00Z"))).toBe("dic");
  });

  it("pluraliza en singular cuando vale 1", () => {
    expect(pluralizar(1, "pago", "pagos")).toBe("1 pago");
    expect(pluralizar(0, "alumno", "alumnos")).toBe("0 alumnos");
    expect(pluralizar(1, "cuota próxima", "cuotas próximas")).toBe("1 cuota próxima");
  });
});
