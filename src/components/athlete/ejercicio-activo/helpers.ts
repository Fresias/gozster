// Helpers puros de Ejercicio activo — partido de ejercicio-activo.tsx (GOZS-1128).

import { formatRangoSegundos, leerRangoSegundos } from "@/lib/rango-segundos";

export const fmtAr = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
export const PASOS_RPE = [6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10];
export const RPE_TICKS = [6, 7, 8, 9, 10] as const;
export const BARRAS = [
  { id: "olimpica", label: "Olímpica", kg: 20 },
  { id: "semi", label: "Semi", kg: 15 },
  { id: "ez", label: "EZ", kg: 10 },
  { id: "otra", label: "Otra", kg: null as number | null },
];
export const DISCOS = [25, 20, 15, 10, 5, 2.5, 1.25];

/** Parsea un peso ingresado manualmente aceptando punto o coma como separador decimal. */
export function parsearPesoDecimal(raw: string): number {
  const v = parseFloat(raw.trim().replace(",", "."));
  return Number.isFinite(v) && v >= 0 ? v : 0;
}

/** Parsea repeticiones o segundos ingresados manualmente como entero >= 1; devuelve null si es vacío, 0 o inválido (GOZS-1105). */
export function parsearRepsEntero(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const v = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(v) && v >= 1 ? v : null;
}

/** Un draft de reps explícitamente editado es inválido si no representa un entero >= 1 (vacío, "0" o no numérico). */
export function draftRepsInvalido(draft: string | null | undefined): boolean {
  if (draft === null || draft === undefined) return false;
  return parsearRepsEntero(draft) === null;
}


/** Id del texto que explica por qué «Registrar vuelta» está deshabilitado (GOZS-1382 C3). */
export const SS_CAMPOS_ERROR_ID = "ss-campos-error";
/** Id del aviso de RPE obligatorio; la celda «RPE reg» pendiente lo referencia (GOZS-1579). */
export const RPE_OBLIGATORIO_ERROR_ID = "rpe-obligatorio-error";

/** Un campo de peso/reps borrado por el atleta (draft "") bloquea el registro (GOZS-1096 B3). */
export function campoVacio(draft: string | null | undefined): boolean {
  return draft !== null && draft !== undefined && draft.trim() === "";
}

/** Ventana del candado de registro: absorbe el doble click/tap sin registrar 2 series (GOZS-1096 B3). */
export const VENTANA_CANDADO_REGISTRO_MS = 600;

/**
 * Duración del estado visual de serie guardada (GOZS-1105). Igual a la ventana del candado (GOZS-1285):
 * si el rótulo «Registrar serie N» vuelve antes de que venza el candado, ese toque se pierde sin aviso.
 */
export const DURACION_FEEDBACK_SERIE_MS = VENTANA_CANDADO_REGISTRO_MS;

/**
 * Candado atómico de registro: la primera acción corre y las siguientes dentro de la ventana se descartan.
 * Síncrono (sin timers): React re-renderiza entre los 2 clicks de un doble click, así que un flag de estado no alcanza.
 */
export function crearCandadoRegistro(ventanaMs = VENTANA_CANDADO_REGISTRO_MS, ahora: () => number = Date.now) {
  let bloqueadoHasta = -Infinity;
  return (accion: () => void): boolean => {
    const t = ahora();
    if (t < bloqueadoHasta) return false;
    bloqueadoHasta = t + ventanaMs;
    accion();
    return true;
  };
}

/** Descanso real de la ronda de Superserie: el constructor lo guarda en el último ejercicio del grupo (GOZS-1103). */
export function resolverDescansoRondaSuperserie(
  ssEjercicios: ReadonlyArray<{ descanso_segundos?: number | null }>,
  fallback: number,
): number {
  return ssEjercicios[ssEjercicios.length - 1]?.descanso_segundos ?? fallback;
}

/** Discos por lado para una carga total y el peso de la barra (D-21). */
export function discosPorLado(totalKg: number, barraKg: number): { perSide: number; discos: number[]; resto: number } {
  const perSide = (totalKg - barraKg) / 2;
  if (perSide < 0) return { perSide, discos: [], resto: 0 };
  let r = perSide;
  const discos: number[] = [];
  for (const p of DISCOS) {
    while (r >= p - 1e-9) {
      discos.push(p);
      r = Math.round((r - p) * 100) / 100;
    }
  }
  return { perSide, discos, resto: r };
}

export function mmss(total: number): string {
  const t = Math.max(0, Math.round(total));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

/**
 * Etiqueta objetivo de la serie (GH #794): muestra siempre la prescripción del coach
 * ("Obj: 8/12", "Obj: 10", "Obj: 10-8-6"), además de tiempo ("OBJ. 45 S") y textos especiales ("OBJ. AL FALLO", "OBJ. DROP-SET").
 */
export function formatearObjetivoSerie(params: {
  repeticionesObjetivo?: string | null;
  esTiempo: boolean;
  tiempoSegundos: number;
  esUnilateral: boolean;
}): string {
  const texto = (params.repeticionesObjetivo ?? "").trim();
  if (!texto) return "";
  if (params.esTiempo) {
    // GOZS-1499: rango "30/45" del coach; el cronómetro arranca en el mínimo (tiempoSegundos)
    const rango = leerRangoSegundos(texto);
    if (Number.isInteger(rango.min) && typeof rango.max === "number" && rango.max > rango.min!) {
      return `OBJ. ${formatRangoSegundos(rango.min!, rango.max)} S`;
    }
    return `OBJ. ${params.tiempoSegundos} S`;
  }
  const esTiempoEnTexto = /(seg|min|''|"\s*$|\bs\b)/i.test(texto);
  if (esTiempoEnTexto || /(fallo|drop)/i.test(texto)) {
    return `OBJ. ${texto}${params.esUnilateral && !/lado/i.test(texto) ? " POR LADO" : ""}`;
  }
  return `Obj: ${texto}${params.esUnilateral && !/lado/i.test(texto) ? " por lado" : ""}`;
}

export function textoRpe(x: number | null): string {
  if (x === null || x === undefined || !Number.isFinite(x)) {
    return "El RPE es el esfuerzo percibido del 1 al 10: 1 es muy suave y 10 es el máximo esfuerzo posible.";
  }
  return `RPE ${fmtAr.format(x)} de 10: ${x >= 9 ? "esfuerzo máximo o casi máximo" : x >= 7 ? "esfuerzo exigente" : x >= 5 ? "esfuerzo moderado" : "esfuerzo suave"}.`;
}
