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
      className: "border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
      esGratis: true,
    };
  }

  if (esVigente && esAlDia) {
    return {
      label: `${nombreCorto}: Al día`,
      tooltip: `${nombrePlan} (Cuota al día)`,
      className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      esGratis: false,
    };
  }

  return {
    label: `${nombreCorto}: Vencida`,
    tooltip: `${nombrePlan} (Cuota vencida / pendiente)`,
    className: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
    esGratis: false,
  };
}
