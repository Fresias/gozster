"use client";

import * as React from "react";
import { KpiCard } from "@/components/ui/kpi-card";
import { useModuloVidrio } from "./contexto";
import type { StudioKpiProps } from "./tipos";

/**
 * El indicador de Studio, el único: las pantallas no arman otro ni usan `KpiCard` directo. Con el vidrio apagado es `KpiCard`. Con el vidrio prendido es un `GlassCard`
 * teñido: de superficie, o de tinta si es el `destacado` de la fila (uno solo por fila).
 */
export function StudioKpi({ destacado, ...props }: StudioKpiProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <KpiCard {...props} />;
  return <vidrio.KpiVidrio destacado={destacado} {...props} />;
}
