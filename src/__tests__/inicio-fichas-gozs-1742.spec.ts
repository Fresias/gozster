import { describe, expect, it } from "vitest";
import {
  armarFichasInicio,
  formatearAlDia,
  formatearConteoFicha,
  formatearDineroInicio,
} from "@/lib/inicio-fichas";
import { armarPendientes } from "@/lib/pendientes-hoy";

/**
 * GOZS-1742 · Inicio G1: regla de números y «cada ficha cuenta lo que lista»
 * (docs/specs/inicio-fichas-definiciones.md).
 */
describe("GOZS-1742 · regla de números de las fichas", () => {
  it("GIVEN un conteo de 0 a 999 THEN se muestra exacto", () => {
    expect(formatearConteoFicha(0, 150)).toBe("0");
    expect(formatearConteoFicha(9, 150)).toBe("9");
    expect(formatearConteoFicha(120, 150)).toBe("120");
    expect(formatearConteoFicha(999, 5000)).toBe("999");
  });

  it("GIVEN un conteo ≥ 1.000 THEN se muestra como porcentaje sobre los alumnos activos", () => {
    expect(formatearConteoFicha(1000, 1500)).toBe("67%");
    expect(formatearConteoFicha(1200, 10000)).toBe("12%");
  });

  it("GIVEN «Al día» THEN va siempre en porcentaje (34 de 50 → 68%, 120 de 150 → 80%, nunca fracción)", () => {
    expect(formatearAlDia(34, 50)).toBe("68%");
    expect(formatearAlDia(120, 150)).toBe("80%");
    expect(formatearAlDia(2, 7)).toBe("29%");
    expect(formatearAlDia(7, 7)).toBe("100%");
    expect(formatearAlDia(0, 0)).toBe("0%");
  });

  it("GIVEN dinero hasta 6 cifras THEN exacto; desde 7 cifras THEN compacto", () => {
    expect(formatearDineroInicio(75000)).toBe("$75.000");
    expect(formatearDineroInicio(999999)).toBe("$999.999");
    expect(formatearDineroInicio(3_400_000)).toBe("$3,4 M");
    expect(formatearDineroInicio(3_480_000)).toBe("$3,4 M");
    expect(formatearDineroInicio(12_000_000)).toBe("$12 M");
  });
});

describe("GOZS-1742 · cada ficha cuenta lo que lista", () => {
  const pendientes = armarPendientes({
    molestias: [],
    // TRAMPA: Ana debe dos cuotas. La tarjeta vieja contaba cuotas (2); la ficha cuenta alumnos (1), como la lista.
    cuotas: [
      { alumnoId: "ana", alumnoNombre: "Ana", fechaVencimiento: "2026-11-01" },
      { alumnoId: "ana", alumnoNombre: "Ana", fechaVencimiento: "2026-12-01" },
      { alumnoId: "beto", alumnoNombre: "Beto", fechaVencimiento: "2026-12-10" },
    ],
    sinRutina: [{ alumnoId: "carla", alumnoNombre: "Carla" }],
    sinEntrenar: [
      { alumnoId: "dani", alumnoNombre: "Dani", ultimoEntreno: "2026-12-10" },
      { alumnoId: "ana", alumnoNombre: "Ana", ultimoEntreno: null },
    ],
  });

  it("GIVEN un alumno con dos cuotas vencidas THEN «Vencida» lo cuenta una vez y lista una fila", () => {
    const f = armarFichasInicio(pendientes, [{ alumnoId: "eli", alumnoNombre: "Eli" }]);
    expect(f.filas.cuota.map((p) => p.alumnoId)).toEqual(["ana", "beto"]);
    expect(f.conteo.cuota).toBe(2);
  });

  it("THEN el número de cada ficha es la cantidad de filas que lista", () => {
    const f = armarFichasInicio(pendientes, [{ alumnoId: "eli", alumnoNombre: "Eli" }]);
    for (const ficha of ["cuota", "sin_rutina", "sin_entrenar", "al_dia"] as const) {
      expect(f.conteo[ficha]).toBe(f.filas[ficha].length);
    }
    expect(f.conteo).toEqual({ cuota: 2, sin_rutina: 1, sin_entrenar: 2, al_dia: 1 });
  });

  it("GIVEN el directorio a medio leer THEN la ficha usa la cuenta del servidor y nunca menos que lo listado", () => {
    const f = armarFichasInicio(pendientes, [], { sin_rutina: 14, cuota: 1 });
    expect(f.conteo.sin_rutina).toBe(14);
    expect(f.conteo.cuota).toBe(2);
  });

  it("THEN «Sin entrenar» trae los días para la insignia corta", () => {
    const f = armarFichasInicio(pendientes, []);
    expect(f.filas.sin_entrenar.find((p) => p.alumnoId === "ana")?.dias).toBeNull();
    expect(typeof f.filas.sin_entrenar.find((p) => p.alumnoId === "dani")?.dias).toBe("number");
  });
});
