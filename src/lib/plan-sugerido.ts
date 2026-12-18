import type { PlanMembresiaConVigencia } from "@/lib/planes";

/**
 * GOZS-1584: plan sugerido en el alta para UNA actividad (no hay combos: una suscripción por actividad).
 * - Rutinas: el plan de rutinas activo más barato.
 * - Nx por semana: el plan de la actividad con la frecuencia exacta o, si no existe, el inmediato
 *   superior (x2 → x2; x3 → x4). Si no hay ninguno mayor, el pase libre de la actividad.
 * - Pase libre: el pase libre de la actividad (plan sin límite semanal).
 * Ante empate se prefiere el plan mensual y después el más barato. Sin coincidencias: `null`
 * (el arancel queda vacío y editable).
 * Módulo aparte de `planes.ts`: solo lo usa el alta (carga diferida), fuera del chunk inicial de /studio.
 */
export function sugerirPlanActividad(
  planes: readonly PlanMembresiaConVigencia[],
  actividad: "FUNCIONAL" | "BOXEO" | "RUTINAS",
  frecuencia: { vecesPorSemana: number | null; paseLibre: boolean },
): PlanMembresiaConVigencia | null {
  const deLaActividad = planes
    .filter((p) => p.activo !== false && p.actividad_tipo === actividad)
    .sort(
      (a, b) =>
        (a.duracion_meses === 1 ? 0 : 1) - (b.duracion_meses === 1 ? 0 : 1) ||
        (a.duracion_meses ?? 1) - (b.duracion_meses ?? 1) ||
        a.precio - b.precio,
    );
  if (actividad === "RUTINAS") return deLaActividad[0] ?? null;

  const paseLibre = deLaActividad.find((p) => p.limite_semanal == null) ?? null;
  const veces = frecuencia.paseLibre ? null : frecuencia.vecesPorSemana;
  if (veces == null) return paseLibre;

  const superior = deLaActividad
    .filter((p) => p.limite_semanal != null && p.limite_semanal >= veces)
    .sort((a, b) => (a.limite_semanal as number) - (b.limite_semanal as number))[0];
  return superior ?? paseLibre;
}
