import { estimar1RM } from "@/lib/progresion";
import type { HistoricalLoadEntry } from "@/types/historial";

/**
 * OPT-03 (GOZS-1654): marcas de la ficha sobre todo el historial. El servidor (`ficha_alumno.marcas.mejores`)
 * devuelve el mejor peso por (ejercicio, repeticiones) y el 1RM se calcula acá, con la misma fórmula que la
 * isla (`estimar1RM`), para no duplicarla en SQL. Para reps fijas el 1RM crece con el peso, así que el
 * máximo sobre esas filas es igual al máximo sobre todas las series (lo prueba `ficha-marcas.spec.ts`).
 */
export interface FilaMarca {
  ejercicio_id?: string;
  ejercicioNombre: string;
  reps: number;
  peso_kg: number;
}

export interface Mejor1RM {
  maxEpley: number;
  maxBrzycki: number;
  ejercicioLider: string;
}

/** Series cargadas (o entradas sueltas heredadas) como filas de marca. */
export function filasDesdeHistorial(historial: HistoricalLoadEntry[] | undefined): FilaMarca[] {
  const filas: FilaMarca[] = [];
  for (const entry of historial ?? []) {
    if (!entry) continue;
    if (Array.isArray(entry.series)) {
      for (const s of entry.series) {
        const x = s as unknown as Record<string, unknown>;
        filas.push({
          ejercicio_id: s.ejercicio_id,
          ejercicioNombre: (s.ejercicioNombre || (x.ejercicio_nombre as string)) ?? "",
          peso_kg: (s.peso_kg ?? (x.peso as number)) ?? 0,
          reps: (s.reps_hechas ?? (x.reps as number)) ?? 0,
        });
      }
    } else {
      const x = entry as unknown as Record<string, unknown>;
      filas.push({
        ejercicioNombre: ((x.ejercicioNombre as string) || (x.nombre as string)) ?? "",
        peso_kg: ((x.peso_kg as number) ?? (x.peso as number)) ?? 0,
        reps: ((x.reps_hechas as number) ?? (x.reps as number)) ?? 0,
      });
    }
  }
  return filas;
}

/** Mejor 1RM estimado (Epley y Brzycki) y el ejercicio que lo logra. */
export function mejor1RM(filas: readonly FilaMarca[], ejercicioPorDefecto = "Sentadilla"): Mejor1RM {
  let bestEpley = 0;
  let bestBrzycki = 0;
  let bestEj = ejercicioPorDefecto;
  for (const f of filas) {
    if (!(f.peso_kg > 0 && f.reps > 0)) continue;
    const epley = estimar1RM(f.peso_kg, f.reps, "epley");
    const brzycki = estimar1RM(f.peso_kg, f.reps, "brzycki");
    if (epley > bestEpley) {
      bestEpley = epley;
      bestEj = f.ejercicioNombre || bestEj;
    }
    if (brzycki > bestBrzycki) bestBrzycki = brzycki;
  }
  return {
    maxEpley: Math.round(bestEpley * 10) / 10,
    maxBrzycki: Math.round(bestBrzycki * 10) / 10,
    ejercicioLider: bestEj,
  };
}

/** Agrupa como `ficha_alumno.marcas.mejores`: mejor peso por (ejercicio, reps). Lo usa la prueba de equivalencia. */
export function mejoresPorReps(filas: readonly FilaMarca[]): FilaMarca[] {
  const porClave = new Map<string, FilaMarca>();
  for (const f of filas) {
    if (!(f.peso_kg > 0 && f.reps > 0)) continue;
    const clave = `${f.ejercicio_id ?? f.ejercicioNombre}|${f.reps}`;
    const actual = porClave.get(clave);
    if (!actual || f.peso_kg > actual.peso_kg) porClave.set(clave, f);
  }
  return [...porClave.values()];
}
