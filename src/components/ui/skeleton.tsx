import * as React from "react";
import { cn } from "@/lib/utils";

export type SkeletonShape = "block" | "text" | "title" | "metric" | "circle" | "button";

export interface SkeletonProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Studio v3 (K15): forma del hueco. `block` toma el tamaño de `className`. */
  shape?: SkeletonShape;
}

const v3Shape: Record<SkeletonShape, string> = {
  block: "",
  text: "s-esq--texto",
  title: "s-esq--titulo",
  metric: "s-esq--cifra",
  circle: "s-esq--circulo",
  button: "s-esq--boton",
};

export const Skeleton = React.forwardRef<HTMLDivElement, SkeletonProps>(
  ({ className, shape = "block", ...props }, ref) => {
    return (
      <div
        ref={ref}
        aria-hidden="true"
        className={cn("animate-pulse rounded-lg bg-muted/70", "s-esq", v3Shape[shape], className)}
        {...props}
      />
    );
  },
);

Skeleton.displayName = "Skeleton";
