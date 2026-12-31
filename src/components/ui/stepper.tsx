import * as React from "react";
import { cn } from "@/lib/utils";
import { Check } from "./icons";

export type StepStatus = "pending" | "current" | "done" | "incomplete" | "skipped";
export type StepperMode = "steps" | "index";
export type StepperOrientation = "horizontal" | "vertical";

export interface StepperStep {
  id: string;
  label: React.ReactNode;
  /** Si falta, sale de `current`: los pasos anteriores quedan hechos y los siguientes, pendientes. */
  status?: StepStatus;
  /** Solo en modo índice. Por defecto, `#<id>`. */
  href?: string;
  "data-testid"?: string;
  /** Lista vertical: ícono del paso, con `s-ic`. Es decorativo. */
  icon?: React.ReactNode;
  /** Lista vertical: dato corto que acompaña al título; si no entra, baja de renglón. */
  detail?: React.ReactNode;
  /** Lista vertical: lo que se abre debajo del paso. Quien usa la pieza decide en qué paso va. */
  content?: React.ReactNode;
  /** Lista vertical: reemplaza el número (por ejemplo, una casilla para elegir qué pasos quedan). */
  marker?: React.ReactNode;
}

export interface StepperLabels {
  done: string;
  incomplete: string;
  skipped: string;
}

export interface StepperProps extends Omit<React.OlHTMLAttributes<HTMLOListElement>, "children"> {
  steps: StepperStep[];
  /** `id` del paso actual. */
  current?: string;
  /**
   * `steps`: asistente, un paso por pantalla (los pasos no son interactivos).
   * `index`: no pagina; cada paso es un enlace a una sección de la misma página.
   */
  mode?: StepperMode;
  /**
   * `vertical`: lista de pasos, uno por renglón, con su dato y con lo que se abre en el paso (`content`).
   * No tiene altos fijos: cada paso mide lo que necesita. Va con `mode="steps"`.
   */
  orientation?: StepperOrientation;
  /** Modo índice: tira pegajosa bajo el encabezado (`s-indice`). */
  sticky?: boolean;
  /** Modo índice: aviso al elegir un paso (el enlace sigue desplazando a su ancla). */
  onStepSelect?: (id: string, event: React.MouseEvent<HTMLAnchorElement>) => void;
  /** Estado dicho con palabras al lector de pantalla. */
  labels?: Partial<StepperLabels>;
  /** Cada paso emite `<base>-<id>`, salvo que traiga su propio `data-testid`. */
  "data-testid"?: string;
}

export interface StepperContentProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Sentido del cambio de paso (M19). Conviene cambiar la `key` al cambiar de paso. */
  direction?: "forward" | "back";
}

const ETIQUETAS: StepperLabels = {
  done: "hecho",
  incomplete: "falta completar",
  skipped: "omitido",
};

const estadoDe: Record<StepStatus, string> = {
  pending: "pendiente",
  current: "actual",
  done: "hecho",
  incomplete: "falta",
  skipped: "omitido",
};

function statusOf(step: StepperStep, index: number, currentIndex: number): StepStatus {
  if (step.status) return step.status;
  if (currentIndex < 0) return "pending";
  if (index < currentIndex) return "done";
  return index === currentIndex ? "current" : "pending";
}

/**
 * K21 · Proceso por pasos: `<ol>` con `aria-current="step"`. Horizontal (asistente o índice de un formulario
 * largo) o, con `orientation="vertical"`, una lista con el dato de cada paso y lo que se abre en el actual.
 */
