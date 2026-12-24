export const DESTINO: string;
export const CABECERA: string;
export const EN_USO: readonly string[];
export const PARCHES: readonly { archivo: string; motivo: string; cambios: readonly (readonly [string, string])[] }[];
export function aplicarParches(rel: string, texto: string): string;
export function quitarParches(rel: string, texto: string): string;
