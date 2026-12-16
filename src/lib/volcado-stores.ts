/**
 * Escrituras en los stores que traen lo que ya está en la base (el dataset del layout, una relectura
 * de Cobros) y no un cambio del entrenador. Quien vigila los stores para dar por viejas sus listas
 * (directorio de Inicio, KPIs) lo consulta: una lectura no invalida otra lectura.
 */
let profundidad = 0;

export const volcandoStores = (): boolean => profundidad > 0;

export function comoVolcado(escribir: () => void): void {
  profundidad += 1;
  try {
    escribir();
  } finally {
    profundidad -= 1;
  }
}
