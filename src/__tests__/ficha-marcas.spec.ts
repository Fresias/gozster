import { describe, expect, it } from "vitest";
import { filasDesdeHistorial, mejor1RM, mejoresPorReps, type FilaMarca } from "@/lib/ficha-marcas";
import type { HistoricalLoadEntry } from "@/types/historial";

// OPT-03 (GOZS-1654): prueba de equivalencia. El servidor devuelve el mejor peso por (ejercicio, reps) y el
// cliente calcula el 1RM con la misma fórmula (`estimar1RM`). Sobre muchas series al azar, el 1RM calculado
// con esas filas es idéntico al calculado con todas las series: la fórmula no se duplica en SQL.

/** Generador determinista (LCG) para que el caso sea reproducible. */
function azar(semilla: number) {
  let x = semilla;
  return () => {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    return x / 2 ** 31;
  };
}

describe("OPT-03 · 1RM desde el mejor peso por (ejercicio, reps)", () => {
  it.each([1, 7, 42, 1654])("semilla %i: igual a calcularlo sobre todas las series (Epley, Brzycki y ejercicio líder)", (semilla) => {
    const r = azar(semilla);
    const ejercicios = ["Sentadilla", "Press banca", "Peso muerto", "Remo"];
    const series: FilaMarca[] = Array.from({ length: 400 }, () => {
      const i = Math.floor(r() * ejercicios.length);
      return {
        ejercicio_id: `e-${i}`,
        ejercicioNombre: ejercicios[i]!,
        reps: Math.floor(r() * 15), // incluye 0 (se descarta, como en la isla)
        peso_kg: Math.round(r() * 2000) / 10 - 5, // incluye ≤ 0
      };
    });
    const todas = mejor1RM(series);
    const agrupadas = mejor1RM(mejoresPorReps(series));
    expect(agrupadas.maxEpley).toBe(todas.maxEpley);
    expect(agrupadas.maxBrzycki).toBe(todas.maxBrzycki);
    expect(agrupadas.ejercicioLider).toBe(todas.ejercicioLider);
    expect(todas.maxEpley).toBeGreaterThan(0);
  });

  it("lee las series cargadas igual que antes (peso_kg/reps_hechas y entradas heredadas)", () => {
    const historial = [
      { sesion: { id: "s" }, series: [{ ejercicio_id: "e", ejercicioNombre: "Sentadilla", peso_kg: 100, reps_hechas: 5 }] },
      { peso: 80, reps: 10, nombre: "Remo" },
    ] as unknown as HistoricalLoadEntry[];
    const filas = filasDesdeHistorial(historial);
    expect(filas).toEqual([
      { ejercicio_id: "e", ejercicioNombre: "Sentadilla", peso_kg: 100, reps: 5 },
      { ejercicioNombre: "Remo", peso_kg: 80, reps: 10 },
    ]);
    // Epley: 100 × (1 + 5/30) = 116,7; 80 × (1 + 10/30) = 106,7.
    expect(mejor1RM(filas)).toMatchObject({ maxEpley: 116.7, ejercicioLider: "Sentadilla" });
  });

  it("sin series válidas devuelve 0 y el ejercicio por defecto", () => {
    expect(mejor1RM([])).toEqual({ maxEpley: 0, maxBrzycki: 0, ejercicioLider: "Sentadilla" });
  });
});
