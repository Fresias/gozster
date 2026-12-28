"use client";

import * as React from "react";
import { seccionesVisibles, type SeccionStudio } from "@/lib/secciones-studio";
import { usePermisosStudio } from "@/store/use-organizacion";

/** GOZS-1769: secciones de Studio filtradas por el rol de organización (barra lateral, riel, «Más»). */
export function useSeccionesVisibles(): readonly SeccionStudio[] {
  const permisos = usePermisosStudio();
  return React.useMemo(() => seccionesVisibles(permisos), [permisos]);
}
