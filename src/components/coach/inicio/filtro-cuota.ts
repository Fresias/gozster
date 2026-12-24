import type { PagoGestion } from "@/lib/gestion-alumnos";

/** Filtro de cuota del directorio. «Por vencer» (`PENDIENTE`) y «Vencida» van por separado, como en Alumnos. */
export type FiltroCuotaInicio = "ALL" | "ACTIVA" | "PENDIENTE" | "VENCIDA" | "NUEVOS";

/** Filtro equivalente en Alumnos («Ver todos los alumnos»). «Nuevos» no tiene uno. */
export const PAGO_GESTION: Partial<Record<FiltroCuotaInicio, PagoGestion>> = {
  ACTIVA: "al_dia",
  PENDIENTE: "pendiente",
  VENCIDA: "debe",
};

/** Filas del directorio en Inicio: el resto está en Alumnos. GOZS-1571: pocas filas montadas, vuelta rápida desde Cobros. */
export const FILAS_INICIO = 8;
