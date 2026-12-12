import * as React from "react";
import type { LabelActividadItem } from "@/lib/alumno-actividades";

export interface ActivityLabelsProps {
  labels: LabelActividadItem[];
  className?: string;
}

const CLASE_TECLA =
  "s-chip s-chip--tecla inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border bg-transparent px-1 font-mono text-xs font-semibold leading-none text-foreground";

const LEYENDA: ReadonlyArray<{ codigo: string; texto: string }> = [
  { codigo: "B", texto: "Boxeo" },
  { codigo: "F", texto: "Funcional" },
  { codigo: "P", texto: "Rutina asignada" },
];

/** Leyenda visible de las letras B/F/P (GOZS-1282): el `title` de cada letra solo aparece con el mouse. */
export function ActivityLabelsLegend({ className }: { className?: string }): React.JSX.Element {
  return (
    <p
      className={`m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground ${className ?? ""}`.trim()}
      data-testid="activity-labels-leyenda"
    >
      {LEYENDA.map((item) => (
        <span key={item.codigo} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className={CLASE_TECLA} aria-hidden="true">
            {item.codigo}
          </span>
          {item.texto}
        </span>
      ))}
    </p>
  );
}

/**
 * Labels monocromáticos neutros sin color (B = Boxeo, F = Funcional, P = Plan/Rutina).
 */
export function ActivityLabels({ labels, className }: ActivityLabelsProps): React.JSX.Element | null {
  if (!labels || labels.length === 0) return null;

  return (
    <span
      className={`inline-flex items-center gap-1 shrink-0 ${className ?? ""}`.trim()}
      data-testid="activity-labels"
    >
      {labels.map((item) => (
        <span
          key={item.codigo}
          title={item.titulo}
          aria-label={item.titulo}
          data-testid={`activity-label-${item.codigo}`}
          className={CLASE_TECLA}
        >
          {item.codigo}
        </span>
      ))}
    </span>
  );
}
