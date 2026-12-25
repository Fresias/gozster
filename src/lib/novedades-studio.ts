/**
 * Novedades de Coach Studio (GOZS-1699): changelog estático y versionado en el código.
 *
 * Para publicar una novedad, agregala ARRIBA de la lista con un `id` nuevo y único:
 * el ícono del encabezado vuelve a mostrar el indicador hasta que el entrenador la vea.
 * Athlete no usa esto (solo tiene el aviso de versión nueva, GOZS-1593).
 */
export type NovedadStudio = {
  /** Identificador estable: nunca se reutiliza ni se cambia una vez publicado. */
  id: string;
  /** Fecha de publicación, `YYYY-MM-DD`. */
  fecha: string;
  titulo: string;
  detalle: string;
};

/** De la más reciente a la más vieja. */
export const NOVEDADES_STUDIO: readonly NovedadStudio[] = [
  {
    id: "2026-12-18-membresia-por-actividad",
    fecha: "2026-12-18",
    titulo: "Membresía por actividad en la ficha",
    detalle: "Cada actividad del alumno muestra su vencimiento y su estado, y podés agregar una actividad desde la ficha.",
  },
  {
    id: "2026-12-18-ranking-movil",
    fecha: "2026-12-18",
    titulo: "Ranking en el celular",
    detalle: "El ranking tiene versión móvil y los alumnos se inscriben solos cuando registran un récord.",
  },
  {
    id: "2026-12-18-clases-fijas-agenda",
    fecha: "2026-12-18",
    titulo: "Clases fijas desde la Agenda",
    detalle: "Al dar de alta un alumno, sus clases fijas aparecen en la Agenda sin cargarlas de nuevo.",
  },
  {
    id: "2026-12-18-canvas-ficha",
    fecha: "2026-12-18",
    titulo: "La ficha recuerda tu orden",
    detalle: "El orden de los bloques de la ficha se guarda en tu cuenta y te sigue en cualquier dispositivo.",
  },
  {
    id: "2026-12-14-gestion-alumnos",
    fecha: "2026-12-14",
    titulo: "Gestión de alumnos",
    detalle: "Filtros, alumnos inactivos y bajas en un solo lugar, desde el botón Alumnos.",
  },
];

/** Clave del último id visto. Guarda solo un id del changelog: no hay datos del entrenador ni de alumnos. */
export const CLAVE_NOVEDADES_VISTAS = "gozster-novedades-studio-vista";

/**
 * Cuántas novedades quedan sin leer, dada la última vista (`null` = nunca abrió el pop-up).
 * Si la última vista ya no está en la lista, se toman todas como nuevas.
 */
export function contarNovedadesSinLeer(
  ultimaVista: string | null,
  novedades: readonly NovedadStudio[] = NOVEDADES_STUDIO,
): number {
  if (!ultimaVista) return novedades.length;
  const indice = novedades.findIndex((n) => n.id === ultimaVista);
  return indice === -1 ? novedades.length : indice;
}

export function leerNovedadVista(): string | null {
  try {
    return globalThis.localStorage?.getItem(CLAVE_NOVEDADES_VISTAS) ?? null;
  } catch {
    return null; // almacenamiento bloqueado (modo privado): se muestran como nuevas
  }
}

/** Marca como leídas todas las novedades publicadas. Devuelve el id guardado. */
export function marcarNovedadesVistas(novedades: readonly NovedadStudio[] = NOVEDADES_STUDIO): string | null {
  const ultima = novedades[0]?.id ?? null;
  if (!ultima) return null;
  try {
    globalThis.localStorage?.setItem(CLAVE_NOVEDADES_VISTAS, ultima);
  } catch {
    // sin almacenamiento: el indicador se apaga en esta sesión igual
  }
  return ultima;
}
