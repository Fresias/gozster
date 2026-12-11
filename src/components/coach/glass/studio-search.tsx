"use client";

import * as React from "react";
import { useModuloVidrio } from "./contexto";
import type { StudioSearchProps } from "./tipos";

/**
 * Buscador en capas de Studio (`GlassSearch`): un campo que busca en varias fuentes a la vez.
 * No tiene equivalente clásico, así que con el vidrio apagado dibuja sus hijos: el buscador de siempre.
 */
export function StudioSearch({ children, ...props }: StudioSearchProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <>{children}</>;
  return <vidrio.BuscadorVidrio {...props} />;
}
