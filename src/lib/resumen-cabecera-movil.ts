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

/** Publica el resumen mientras la sección está montada y lo retira al desmontarse. */
export function usePublicarResumenSeccion(seccion: IdSeccionStudio, texto: string | null) {
  React.useEffect(() => {
    publicarResumenSeccion(seccion, texto);
  }, [seccion, texto]);
  React.useEffect(() => () => publicarResumenSeccion(seccion, null), [seccion]);
}
