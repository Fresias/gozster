/**
 * Guardas del registro de serie en la Athlete App (GOZS-1096, B3).
 *
 * - `camposSerieCompletos`: un campo de Peso o Reps vaciado por el atleta ("") bloquea el registro,
 *   para no guardar en silencio el valor precargado de la sesión anterior.
 * - `crearCandadoRegistro`: candado atómico contra el doble click: la primera llamada toma el candado
 *   de forma síncrona y las siguientes se descartan hasta que se libera. Si la acción no registró nada
 *   (devuelve `false`: aviso de serie atípica, primer lado unilateral) se libera enseguida.
 */

/**
 * `null`/`undefined` = el input muestra el valor del store (sin edición en curso).
 * Un texto vacío o solo espacios = el atleta borró el campo.
 */
export function campoSerieVacio(texto: string | null | undefined): boolean {
  return typeof texto === "string" && texto.trim() === "";
}

export function camposSerieCompletos(...textos: Array<string | null | undefined>): boolean {
  return !textos.some(campoSerieVacio);
}

/** Separador decimal argentino: `82,5` y `82.5` valen 82.5. Devuelve null si no es un peso válido. */
export function parsearPesoEditable(raw: string): number | null {
  const limpio = raw.trim().replace(",", ".");
  if (limpio === "" || !/^\d*(\.\d*)?$/.test(limpio) || limpio === ".") return null;
  const v = Number.parseFloat(limpio);
  return Number.isFinite(v) && v >= 0 ? v : null;
}

/** Ventana del candado: cubre un doble click/tap rápido sin frenar el registro normal de la serie siguiente. */
export const VENTANA_CANDADO_REGISTRO_MS = 600;

export interface CandadoRegistro {
  /**
   * Ejecuta `accion` si el candado está libre y lo toma. Devuelve false si se descartó la llamada.
   * Si `accion` devuelve `false` (no registró nada), el candado se libera de inmediato.
   */
  ejecutar: (accion: () => boolean | void) => boolean;
  estaTomado: () => boolean;
  liberar: () => void;
}

export function crearCandadoRegistro(opciones?: {
  ventanaMs?: number;
  programar?: (fn: () => void, ms: number) => unknown;
  alCambiar?: (tomado: boolean) => void;
}): CandadoRegistro {
  const ventanaMs = opciones?.ventanaMs ?? VENTANA_CANDADO_REGISTRO_MS;
  const programar = opciones?.programar ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  let tomado = false;

  const liberar = () => {
    if (!tomado) return;
    tomado = false;
    opciones?.alCambiar?.(false);
  };

  return {
    ejecutar(accion) {
      if (tomado) return false;
      tomado = true;
      opciones?.alCambiar?.(true);
      let registro: boolean | void = true;
      try {
        registro = accion();
      } finally {
        if (registro === false) liberar();
        else programar(liberar, ventanaMs);
      }
      return true;
    },
    estaTomado: () => tomado,
    liberar,
  };
}
