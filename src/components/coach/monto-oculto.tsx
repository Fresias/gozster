import { cn } from "@/lib/utils";

/** Texto que reemplaza a un monto cuando el usuario no tiene permiso financiero (GOZS-1412). */
export const MONTO_OCULTO = "***";

/**
 * GOZS-1412: lugar de un monto para quien no tiene permiso financiero. Se pinta a partir del NULL
 * que devuelve la base: nunca difumina un número real que esté en el DOM.
 */
export function MontoOculto({ className, testId = "monto-oculto" }: { className?: string; testId?: string }) {
  return (
    <span
      data-testid={testId}
      className={cn("tabular-nums tracking-widest text-muted-foreground", className)}
      title="Sin permiso para ver montos"
    >
      <span aria-hidden="true">{MONTO_OCULTO}</span>
      <span className="sr-only">Monto oculto: sin permiso para ver montos</span>
    </span>
  );
}
