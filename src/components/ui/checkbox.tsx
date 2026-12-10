import * as React from "react";
import { cn } from "@/lib/utils";

export interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Texto de la opción. Con rótulo, el `<input>` queda dentro de un `<label class="s-opcion-linea">`. */
  label?: React.ReactNode;
}

/**
 * K3 · Casilla. Es un `<input type="checkbox">` real: `ref`, `data-testid` y el resto de los
 * atributos nativos van al `<input>`. Sin `label` necesita `aria-label` (por ejemplo en una tabla).
 */
export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, label, ...props }, ref) => {
    const control = (
      <input ref={ref} type="checkbox" className={cn("s-check", className)} {...props} />
    );
    if (label === undefined || label === null) return control;
    return (
      <label className="s-opcion-linea">
        {control}
        {label}
      </label>
    );
  },
);

Checkbox.displayName = "Checkbox";
