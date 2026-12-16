/**
 * Último valor leído por clave, con la hora de la lectura. Sirve para que una sección de Studio
 * muestre al volver lo que ya tenía y no repita la consulta si la hizo hace instantes.
 *
 * Vive en la memoria de la pestaña: no se persiste, y al cerrar sesión la página se recarga entera.
 * La clave lleva el id del usuario; sin clave no se guarda ni se lee nada.
 */
export interface CacheFresca<T> {
  leer(clave: string | null | undefined): T | null;
  /** Milisegundos de frescura que le quedan a la clave; 0 si no hay valor o ya venció. */
  faltaParaVencer(clave: string | null | undefined, ahora?: number): number;
  guardar(clave: string | null | undefined, valor: T, ahora?: number): void;
  /** Descarta todo: lo llama quien cambia el dato de origen. */
  vaciar(): void;
}

export function crearCacheFresca<T>(frescuraMs: number): CacheFresca<T> {
  const entradas = new Map<string, { valor: T; leidoEn: number }>();
  return {
    leer: (clave) => (clave ? entradas.get(clave)?.valor ?? null : null),
    faltaParaVencer: (clave, ahora = Date.now()) => {
      const entrada = clave ? entradas.get(clave) : undefined;
      if (!entrada) return 0;
      const edad = ahora - entrada.leidoEn;
      // Un reloj que retrocede (edad negativa) no alarga la frescura: se vuelve a pedir.
      return edad >= 0 && edad < frescuraMs ? frescuraMs - edad : 0;
    },
    guardar: (clave, valor, ahora = Date.now()) => {
      if (clave) entradas.set(clave, { valor, leidoEn: ahora });
    },
    vaciar: () => entradas.clear(),
  };
}

/**
 * GOZS-1559 (ADR-007 T10a): ventana de frescura de las secciones de Studio que lee el navegador
 * (Inicio, Cobros, Auditoría). Volver a una pestaña dentro de esta ventana no repite sus lecturas.
 */
export const SECCION_STUDIO_FRESCURA_MS = 30_000;
