import * as React from "react";
import { cn } from "@/lib/utils";

export interface TextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Marca el error con `aria-invalid="true"`. */
  invalid?: boolean;
}

/** K3 · Texto largo. Es un `<textarea>` real: `ref` y atributos nativos pasan tal cual. */
export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, invalid, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        aria-invalid={invalid ? true : undefined}
        className={cn("s-textarea", className)}
        {...props}
      />
    );
  },
);

Textarea.displayName = "Textarea";
