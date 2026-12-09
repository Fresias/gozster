import type { EstadoPagoInfo } from "@/lib/alumno-ficha";

/**
 * Estado comercial del alumno en Coach Studio (GOZS-1102 · B-N2).
 * "Pago pendiente" es deuda real: cuota PENDIENTE o VENCIDA. Un alumno sin plan
 * (SIN_CONTRATACION) o en pausa no debe nada y no entra en ese filtro.
 */
type FilaEstadoAlumno = { estado: string | null } | null | undefined;

export function tieneDeudaReal(fila: FilaEstadoAlumno): boolean {
  return fila?.estado === "PENDIENTE" || fila?.estado === "VENCIDA";
}

export interface BadgeEstadoPago {
  etiqueta: string;
  variante: "success" | "warning" | "destructive" | "secondary" | "outline";
}

/**
 * Badge del encabezado de la ficha: misma fuente que la isla Membresía (`derivarEstadoPagoAlumno`),
 * así nunca dice "Al día" mientras la isla muestra la cuota pendiente o vencida.
 */
export function badgeEstadoPagoHeader(params: {
  sinPlan: boolean;
  estadoMembresia: string | null | undefined;
  estadoPago: Pick<EstadoPagoInfo, "pago" | "estado">;
}): BadgeEstadoPago {
  const { sinPlan, estadoMembresia, estadoPago } = params;
  if (sinPlan) return { etiqueta: "Sin plan", variante: "outline" };
  if (estadoMembresia === "INACTIVA") return { etiqueta: "Inactivo", variante: "secondary" };
  if (estadoMembresia === "BAJA") return { etiqueta: "Baja", variante: "destructive" };
  if (estadoPago.pago) return { etiqueta: "Al día", variante: "success" };
  if (estadoPago.estado === "VENCIDO") return { etiqueta: "Cuota vencida", variante: "destructive" };
  return { etiqueta: "Pago pendiente", variante: "warning" };
}
