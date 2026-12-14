/**
 * Validación pura del constructor de rutinas (GOZS-322).
 * Mismas reglas que los CHECK de la BD; los mensajes son lo que ve el coach junto al campo.
 */

import { parsePyramidSeriesCount, validarRpeObjetivo } from "./routine-helpers";
import { leerRangoSegundos, mensajeErrorRangoSegundos } from "./rango-segundos";

interface EjercicioValidable {
  id: string;
  series: number | null;
  repeticiones: string;
  descanso_segundos: number | null;
  /** GOZS-1499: tope del rango de descanso ("60/90"); NaN = rango incompleto. */
  descanso_max_segundos?: number | null;
  rpe_objetivo: number | string | null;
  /** TIEMPO: `repeticiones` lleva la duración en segundos ("30" o "30/45"). */
  tipo_medicion?: "REPS" | "TIEMPO";
}

interface DiaValidable {
  id: string;
  nombre: string;
  ejercicios: EjercicioValidable[];
}

export interface ResultadoValidacion {
  /** Bloquean el guardado. Clave por campo: ver `claveRutina`, `claveDia`, `claveEjercicio`. */
  errores: Record<string, string>;
  /** No bloquean: día sin ejercicios. */
  avisos: Record<string, string>;
}

export const claveRutina = "rutina.nombre";
export const claveDia = (diaId: string) => `dia.${diaId}.nombre`;
export const claveEjercicio = (exId: string, campo: "series" | "reps" | "descanso" | "rpe") => `ej.${exId}.${campo}`;

const REPS_LISTA = /^\d{1,3}(-\d{1,3})*$/;
const REPS_PRODUCTO = /^\d{1,2}x\d{1,3}$/;
const REPS_RANGO_BARRA = /^\d{1,3}\/\d{1,3}$/;
const REPS_AL_FALLO = /^al fallo$/i;

export function repsValidas(raw: string): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (REPS_AL_FALLO.test(trimmed)) return true;
  // Rechazar espacios (ej. "10 8 6 4" es inválido, forzando "10-8-6-4")
  if (/\s/.test(trimmed)) return false;
  if (REPS_RANGO_BARRA.test(trimmed)) {
    const parts = trimmed.split("/").map(Number);
    return parts.every((n) => n >= 1 && n <= 100) && parts[0]! <= parts[1]!;
  }
  if (!REPS_LISTA.test(trimmed) && !REPS_PRODUCTO.test(trimmed)) return false;
  return trimmed.split(/[-x]/).every((n) => Number(n) >= 1 && Number(n) <= 100);
}

const MENSAJE_REPS = "Repeticiones: ej. 10, 10-8-6, 8/12 o AL FALLO (sin espacios)";

/** Mensaje de error del campo reps (null si es válido). Un rango "/" invertido (12/8) se explica aparte. */
export function mensajeErrorReps(raw: string): string | null {
  if (repsValidas(raw)) return null;
  const rango = typeof raw === "string" ? raw.trim().match(/^(\d{1,3})\/(\d{1,3})$/) : null;
  if (rango && Number(rango[1]) > Number(rango[2])) {
    return `Rango invertido: el mínimo (${Number(rango[1])}) no puede superar al máximo (${Number(rango[2])}). Ej. ${Number(rango[2])}/${Number(rango[1])}`;
  }
  return MENSAJE_REPS;
}

/** Pista inline para un rango "/" válido: "8/12" → "Rango: 8 a 12 reps". */
export function pistaRangoReps(raw: string): string | null {
  if (!repsValidas(raw)) return null;
  const trimmed = raw.trim();
  if (!REPS_RANGO_BARRA.test(trimmed)) return null;
  const [min, max] = trimmed.split("/").map(Number);
  return `Rango: ${min} a ${max} reps`;
}

export function validarRutina(input: { nombre: string; days: DiaValidable[] }): ResultadoValidacion {
  const errores: Record<string, string> = {};
  const avisos: Record<string, string> = {};

  if (!input.nombre.trim()) errores[claveRutina] = "Nombre de la rutina: obligatorio";

  for (const d of input.days) {
    if (!d.nombre.trim()) errores[claveDia(d.id)] = "Nombre del día: obligatorio";
    if (d.ejercicios.length === 0) avisos[claveDia(d.id)] = "Este día no tiene ejercicios: la alumna lo verá vacío";

    for (const e of d.ejercicios) {
      if (!Number.isInteger(e.series) || e.series! < 1 || e.series! > 20) {
        errores[claveEjercicio(e.id, "series")] = "Series: entre 1 y 20";
      }
      const errorReps =
        e.tipo_medicion === "TIEMPO"
          ? mensajeErrorRangoSegundos(leerRangoSegundos(e.repeticiones), { etiqueta: "Tiempo", minimo: 1 })
          : mensajeErrorReps(e.repeticiones);
      if (errorReps) errores[claveEjercicio(e.id, "reps")] = errorReps;
      const errorDescanso = mensajeErrorRangoSegundos(
        { min: e.descanso_segundos, max: e.descanso_max_segundos ?? null },
        { etiqueta: "Descanso", minimo: 0 },
      );
      if (errorDescanso) errores[claveEjercicio(e.id, "descanso")] = errorDescanso;
      if (e.rpe_objetivo !== null && e.rpe_objetivo !== undefined && String(e.rpe_objetivo).trim() !== "") {
        const pyramidSeries = parsePyramidSeriesCount(e.repeticiones);
        const expectedSeries = pyramidSeries ?? (typeof e.series === "number" && e.series > 0 ? e.series : null);
        const resRpe = validarRpeObjetivo(e.rpe_objetivo, expectedSeries);
        if (!resRpe.valido) {
          errores[claveEjercicio(e.id, "rpe")] = resRpe.error ?? "RPE: entre 1 y 10, de a 0.5";
        }
      }
    }
  }

  return { errores, avisos };
}
