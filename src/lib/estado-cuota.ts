/**
 * Vocabulario único de la cuota en Coach Studio: un rótulo y un tono por estado. No decide el estado (eso lo
 * hacen `estado-cuota-directorio.ts`, `alumno-ficha.ts` y el store de Cobros): solo dice cómo se escribe.
 */
export type EstadoCuota =
  | "AL_DIA"
  | "PAGADA"
  | "POR_VENCER"
  | "VENCIDA"
  | "EN_PAUSA"
  | "SIN_PLAN"
  | "INACTIVA"
  | "BAJA";

export type TonoCuota = "success" | "warning" | "destructive" | "neutral";

export const CUOTA: Readonly<Record<EstadoCuota, { rotulo: string; tono: TonoCuota }>> = {
  AL_DIA: { rotulo: "Al día", tono: "success" },
  PAGADA: { rotulo: "Pagada", tono: "success" },
  POR_VENCER: { rotulo: "Por vencer", tono: "warning" },
  VENCIDA: { rotulo: "Vencida", tono: "destructive" },
  EN_PAUSA: { rotulo: "En pausa", tono: "neutral" },
  SIN_PLAN: { rotulo: "Sin plan", tono: "neutral" },
  INACTIVA: { rotulo: "Inactiva", tono: "neutral" },
  BAJA: { rotulo: "De baja", tono: "neutral" },
};

/**
 * Estados de cada fuente (cobro, contratación, perfil, vista del directorio) llevados a los de `CUOTA`.
 * `PENDIENTE` es una cuota sin pagar que todavía no venció, o sea «Por vencer».
 */
const DE_FUENTE: Readonly<Record<string, EstadoCuota>> = {
  AL_DIA: "AL_DIA",
  VIGENTE: "AL_DIA",
  ACTIVA: "AL_DIA",
  PAGADO: "PAGADA",
  PAGADA: "PAGADA",
  PENDIENTE: "POR_VENCER",
  POR_VENCER: "POR_VENCER",
  PENDIENTE_RENOVACION: "POR_VENCER",
  VENCIDO: "VENCIDA",
  VENCIDA: "VENCIDA",
  MOROSO: "VENCIDA",
  EN_PAUSA: "EN_PAUSA",
  SIN_PLAN: "SIN_PLAN",
  SIN_CONTRATACION: "SIN_PLAN",
  INACTIVA: "INACTIVA",
  BAJA: "BAJA",
};

/** Un estado que nadie conoce se lee «Sin plan»: nunca se muestra el código crudo. */
export function estadoCuotaDe(fuente: string | null | undefined): EstadoCuota {
  return DE_FUENTE[(fuente ?? "").toUpperCase()] ?? "SIN_PLAN";
}

/** Estado de una cuota puntual (fila de Cobros o del historial). */
export function estadoDeCobro(pagada: boolean, vencida: boolean): EstadoCuota {
  return pagada ? "PAGADA" : vencida ? "VENCIDA" : "POR_VENCER";
}
