import type { PlanMembresia } from "@/types/database.types";

export type ActividadPlanOpcion = "FUNCIONAL" | "BOXEO" | "RUTINAS" | "FUNCIONAL_BOXEO";

export interface PlanMembresiaConVigencia extends PlanMembresia {
  actividad_tipo?: ActividadPlanOpcion;
  vigente_desde?: string;
  /**
   * Precio cargado en esta sesión que rige más adelante (GOZS-1724 B-1). `precio` sigue siendo el de hoy hasta
   * esa fecha: el plan no muestra ni cobra el precio futuro antes de tiempo.
   */
  precio_programado?: { precio: number; vigente_desde: string };
}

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
      tooltip: `${nombrePlan} (convenio $0)`,
      className: "border-neutral-soft-border bg-neutral-soft text-neutral-soft-foreground",
      esGratis: true,
    };
  }

  if (esVigente && esAlDia) {
    return {
      label: `${nombreCorto}: Al día`,
      tooltip: `${nombrePlan} (cuota al día)`,
      className: "border-success-soft-border bg-success-soft text-success-soft-foreground",
      esGratis: false,
    };
  }

  return {
    label: `${nombreCorto}: Vencida`,
    tooltip: `${nombrePlan} (cuota sin pagar)`,
    className: "border-danger-soft-border bg-danger-soft text-danger-soft-foreground",
    esGratis: false,
  };
}
