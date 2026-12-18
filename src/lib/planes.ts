import type { PlanMembresia } from "@/types/database.types";

export type ActividadPlanOpcion = "FUNCIONAL" | "BOXEO" | "RUTINAS" | "FUNCIONAL_BOXEO";

export interface PlanMembresiaConVigencia extends PlanMembresia {
  actividad_tipo?: ActividadPlanOpcion;
  vigente_desde?: string;
  precio_anterior?: number;
}

export const AVISO_VIGENCIA_FUTURA =
  "Los aumentos o cambios de precio solo aplican a partir de la fecha de vigencia futura. No alteran pagos ya cobrados ni cuotas vencidas.";

const ZONA_NEGOCIO = "America/Argentina/Buenos_Aires";

const formatoFechaNegocio = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA_NEGOCIO,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Fecha civil (YYYY-MM-DD) en America/Argentina/Buenos_Aires, independiente de la zona del runtime. */
export function getHoyFechaString(): string {
  return formatoFechaNegocio.format(new Date());
}

export function getMananaFechaString(): string {
  const [y = 0, m = 1, d = 1] = getHoyFechaString().split("-").map(Number);
  // Aritmética de calendario en UTC puro: no depende de la zona ni de DST.
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export function esFechaPosteriorAHoy(fechaStr: string, hoyStr?: string): boolean {
  if (!fechaStr) return false;
  const hoy = hoyStr ?? getHoyFechaString();
  return fechaStr > hoy;
}

export function validarVigenciaFutura(
  fechaStr: string,
  hoyStr?: string
): { valida: boolean; error?: string } {
  if (!fechaStr) {
    return { valida: false, error: "La fecha de vigencia es obligatoria." };
  }
  if (!esFechaPosteriorAHoy(fechaStr, hoyStr)) {
    return {
      valida: false,
      error: "La fecha de vigencia debe ser posterior a hoy (fecha futura).",
    };
  }
  return { valida: true };
}

export function formatearDuracionPlan(duracionMeses: number): string {
  switch (duracionMeses) {
    case 1:
      return "Mensual (1 mes)";
    case 3:
      return "Trimestral (3 meses)";
    case 6:
      return "Semestral (6 meses)";
    case 12:
      return "Anual (12 meses)";
    default:
      return `${duracionMeses} meses`;
  }
}

export function formatearActividadPlan(actividad?: ActividadPlanOpcion): string {
  switch (actividad) {
    case "FUNCIONAL":
      return "Funcional";
    case "BOXEO":
      return "Boxeo";
    case "RUTINAS":
      return "Rutinas Online";
    case "FUNCIONAL_BOXEO":
      return "Funcional + Boxeo";
    default:
      return "General";
  }
}

export function formatearNombreCortoPlan(nombre: string): string {
  if (/corpo/i.test(nombre)) return "CORPO";
  if (/pase\s*libre/i.test(nombre)) return "Pase Libre";
  if (/funcional\s*2x/i.test(nombre)) return "Funcional 2x";
  if (/funcional/i.test(nombre)) return "Funcional";
  if (/boxeo/i.test(nombre)) return "Boxeo";
  if (/rutina/i.test(nombre)) return "Rutinas";
  return nombre.length > 14 ? nombre.slice(0, 13) + "…" : nombre;
}

export interface BadgePlanInfo {
  label: string;
  tooltip: string;
  className: string;
  esGratis: boolean;
}

export function derivarBadgePlan(params: {
  nombrePlan: string;
  precio: number;
  esVigente: boolean;
  esAlDia?: boolean;
}): BadgePlanInfo {
  const { nombrePlan, precio, esVigente, esAlDia = true } = params;
  const nombreCorto = formatearNombreCortoPlan(nombrePlan);

  if (precio === 0) {
    return {
      label: `${nombreCorto}: $0`,
      tooltip: `${nombrePlan} (Convenio $0)`,
      className: "border-neutral-soft-border bg-neutral-soft text-neutral-soft-foreground",
      esGratis: true,
    };
  }

  if (esVigente && esAlDia) {
    return {
      label: `${nombreCorto}: Al día`,
      tooltip: `${nombrePlan} (Cuota al día)`,
      className: "border-success-soft-border bg-success-soft text-success-soft-foreground",
      esGratis: false,
    };
  }

  return {
    label: `${nombreCorto}: Vencida`,
    tooltip: `${nombrePlan} (Cuota vencida / pendiente)`,
    className: "border-danger-soft-border bg-danger-soft text-danger-soft-foreground",
    esGratis: false,
  };
}

/**
 * GOZS-1584: plan sugerido en el alta para UNA actividad (no hay combos: una suscripción por actividad).
 * - Rutinas: el plan de rutinas activo más barato.
 * - Nx por semana: el plan de la actividad con la frecuencia exacta o, si no existe, el inmediato
 *   superior (x2 → x2; x3 → x4). Si no hay ninguno mayor, el pase libre de la actividad.
 * - Pase libre: el pase libre de la actividad (plan sin límite semanal).
 * Ante empate se prefiere el plan mensual y después el más barato. Sin coincidencias: `null`
 * (el arancel queda vacío y editable).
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
