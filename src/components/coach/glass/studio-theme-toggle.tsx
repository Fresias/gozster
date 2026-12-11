"use client";

import * as React from "react";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useModuloVidrio } from "./contexto";
import type { StudioThemeToggleProps } from "./tipos";

/** Cambio de tema de Studio: `ThemeToggle` con el vidrio apagado; el mismo botón, en vidrio, prendido. */
export function StudioThemeToggle(props: StudioThemeToggleProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <ThemeToggle {...props} />;
  return <vidrio.TemaVidrio {...props} />;
}
