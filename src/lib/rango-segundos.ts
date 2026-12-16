/**
 * GOZS-1499: rangos de tiempo en segundos ("30/45") para la duración de un ejercicio por tiempo y el descanso.
 * Mismas reglas que `chk_eer_repeticiones_formato` (TIEMPO) y `chk_eer_descanso_max_rango`.
 * El temporizador del alumno usa el mínimo; el máximo solo se muestra.
 */

export const SEGUNDOS_MAX = 900;

/** Lectura sin validar del campo: `null` = vacío, `NaN` = no numérico o incompleto ("30/"). */
export interface RangoSegundosLeido {
  min: number | null;
  max: number | null;
}

/**
 * Lee "45", "30/45" o "30 / 45" sin aplicar reglas, para que la validación explique qué falla.
 * Un rango con extremos iguales ("30/30") se normaliza a un valor fijo.
 */
export function leerRangoSegundos(raw: string): RangoSegundosLeido {
  const texto = (raw ?? "").trim();
  if (texto === "") return { min: null, max: null };
  const m = texto.match(/^(\d{1,3})(?:\s*\/\s*(\d{0,3}))?$/);
  if (!m) return { min: NaN, max: null };
  const min = Number(m[1]);
  if (m[2] === undefined) return { min, max: null };
  if (m[2] === "") return { min, max: NaN };
  const max = Number(m[2]);
  return { min, max: max === min ? null : max };
}

/**
 * Mensaje de error de un rango de segundos (null si es válido).
 * `minimo` es el piso del valor menor: 0 para descanso, 1 para la duración.
 */
export function mensajeErrorRangoSegundos(
  valor: RangoSegundosLeido,
  opciones: { etiqueta: string; minimo: number },
): string | null {
  const { etiqueta, minimo } = opciones;
  const { min, max } = valor;
  const formato = `${etiqueta}: entre ${minimo} y ${SEGUNDOS_MAX} s`;
  if (min === null || !Number.isInteger(min)) return formato;
  if (max !== null && Number.isNaN(max)) {
    return `${etiqueta}: rango incompleto, escribí los dos valores (ej. ${min}/${min + 15})`;
  }
  if (min < minimo || min > SEGUNDOS_MAX || (max !== null && max > SEGUNDOS_MAX)) return formato;
  if (max !== null && max < min) {
    return `${etiqueta}: rango invertido, el mínimo (${min}) no puede superar al máximo (${max}). Ej. ${max}/${min}`;
  }
  return null;
}

/** Texto del rango: "30/45" o "30". */
export function formatRangoSegundos(min: number, max: number | null | undefined): string {
  return typeof max === "number" && max > min ? `${min}/${max}` : String(min);
}

/** Pista bajo el campo para un rango válido: "Rango: 30/45 s" (null si es un valor fijo o inválido). */
export function pistaRangoSegundos(valor: RangoSegundosLeido, minimo: number): string | null {
  if (valor.max === null || mensajeErrorRangoSegundos(valor, { etiqueta: "", minimo }) !== null) return null;
  return `Rango: ${formatRangoSegundos(valor.min!, valor.max)} s`;
}
