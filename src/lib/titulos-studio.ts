/**
 * Nombre de cada sección de `/studio`: el mismo en la barra superior y en la pestaña del navegador.
 * Las páginas lo usan en su `metadata`; el armazón, para la barra y para los cambios de sección en el
 * cliente (`navegacion-studio.ts`), que no pasan por el servidor y no actualizan `metadata`.
 */
export const TITULOS_STUDIO = {
  "/studio": "Inicio",
  "/studio/alumnos": "Alumnos",
  "/studio/rutinas": "Rutinas",
  "/studio/ejercicios": "Ejercicios",
  "/studio/agenda": "Agenda",
  "/studio/ranking-funcional": "Ranking",
  "/studio/cobros": "Cobros",
  "/studio/ingresos": "Ingresos",
  "/studio/dashboard": "Métricas",
  "/studio/metricas": "Métricas",
  "/studio/documentacion": "Documentación",
  "/studio/auditoria": "Historial de cambios",
} as const;

export const SUFIJO_PESTANA_STUDIO = "Coach Studio GOZSter";

export const tituloSeccionStudio = (ruta: string | null | undefined): string =>
  (ruta && (TITULOS_STUDIO as Readonly<Record<string, string>>)[ruta]) || "Studio";

/** Título completo de la pestaña: «Cobros | Coach Studio GOZSter». */
export const tituloPestanaStudio = (ruta: string | null | undefined): string =>
  `${tituloSeccionStudio(ruta)} | ${SUFIJO_PESTANA_STUDIO}`;
