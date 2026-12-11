"use client";

import * as React from "react";
import { useModuloVidrio } from "./contexto";
import type { StudioRailProps } from "./tipos";

/**
 * Riel de navegación de Studio: íconos que muestran su nombre al señalarlos. No tiene equivalente
 * clásico, así que con el vidrio apagado dibuja sus hijos: la barra lateral de siempre.
 */
export function StudioRail({ children, ...props }: StudioRailProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <>{children}</>;
  return <vidrio.RielVidrio {...props} />;
}
