import * as React from "react";
import { cn } from "@/lib/utils";
import { Inbox } from "./icons-iniciales";

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  bordered?: boolean;
  /** Studio v3 (K16): `compact` dentro de una tarjeta o tabla; `inline` en una sola línea. */
  size?: "default" | "compact" | "inline";
}

const v3Size = { default: "", compact: "s-vacio--compacto", inline: "s-vacio--linea" } as const;

export const EmptyState = React.forwardRef<HTMLDivElement, EmptyStateProps>(
  (
    {
      icon,
      title,
      description,
      action,
      bordered = true,
      size = "default",
      className,
      children,
      ...props
    },
    ref,
  ) => {
    return (
      <div
        ref={ref}
        className={cn(
          "flex flex-col items-center justify-center text-center p-8 sm:p-12 rounded-2xl select-none",
          bordered && "border border-dashed border-border/80 bg-muted/20",
          "s-vacio",
          v3Size[size],
          className,
        )}
        {...props}
      >
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-muted/60 text-muted-foreground border border-border/40 shadow-sm s-vacio__ic">
          {icon || <Inbox className="h-6 w-6" />}
        </div>
        <h3 className="text-base font-semibold text-foreground tracking-tight s-vacio__titulo">{title}</h3>
        {description && (
          <p className="mt-1.5 max-w-sm text-xs sm:text-sm text-muted-foreground leading-relaxed s-vacio__texto">
            {description}
          </p>
        )}
        {action && <div className="mt-6 flex items-center justify-center s-vacio__accion">{action}</div>}
        {children && <div className="mt-4">{children}</div>}
      </div>
    );
  },
);

EmptyState.displayName = "EmptyState";
