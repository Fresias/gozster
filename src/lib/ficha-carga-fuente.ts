/*
 * Estado de una fuente de la ficha y sus tres pasos (pedir, llegar, fallar). Es la parte de
 * `src/lib/ficha-carga.ts` que leen el store y el Inicio: está aparte para que el JS inicial de /studio no
 * cargue lo que solo usa la ficha (ADR-007). `ficha-carga.ts` lo reexporta.
 */

export interface EstadoFuente {
  fase: "cargando" | "listo" | "error";
  /** Alguna lectura de esta fuente ya llegó bien: desde entonces se ve lo que había mientras se relee. */
  llego: boolean;
  /** La última lectura falló con 42501: reintentar no sirve (sigue valiendo mientras se vuelve a leer). */
  sinAcceso: boolean;
  /** Se está releyendo después de una falla: el aviso sigue a la vista, con «Reintentando…». */
  reintentando: boolean;
}

/** Todavía no llegó nada (ni se pidió, o se está pidiendo por primera vez). */
export const FUENTE_PENDIENTE: EstadoFuente = Object.freeze({
  fase: "cargando",
  llego: false,
  sinAcceso: false,
  reintentando: false,
});

/** Se vuelve a pedir: lo que había llegado sigue contando; después de una falla, es un reintento. */
export function alPedir(previo?: EstadoFuente | null): EstadoFuente {
  const reintentando = previo ? previo.fase === "error" || previo.reintentando : false;
  return {
    fase: "cargando",
    llego: previo?.llego ?? false,
    // Mientras se reintenta vale lo último que se supo: «sin acceso» no pasa por «no pudimos» en el medio.
    sinAcceso: reintentando && previo?.sinAcceso === true,
    reintentando,
  };
}

export function alLlegar(): EstadoFuente {
  return { fase: "listo", llego: true, sinAcceso: false, reintentando: false };
}

export function alFallar(previo?: EstadoFuente | null, sinAcceso = false): EstadoFuente {
  return { fase: "error", llego: previo?.llego ?? false, sinAcceso, reintentando: false };
}
