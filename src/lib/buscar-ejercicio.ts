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
 * en el nombre, código, alias de búsqueda, músculos principales o grupos macro.
 * Búsqueda vacía => coincide todo.
 * Sin coincidencias reales devuelve false (no se devuelve todo el catálogo).
 */
export function coincideBusquedaEjercicio(
  ej: {
    nombre: string;
    codigo?: string | null;
    alias_busqueda?: string[] | null;
    musculos_principales?: string[] | null;
    grupo_muscular_macro?: string[] | null;
    familia?: string | null;
  },
  busqueda: string
): boolean {
  const palabras = normalizarBusqueda(busqueda).split(" ").filter(Boolean);
  if (palabras.length === 0) return true;
  const texto = normalizarBusqueda(
    [
      ej.codigo ?? "",
      ej.nombre,
      ...(ej.alias_busqueda ?? []),
      ...(ej.musculos_principales ?? []),
      ...(ej.grupo_muscular_macro ?? []),
      ej.familia ?? "",
    ].join(" ")
  );
  return palabras.every((p) => texto.includes(p));
}
