import * as React from "react";
import type { LabelActividadItem } from "@/lib/alumno-actividades";

export interface ActivityLabelsProps {
  labels: LabelActividadItem[];
  className?: string;
}

/** Modalidades del alumno escritas («Funcional · Boxeo · Rutina online»), sin color. */
export function ActivityLabels({ labels, className }: ActivityLabelsProps): React.JSX.Element | null {
  if (!labels || labels.length === 0) return null;

  return (
    <span className={`text-xs text-muted-foreground ${className ?? ""}`.trim()} data-testid="activity-labels">
      {labels.map((item, i) => (
        <React.Fragment key={item.codigo}>
          {i > 0 && " · "}
          <span className="whitespace-nowrap" data-testid={`activity-label-${item.codigo}`}>
            {item.titulo}
          </span>
        </React.Fragment>
      ))}
    </span>
  );
}
