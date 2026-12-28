// Aparte de `sesion-vigencia`: la cola offline (que viaja en el JS inicial de /studio) solo usa el tope.

/** Duración máxima plausible (6 h = 360 min) en cliente (compatible con CHECK DB <= 480). */
export const MAX_DURACION_SESION_MIN = 360;

/**
 * Sanea `duracion_minutos` antes de persistir en `registro_sesiones` (CHECK DB `[0, 480]`):
 * no finito o negativo → `null`; por encima del tope → `MAX_DURACION_SESION_MIN`.
 * Cubre sesiones/colas offline previas al tope que arrastran miles de minutos.
 */
export function acotarDuracionParaPersistir(minutos: number | null | undefined): number | null {
  if (typeof minutos !== "number" || !Number.isFinite(minutos) || minutos < 0) return null;
  return Math.min(MAX_DURACION_SESION_MIN, Math.round(minutos));
}
