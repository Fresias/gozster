// Tipos de scripts/limpiar-ejercicios-propios.mjs (allowJs está desactivado).

export interface Reemplazo {
  propio: string;
  catalogo: string;
}

export const RUTA_SQL_LIMPIAR: string;

export function parsearReemplazos(texto: string): Reemplazo[];
export function armarCorrida(reemplazos: Reemplazo[], sqlLimpiar: string, aplicar: boolean): string;
