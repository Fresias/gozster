"use client";

import * as React from "react";
import { Toaster } from "@/components/ui/toast";
import { useModuloVidrio } from "./contexto";
import type { StudioToasterProps } from "./tipos";

/**
 * Avisos de Studio. Va una sola vez, dentro de `.theme-studio[data-v3]`. Las pantallas siguen
 * lanzando avisos con `toast()` de `@/components/ui/toast`: con el vidrio apagado los dibuja
 * `Toaster`; con el vidrio prendido, `GlassToaster` abajo a la derecha, leyendo el mismo almacén.
 */
export function StudioToaster({ titulo, "data-testid": dataTestId }: StudioToasterProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <Toaster data-testid={dataTestId} />;
  return <vidrio.AvisosVidrio titulo={titulo} data-testid={dataTestId} />;
}
