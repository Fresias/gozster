import * as React from "react";
import { cn } from "@/lib/utils";

export type AlertVariant = "default" | "destructive" | "warning" | "success" | "info";

export interface AlertProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant;
  icon?: React.ReactNode;
}

const alertVariants: Record<AlertVariant, string> = {
  default: "bg-card text-card-foreground border-border/80",
  destructive: "",
  warning: "",
  success: "",
  info: "",
};

/**
 * Studio v3 (K12, K0 h): aviso `s-aviso`; sin efecto fuera de `.theme-studio[data-v3]`.
 * `s-aviso--bloque` conserva el flujo en bloque de `AlertTitle` + `AlertDescription`.
 * El color de cada variante lo pone su clase `s-aviso--*` (GOZS-1219 quitó la paleta fija).
 */
const v3AlertVariants: Record<AlertVariant, string> = {
  default: "",
  info: "",
  destructive: "s-aviso--error",
  warning: "s-aviso--aviso",
  success: "s-aviso--ok",
};

export const Alert = React.forwardRef<HTMLDivElement, AlertProps>(
  ({ className, variant = "default", icon, children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        role="alert"
        className={cn(
          "relative w-full rounded-xl border p-4 text-sm [&>svg~*]:pl-7 [&>svg+div]:translate-y-[-3px] [&>svg]:absolute [&>svg]:left-4 [&>svg]:top-4 [&>svg]:text-foreground",
          alertVariants[variant],
          "s-aviso s-aviso--bloque",
          v3AlertVariants[variant],
          className,
        )}
        {...props}
      >
        {icon}
        {children}
      </div>
    );
  },
);

Alert.displayName = "Alert";

export const AlertTitle = React.forwardRef<
  HTMLHeadingElement,
  React.HTMLAttributes<HTMLHeadingElement>
>(({ className, ...props }, ref) => (
  <h5
    ref={ref}
    className={cn("mb-1 font-semibold leading-none tracking-tight", "s-aviso__titulo", className)}
    {...props}
  />
));

AlertTitle.displayName = "AlertTitle";

export const AlertDescription = React.forwardRef<
  HTMLParagraphElement,
  React.HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    className={cn("text-xs leading-relaxed text-muted-foreground", "s-aviso__desc", className)}
    {...props}
  />
));

AlertDescription.displayName = "AlertDescription";
