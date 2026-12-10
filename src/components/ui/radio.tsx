import * as React from "react";
import { cn } from "@/lib/utils";

export interface RadioProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  /** Texto de la opción. Con rótulo, el `<input>` queda dentro de un `<label class="s-opcion-linea">`. */
  label?: React.ReactNode;
}

/**
 * K3 · Opción excluyente. Es un `<input type="radio">` real: las opciones de un mismo grupo
 * comparten `name`, y cada una recibe su propio `data-testid`.
 */
export const Radio = React.forwardRef<HTMLInputElement, RadioProps>(
  ({ className, label, ...props }, ref) => {
    const control = (
      <input ref={ref} type="radio" className={cn("s-radio", className)} {...props} />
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

Radio.displayName = "Radio";
