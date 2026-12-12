import * as React from "react";
import { cn } from "@/lib/utils";
import { AlertCircle, Check } from "./icons";

/** Atributos que `Field` le pone al control para unirlo con el rótulo y los mensajes. */
export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  "aria-required"?: true;
  "data-pendiente"?: "true";
}

type FieldChildProps = {
  id?: string;
  "aria-describedby"?: string;
};

export interface FieldProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  label: React.ReactNode;
  /** `id` del control. Por defecto usa el `id` del hijo o genera uno. */
  htmlFor?: string;
  /** Marca visible de obligatorio y `aria-required` en el control. */
  required?: boolean;
  /** Muestra «(opcional)» junto al rótulo. */
  optional?: boolean;
  optionalLabel?: React.ReactNode;
  /** A la derecha del rótulo: conmutador de unidad, interruptor o nota. */
  labelAccessory?: React.ReactNode;
  /** Ayuda debajo del control. */
  help?: React.ReactNode;
  /** Mensaje de error. Reemplaza a la ayuda y marca el control con `aria-invalid`. */
  error?: React.ReactNode;
  /** Ayuda de éxito. Reemplaza a la ayuda. */
  success?: React.ReactNode;
  /** Obligatorio todavía sin completar: borde y ayuda en advertencia. No es un error. */
  pending?: boolean;
  /** Ranura a la derecha de la ayuda, por ejemplo «120 / 280». */
  counter?: React.ReactNode;
  /** Muestra el aviso de autoguardado junto al rótulo. Quien lo usa decide cuánto dura. */
  saved?: boolean;
  savedLabel?: React.ReactNode;
  /** Un control (recibe los atributos por clon) o una función que los recibe y dibuja el control. */
  children: React.ReactElement | ((control: FieldControlProps) => React.ReactNode);
}

function hasContent(node: React.ReactNode): boolean {
  return node !== undefined && node !== null && node !== false && node !== "";
}

/**
 * K3 · Campo: rótulo, control y ayuda o error. Une el rótulo con `htmlFor`/`id` y los
 * mensajes con `aria-describedby`; con error marca el control con `aria-invalid="true"`.
 */
export const Field = React.forwardRef<HTMLDivElement, FieldProps>(
  (
    {
      className,
      label,
      htmlFor,
      required = false,
      optional = false,
      optionalLabel = "(opcional)",
      labelAccessory,
      help,
      error,
      success,
      pending = false,
      counter,
      saved = false,
      savedLabel = "Guardado",
      children,
      ...props
    },
    ref,
  ) => {
    const generatedId = React.useId();
    const child = React.isValidElement<FieldChildProps>(children) ? children : null;
    const controlId = htmlFor ?? child?.props.id ?? `${generatedId}-control`;
    const messageId = `${controlId}-mensaje`;
    const counterId = `${controlId}-contador`;

    const hasError = hasContent(error);
    const hasSuccess = !hasError && hasContent(success);
    const hasHelp = !hasError && !hasSuccess && hasContent(help);
    const hasMessage = hasError || hasSuccess || hasHelp;
    const hasCounter = hasContent(counter);

    const describedBy = [
      child?.props["aria-describedby"],
      hasMessage ? messageId : undefined,
      hasCounter ? counterId : undefined,
    ]
      .filter(Boolean)
      .join(" ");

    const control: FieldControlProps = { id: controlId };
    if (describedBy) control["aria-describedby"] = describedBy;
    if (hasError) control["aria-invalid"] = true;
    if (required) control["aria-required"] = true;
    if (pending && !hasError) control["data-pendiente"] = "true";

    const labelNode = (
      <label className="s-field__rotulo" htmlFor={controlId}>
        {label}
        {required ? (
          <>
            {" "}
            <span className="s-field__req" aria-hidden="true">
              *
            </span>
          </>
        ) : null}
        {optional && !required ? (
          <>
            {" "}
            <span className="s-field__opcional">{optionalLabel}</span>
          </>
        ) : null}
      </label>
    );

    const messageNode = hasError ? (
      <span className="s-field__error" id={messageId}>
        <AlertCircle className="s-ic s-ic-16" />
        {error}
      </span>
    ) : hasSuccess ? (
      <span className="s-msj s-msj--ok" id={messageId}>
        <Check className="s-ic s-ic-16" />
        {success}
      </span>
    ) : hasHelp ? (
      <span className={pending ? "s-msj s-msj--aviso" : "s-field__ayuda"} id={messageId}>
        {help}
      </span>
    ) : null;

    return (
      <div ref={ref} className={cn("s-field", className)} {...props}>
        {saved || hasContent(labelAccessory) ? (
          <div className="s-field__cab">
            {labelNode}
            {saved ? (
              <span className="s-msj s-msj--ok" role="status" data-nuevo="true">
                <Check className="s-ic s-ic-16" />
                {savedLabel}
              </span>
            ) : null}
            {labelAccessory}
          </div>
        ) : (
          labelNode
        )}
        {typeof children === "function"
          ? children(control)
          : child
            ? React.cloneElement(child, control)
            : children}
        {hasCounter ? (
          <div className="s-field__pie">
            {messageNode}
            <span className="s-field__ayuda s-field__contador" id={counterId}>
              {counter}
            </span>
          </div>
        ) : (
          messageNode
        )}
      </div>
    );
  },
);

Field.displayName = "Field";
