import * as React from "react";
import { StatusBadge, type StatusBadgeProps } from "@/components/ui/status-badge";
import { CUOTA, type EstadoCuota } from "@/lib/estado-cuota";

export interface CuotaBadgeProps extends Omit<StatusBadgeProps, "children" | "variant"> {
  estado: EstadoCuota;
}

/** Ficha de estado de la cuota: el rótulo y el tono salen siempre de `CUOTA`. */
export function CuotaBadge({ estado, size = "sm", ...props }: CuotaBadgeProps) {
  const { rotulo, tono } = CUOTA[estado];
  return (
    <StatusBadge variant={tono} size={size} {...props}>
      {rotulo}
    </StatusBadge>
  );
}
