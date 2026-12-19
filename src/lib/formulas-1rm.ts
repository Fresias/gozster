// GOZS-1638: las fórmulas de 1RM viven solas para que el store del Studio no arrastre
// `strength-metrics` entero (con `progresion` y `routine-helpers`) al JS inicial de `/studio`:
// Turbopack incluye el módulo completo, no solo los exports usados. `strength-metrics` las re-exporta.

/**
 * Estimación de 1RM con fórmula de Epley:
 * 1RM = Peso * (1 + Reps / 30)
 */
export function calculateEpley1RM(peso: number, reps: number): number {
  if (!Number.isFinite(peso) || !Number.isFinite(reps) || peso <= 0 || reps <= 0) {
    return 0;
  }
  return peso * (1 + reps / 30);
}

/**
 * Estimación de 1RM con fórmula de Brzycki:
 * 1RM = Peso / (1.0278 - 0.0278 * Reps)
 */
export function calculateBrzycki1RM(peso: number, reps: number): number {
  if (!Number.isFinite(peso) || !Number.isFinite(reps) || peso <= 0 || reps <= 0) {
    return 0;
  }
  const denominator = 1.0278 - 0.0278 * reps;
  if (denominator <= 0) {
    return 0;
  }
  return peso / denominator;
}