export const Stepper = React.forwardRef<HTMLOListElement, StepperProps>(
  (
    {
      steps,
      current,
      mode = "steps",
      orientation = "horizontal",
      sticky = false,
      onStepSelect,
      labels,
      className,
      "aria-label": ariaLabel,
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => {
    const texts = { ...ETIQUETAS, ...labels };
    const currentIndex = steps.findIndex((step) => step.id === current);
    const wrapped = mode === "index" && sticky;

    if (orientation === "vertical") {
      return (
        <ol
          ref={ref}
          className={cn("s-pasos s-pasos--vertical", className)}
          aria-label={ariaLabel}
          data-modo="pasos"
          data-testid={dataTestId}
          {...props}
        >
          {steps.map((step, index) => {
            const status = statusOf(step, index, currentIndex);
            const isCurrent = index === currentIndex || status === "current";
            const spoken =
              status === "done" || status === "incomplete" || status === "skipped" ? texts[status] : null;
            return (
              <li
                key={step.id}
                className="s-paso"
                aria-current={isCurrent ? "step" : undefined}
                data-hecho={status === "done" ? "true" : undefined}
                data-estado={estadoDe[status]}
                data-testid={step["data-testid"] ?? (dataTestId ? `${dataTestId}-${step.id}` : undefined)}
              >
                <div className="s-paso__fila">
                  {step.marker !== undefined && step.marker !== null ? (
                    <span className="s-paso__marca">{step.marker}</span>
                  ) : (
                    <span className="s-paso__n">
                      {status === "done" ? <Check className="s-ic s-ic-16" /> : index + 1}
                    </span>
                  )}
                  {step.icon ? (
                    <span className="s-paso__ic" aria-hidden="true">
                      {step.icon}
                    </span>
                  ) : null}
                  <span className="s-paso__txt">{step.label}</span>
                  {spoken && <span className="s-sr"> ({spoken})</span>}
                  {step.detail !== undefined && step.detail !== null ? (
                    <span className="s-paso__dato">{step.detail}</span>
                  ) : null}
                </div>
                {step.content !== undefined && step.content !== null ? (
                  <div className="s-paso__abre">{step.content}</div>
                ) : null}
              </li>
            );
          })}
        </ol>
      );
    }

    const list = (
      <ol
        ref={ref}
        className={cn("s-pasos", className)}
        aria-label={wrapped ? undefined : ariaLabel}
        data-modo={mode === "index" ? "indice" : "pasos"}
        data-testid={dataTestId}
        {...props}
      >
        {steps.map((step, index) => {
          const status = statusOf(step, index, currentIndex);
          const isCurrent = index === currentIndex || status === "current";
          const spoken =
            status === "done" || status === "incomplete" || status === "skipped" ? texts[status] : null;
          const body = (
            <>
              <span className="s-paso__n">
                {status === "done" ? <Check className="s-ic s-ic-16" /> : index + 1}
              </span>
              <span className="s-paso__txt">{step.label}</span>
              {spoken && <span className="s-sr"> ({spoken})</span>}
            </>
          );

          return (
            <React.Fragment key={step.id}>
              <li
                className="s-paso"
                aria-current={isCurrent ? "step" : undefined}
                data-hecho={status === "done" ? "true" : undefined}
                data-estado={estadoDe[status]}
                data-testid={step["data-testid"] ?? (dataTestId ? `${dataTestId}-${step.id}` : undefined)}
              >
                {mode === "index" ? (
                  <a
                    className="s-paso__enlace"
                    href={step.href ?? `#${step.id}`}
                    aria-current={isCurrent ? "step" : undefined}
                    onClick={onStepSelect ? (event) => onStepSelect(step.id, event) : undefined}
                  >
                    {body}
                  </a>
                ) : (
                  body
                )}
              </li>
              {index < steps.length - 1 && <li className="s-paso__linea" aria-hidden="true" />}
            </React.Fragment>
          );
        })}
      </ol>
    );

    if (!wrapped) return list;
    return (
      <nav className="s-indice" aria-label={ariaLabel}>
        {list}
      </nav>
    );
  },
);

Stepper.displayName = "Stepper";

/** Contenido del paso (`s-paso-vista`): entra sobre el eje X; hacia atrás, en sentido contrario. */
export const StepperContent = React.forwardRef<HTMLDivElement, StepperContentProps>(
  ({ direction = "forward", className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn("s-paso-vista", className)}
      data-dir={direction === "back" ? "atras" : "adelante"}
      {...props}
    />
  ),
);

StepperContent.displayName = "StepperContent";
