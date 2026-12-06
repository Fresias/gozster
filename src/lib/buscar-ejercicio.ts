/** Normaliza para comparar: sin tildes, minúsculas, espacios colapsados. */
export function normalizarBusqueda(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Un ejercicio coincide si CADA palabra de la búsqueda aparece (como prefijo/parcial)
 * en el nombre o en alguno de sus músculos. Búsqueda vacía => coincide todo.
 * Sin coincidencias reales devuelve false (no se devuelve todo el catálogo).
 */
export function coincideBusquedaEjercicio(
  ej: { nombre: string; musculos_principales?: string[] | null },
  busqueda: string
): boolean {
  const palabras = normalizarBusqueda(busqueda).split(" ").filter(Boolean);
  if (palabras.length === 0) return true;
  const texto = normalizarBusqueda(
    [ej.nombre, ...(ej.musculos_principales ?? [])].join(" ")
  );
  return palabras.every((p) => texto.includes(p));
}
