import type { Ejercicio } from "@/types/database.types";

/** Bloques del catálogo v1.2 donde un ejercicio puede registrarse sin carga (GOZS-1700). */
const BLOQUES_SIN_CARGA = new Set([5, 8]); // 5 Core / Zona media · 8 Movilidad-flexi-prehab

/**
 * GOZS-1700: un ejercicio de Core o Movilidad cuyo `tipo_registro` no incluye «Peso»
 * («Reps», «Tiempo», «Reps por lado», «Distancia (m)»…) se registra sin kilos en Athlete.
 * Sin etiqueta (bloque o tipo_registro vacíos) se ofrecen kilos, como siempre.
 */
export function ejercicioSinKilos(
  ej: Pick<Ejercicio, "bloque_num" | "tipo_registro"> | null | undefined,
): boolean {
  if (!ej || typeof ej.bloque_num !== "number" || !BLOQUES_SIN_CARGA.has(ej.bloque_num)) return false;
  const tipo = (ej.tipo_registro ?? "").trim().toLowerCase();
  return tipo !== "" && !tipo.includes("peso");
}
