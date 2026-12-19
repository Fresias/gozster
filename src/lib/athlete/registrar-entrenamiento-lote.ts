import type { RegistroSeriePartialUpdateRow, RegistroSerieRow } from "@/lib/athlete/registro-series-mapper";

/**
 * GOZS-1651 (OPT-06): contrato de `registrar_entrenamiento_lote`, la escritura única de un envío de
 * entrenamiento (cabecera de la sesión + series). La usan la cola offline y el cierre de la sesión.
 */

export const RPC_REGISTRAR_ENTRENAMIENTO_LOTE = "registrar_entrenamiento_lote";

/** Cabecera: las claves ausentes no pisan nada en una sesión que ya existe. */
export type SesionLote = { id: string } & Record<string, unknown>;

export interface LoteEntrenamiento {
  sesion: SesionLote;
  series: RegistroSerieRow[];
  series_parciales: RegistroSeriePartialUpdateRow[];
}

export interface SerieRechazadaLote {
  ejercicio_id: string | null;
  numero_serie: number | null;
  codigo: string;
  parcial: boolean;
}

export interface RespuestaLote {
  sesion: Record<string, unknown> | null;
  series: { id: string; ejercicio_id: string; numero_serie: number; updated_at: string }[];
  sin_cambios: number;
  rechazadas: SerieRechazadaLote[];
  dia_descartado: boolean;
}

export type ErrorLote = { code?: string; message?: string };

export type ResultadoLote =
  | { tipo: "ok"; respuesta: RespuestaLote }
  /** La base todavía no tiene la función: se usa el camino de dos `upsert`. */
  | { tipo: "no_desplegada" }
  | { tipo: "error"; error: ErrorLote };

/** Mismo criterio que `CODIGOS_NO_DESPLEGADA` de `sync-alumno.ts`. */
const CODIGOS_NO_DESPLEGADA = new Set(["PGRST202", "42883"]);

/** Errores permanentes del lote entero: reintentar no los arregla (22023 = lote mal formado o > 500 series). */
export const CODIGOS_RECHAZO_LOTE = new Set(["42501", "23514", "23503", "22023"]);

export function clasificarRespuestaLote(
  res: { data?: unknown; error?: ErrorLote | null } | null | undefined,
): ResultadoLote {
  const error = res?.error;
  if (error) {
    return typeof error.code === "string" && CODIGOS_NO_DESPLEGADA.has(error.code)
      ? { tipo: "no_desplegada" }
      : { tipo: "error", error };
  }
  const data = res?.data as Partial<RespuestaLote> | null | undefined;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    // Respuesta sin forma conocida: no se puede confirmar nada, se reintenta.
    return { tipo: "error", error: { message: "respuesta_lote_invalida" } };
  }
  return {
    tipo: "ok",
    respuesta: {
      sesion: (data.sesion as Record<string, unknown> | null | undefined) ?? null,
      series: Array.isArray(data.series) ? data.series : [],
      sin_cambios: typeof data.sin_cambios === "number" ? data.sin_cambios : 0,
      rechazadas: Array.isArray(data.rechazadas) ? data.rechazadas : [],
      dia_descartado: data.dia_descartado === true,
    },
  };
}

/** Clave de una serie dentro del lote; `parcial` distingue registro completo de edición de peso/reps. */
export const claveSerieLote = (ejercicioId: unknown, numeroSerie: unknown, parcial: boolean) =>
  `${parcial ? "p" : "f"}:${String(ejercicioId)}:${String(numeroSerie)}`;
