import * as React from "react";
import type { IdSeccionStudio } from "@/lib/secciones-studio";

/**
 * GOZS-1740: el resumen de una línea que va debajo del título en la cabecera móvil del Studio
 * («21–27 dic · 6 clases», «7 activos · 1 inactivo · 0 bajas»). Lo publica cada sección y lo lee el
 * armazón; así en el celular no hace falta repetir el H1 y el subtítulo dentro de la página.
 */
const resumenes = new Map<IdSeccionStudio, string>();
const oyentes = new Set<() => void>();

function avisar() {
  for (const oyente of oyentes) oyente();
}

export function publicarResumenSeccion(seccion: IdSeccionStudio, texto: string | null) {
  const previo = resumenes.get(seccion) ?? null;
  if (previo === texto) return;
  if (texto) resumenes.set(seccion, texto);
  else resumenes.delete(seccion);
  avisar();
}

function suscribir(oyente: () => void) {
  oyentes.add(oyente);
  return () => oyentes.delete(oyente);
}

/** Resumen vigente de la sección (o `null`). En el servidor no hay resumen. */
export function useResumenSeccion(seccion: IdSeccionStudio | undefined): string | null {
  return React.useSyncExternalStore(
    suscribir,
    () => (seccion ? (resumenes.get(seccion) ?? null) : null),
    () => null,
  );
}

/**
 * GOZS-1742: una sección puede reemplazar el título de la cabecera móvil (Inicio pone el dinero cobrado
 * del mes en lugar de «Inicio»), con una barra fina de avance (0–1) y una acción al tocarlo.
 */
export interface TituloCabeceraMovil {
  titulo: string;
  /** Nombre accesible del botón del título («Cobrado en diciembre: $3,4 M. Ver detalle»). */
  etiqueta: string;
  avance?: number | null;
  onTocar?: () => void;
}

const titulos = new Map<IdSeccionStudio, TituloCabeceraMovil>();

export function publicarTituloSeccion(seccion: IdSeccionStudio, titulo: TituloCabeceraMovil | null) {
  if ((titulos.get(seccion) ?? null) === titulo) return;
  if (titulo) titulos.set(seccion, titulo);
  else titulos.delete(seccion);
  avisar();
}

/** Título publicado por la sección (o `null`: va el nombre de la sección). */
export function useTituloSeccion(seccion: IdSeccionStudio | undefined): TituloCabeceraMovil | null {
  return React.useSyncExternalStore(
    suscribir,
    () => (seccion ? (titulos.get(seccion) ?? null) : null),
    () => null,
  );
}

/** Publica el título mientras la sección está montada; `titulo` debe ser estable (memo). */
export function usePublicarTituloSeccion(seccion: IdSeccionStudio, titulo: TituloCabeceraMovil | null) {
  React.useEffect(() => {
    publicarTituloSeccion(seccion, titulo);
  }, [seccion, titulo]);
  React.useEffect(() => () => publicarTituloSeccion(seccion, null), [seccion]);
}

/** Publica el resumen mientras la sección está montada y lo retira al desmontarse. */
export function usePublicarResumenSeccion(seccion: IdSeccionStudio, texto: string | null) {
  React.useEffect(() => {
    publicarResumenSeccion(seccion, texto);
  }, [seccion, texto]);
  React.useEffect(() => () => publicarResumenSeccion(seccion, null), [seccion]);
}
