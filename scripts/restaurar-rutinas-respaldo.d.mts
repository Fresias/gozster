// Tipos de scripts/restaurar-rutinas-respaldo.mjs (allowJs está desactivado).

export type FilaCopy = Record<string, string | null>;

export interface Extraccion {
  filas: Record<string, FilaCopy[]>;
  historial: Record<string, number>;
  sesionesPorAlumno: Record<string, number>;
}

export const RUTA_SQL_RESTAURAR: string;
export const TABLAS_FILAS: Record<string, string[] | null>;
export const TABLAS_HISTORIAL: string[];

export function decodificarCampoCopy(raw: string): string | null;
export function extraerDelDump(lineas: AsyncIterable<string> | Iterable<string>): Promise<Extraccion>;
export function armarCarga(extraccion: Extraccion, entrenadores?: string[], rutinas?: string[]): string;
export function armarCorrida(carga: string, sqlRestaurar: string, aplicar: boolean): string;
export function refDeUrl(url: string): string | null;
export function entornoPg(url: string): Record<string, string>;
