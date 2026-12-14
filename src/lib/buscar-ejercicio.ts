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

/**
 * Qué tan bien coincide el nombre con la búsqueda (sin mayúsculas ni tildes):
 * 0 exacto, 1 empieza con, 2 contiene, 3 coincide por otro campo (alias, código, músculo…).
 */
export function nivelCoincidenciaNombre(nombre: string, busqueda: string): 0 | 1 | 2 | 3 {
  const q = normalizarBusqueda(busqueda);
  const n = normalizarBusqueda(nombre);
  if (!q) return 3;
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (n.includes(q)) return 2;
  return 3;
}

/**
 * Ordena los resultados de una búsqueda: nombre exacto, después "empieza con",
 * después "contiene" y al final el resto. Dentro de cada nivel conserva el orden recibido.
 * Búsqueda vacía => mismo orden.
 */
export function ordenarPorRelevanciaBusqueda<T extends { nombre: string }>(
  ejercicios: readonly T[],
  busqueda: string
): T[] {
  if (!normalizarBusqueda(busqueda)) return [...ejercicios];
  return ejercicios
    .map((ej, i) => ({ ej, i, nivel: nivelCoincidenciaNombre(ej.nombre, busqueda) }))
    .sort((a, b) => a.nivel - b.nivel || a.i - b.i)
    .map((x) => x.ej);
}
