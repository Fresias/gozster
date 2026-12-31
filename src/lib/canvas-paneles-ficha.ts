/**
 * Paneles del lienzo de la ficha del alumno: reconciliar un layout guardado con la lista vigente.
 *
 * El layout se guarda por coach (`canvas_layout_entrenador`, con caché en `localStorage`) como dos listas de ids.
 * Quien lo guardó antes de que existiera un panel no lo tiene en ninguna de las dos, y la ficha dibuja solo lo
 * que está en las listas: sin reconciliar, a quien ya personalizó su ficha un panel nuevo no le aparece nunca.
 */
export interface ColumnasCanvas {
  left: string[];
  right: string[];
}

/**
 * Suma al layout guardado los paneles de `porDefecto` que no están en ninguna de sus columnas. Cada uno entra
 * en su columna y en su lugar por defecto (el mismo índice, o al final si la columna quedó más corta).
 *
 * - Lo que el coach eligió no se toca: ningún panel suyo cambia de columna ni de orden relativo.
 * - Un id que este cliente no conoce (lo guardó una versión más nueva) se conserva donde está: al guardar,
 *   nadie pierde nada.
 * - Un panel oculto sigue en su columna (lo oculta el mapa `visible`), así que no vuelve a entrar.
 * - No cambia la forma de lo guardado (sigue siendo `version: 2`): un cliente viejo lo lee igual.
 */
export function reconciliarColumnas(guardado: ColumnasCanvas, porDefecto: ColumnasCanvas): ColumnasCanvas {
  const presentes = new Set([...guardado.left, ...guardado.right]);
  const salida: ColumnasCanvas = { left: [...guardado.left], right: [...guardado.right] };
  for (const lado of ["left", "right"] as const) {
    porDefecto[lado].forEach((id, lugar) => {
      if (presentes.has(id)) return;
      presentes.add(id);
      salida[lado].splice(Math.min(lugar, salida[lado].length), 0, id);
    });
  }
  return salida;
}
