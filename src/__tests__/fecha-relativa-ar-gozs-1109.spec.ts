import { describe, expect, it } from "vitest";
import { diasDesdeAr, mesCortoAr, plural, recenciaAr } from "@/lib/fecha-relativa";
import { tiempoRelativo } from "@/components/coach/para-revisar-hoy";

// Viernes 04/12/2026: 10:00 ART, 21:30 ART (ya es sábado 05/12 en UTC) y 23:59 ART.
const MANANA = new Date("2026-12-04T13:00:00Z");
const NOCHE_2130 = new Date("2026-12-05T00:30:00Z");
const NOCHE_2359 = new Date("2026-12-05T02:59:00Z");

describe("fecha relativa en America/Argentina/Buenos_Aires (GOZS-1109)", () => {
  it("cuota vencida el 03/12 es 'hace 1 día' / Ayer, también de noche", () => {
    for (const ahora of [MANANA, NOCHE_2130, NOCHE_2359]) {
      expect(diasDesdeAr("2026-12-03", ahora)).toBe(1);
      expect(recenciaAr(diasDesdeAr("2026-12-03", ahora))).toBe("Ayer");
    }
  });

  it("sesión del 03/12 a las 22:00 ART dice Ayer, no Hoy", () => {
    const sesion = "2026-12-04T01:00:00Z"; // 03/12 22:00 ART
    expect(diasDesdeAr(sesion, NOCHE_2130)).toBe(1);
    expect(recenciaAr(diasDesdeAr(sesion, NOCHE_2130))).toBe("Ayer");
    expect(tiempoRelativo(sesion, NOCHE_2130)).toBe("Ayer, 22:00");
  });

  it("sesión del 04/12 a las 20:00 ART es Hoy aunque en UTC ya sea el 05/12", () => {
    expect(diasDesdeAr("2026-12-04T23:00:00Z", NOCHE_2359)).toBe(0);
    expect(recenciaAr(0)).toBe("Hoy");
  });

  it("fecha sin hora es el mismo día civil", () => {
    expect(tiempoRelativo("2026-12-04", NOCHE_2130)).toBe("Hoy");
    expect(tiempoRelativo("2026-11-30", NOCHE_2130)).toBe("Hace 4 días");
  });

  it("el badge del mes dice dic en diciembre, incluso el 31/12 por la noche ART", () => {
    expect(mesCortoAr(MANANA)).toBe("dic");
    expect(mesCortoAr(new Date("2027-01-01T01:00:00Z"))).toBe("dic");
  });

  it("pluraliza", () => {
    expect(plural(1, "pago", "pagos")).toBe("pago");
    expect(plural(0, "pago", "pagos")).toBe("pagos");
    expect(plural(2, "pago", "pagos")).toBe("pagos");
  });
});
