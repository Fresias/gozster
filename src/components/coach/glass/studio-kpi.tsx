"use client";

import * as React from "react";
import { KpiCard } from "@/components/ui/kpi-card";
import { useModuloVidrio } from "./contexto";
import type { StudioKpiProps } from "./tipos";

/**
 * Indicador de Studio. Con el vidrio apagado es `KpiCard`. Con el vidrio prendido es un `GlassCard`
 * teñido: de superficie, o de tinta si es el `destacado` de la fila (uno solo por fila).
 */
export function StudioKpi({ destacado, children, ...props }: StudioKpiProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <KpiCard {...props} />;
  return (
    <vidrio.KpiVidrio destacado={destacado} {...props}>
      {children}
    </vidrio.KpiVidrio>
  );
}
