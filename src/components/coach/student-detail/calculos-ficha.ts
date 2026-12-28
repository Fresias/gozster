import type { HistoricalLoadEntry } from "@/types/historial";
import { filasDesdeHistorial, mejor1RM, type FilaMarca } from "@/lib/ficha-marcas";
import { calcularProgresion } from "@/lib/progresion";

const MS_SEMANA = 1000 * 60 * 60 * 24 * 7;

const fechaMs = (e: HistoricalLoadEntry) => new Date(e.sesion.fecha).getTime();

/** Sesiones de la más vieja a la más nueva. */
export function ordenarSesiones(historial: readonly HistoricalLoadEntry[]): HistoricalLoadEntry[] {
  return [...historial].sort((a, b) => fechaMs(a) - fechaMs(b));
}

/**
 * Sesiones por semana entre la primera y la última («1,8»), o null con menos de dos.
 * OPT-03: con el total y la primera fecha del servidor se cuenta todo el historial, no solo lo cargado.
 */
export function frecuenciaSemanal(
  ordenadas: readonly HistoricalLoadEntry[],
  totalServidor?: number,
  primeraFecha?: string | null,
): string | null {
  const total = totalServidor ?? ordenadas.length;
  const primera = ordenadas[0];
  const ultima = ordenadas[ordenadas.length - 1];
  if (total < 2 || !primera || !ultima) return null;
  const desde = totalServidor !== undefined && primeraFecha ? primeraFecha : primera.sesion.fecha;
  const semanas = Math.max(1, (fechaMs(ultima) - new Date(desde).getTime()) / MS_SEMANA);
  return (total / semanas).toFixed(1).replace(".", ",");
}

export interface ResumenUnRM {
  kg: number;
  ejercicio: string;
  /** Cambio de ese mismo ejercicio en los últimos 2 meses; null si no hay con qué comparar. */
  cambioPct: number | null;
}

/** El mismo 1RM y la misma progresión que muestra «Fuerza y progreso»; null sin series registradas. */
export function resumenUnRM(
  historial: readonly HistoricalLoadEntry[],
  mejoresServidor?: FilaMarca[],
): ResumenUnRM | null {
  const { maxEpley, ejercicioLider } = mejor1RM(mejoresServidor ?? filasDesdeHistorial([...historial]));
  if (!(maxEpley > 0)) return null;
  const progresion = historial.length > 0 ? calcularProgresion([...historial], 60) : null;
  const propio = progresion?.ejercicios.find((e) => e.ejercicioNombre === ejercicioLider);
  return { kg: maxEpley, ejercicio: ejercicioLider, cambioPct: propio ? propio.cambioPct : null };
}
