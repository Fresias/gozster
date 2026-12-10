import * as React from "react";
import { cn } from "@/lib/utils";

export type ProgressTone = "default" | "success" | "warning" | "error";
export type ProgressRingSize = "sm" | "md" | "lg";

interface ProgressValueProps {
  value: number;
  min?: number;
  max?: number;
  tone?: ProgressTone;
  /** Valor escrito para el lector de pantalla. Por defecto, el porcentaje («80 %»). */
  valueText?: string;
}

export interface ProgressProps
  extends ProgressValueProps,
    Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  /** Sobre fondo primario (bloque de agenda elegido). */
  inverted?: boolean;
}

export interface ProgressRingProps
  extends ProgressValueProps,
    React.HTMLAttributes<HTMLSpanElement> {
  size?: ProgressRingSize;
  /** Escribe el valor en el centro. Por defecto, sí en `md` y `lg`. */
  showValue?: boolean;
  /** Reemplaza el texto del centro. */
  children?: React.ReactNode;
}

const barToneClasses: Record<ProgressTone, string> = {
  default: "",
  success: "s-progreso--ok",
  warning: "s-progreso--aviso",
  error: "s-progreso--error",
};

const ringToneClasses: Record<ProgressTone, string> = {
  default: "",
  success: "s-serie-ok",
  warning: "s-serie-aviso",
  error: "s-serie-error",
};

const ringPx: Record<ProgressRingSize, { box: number; stroke: number }> = {
  sm: { box: 32, stroke: 4 },
  md: { box: 56, stroke: 5 },
  lg: { box: 72, stroke: 6 },
};

function measure(value: number, min: number, max: number) {
  const span = max - min;
  const safe = Number.isFinite(value) ? value : min;
  const now = Math.min(max, Math.max(min, safe));
  const fraction = span > 0 ? (now - min) / span : 0;
  return { now, fraction, text: `${Math.round(fraction * 100)} %` };
}

/** K23 · Barra de progreso. Necesita nombre accesible (`aria-label` o `aria-labelledby`). */
export const Progress = React.forwardRef<HTMLDivElement, ProgressProps>(
  (
    { value, min = 0, max = 100, tone = "default", inverted = false, valueText, className, ...props },
    ref,
  ) => {
    const { now, fraction, text } = measure(value, min, max);
    return (
      <div
        ref={ref}
        role="progressbar"
        aria-valuenow={now}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={valueText ?? text}
        className={cn("s-progreso", barToneClasses[tone], inverted && "s-progreso--inv", className)}
        {...props}
      >
        <div className="s-progreso__barra" style={{ transform: `scaleX(${fraction})` }} />
      </div>
    );
  },
);

Progress.displayName = "Progress";

/** K23 · Anillo para un porcentaje único. Necesita nombre accesible (`aria-label` o `aria-labelledby`). */
export const ProgressRing = React.forwardRef<HTMLSpanElement, ProgressRingProps>(
  (
    {
      value,
      min = 0,
      max = 100,
      tone = "default",
      size = "md",
      showValue = size !== "sm",
      valueText,
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const { now, fraction, text } = measure(value, min, max);
    const { box, stroke } = ringPx[size];
    const center = box / 2;
    const radius = (box - stroke) / 2;
    const length = Math.round(2 * Math.PI * radius * 1000) / 1000;
    const offset = Math.round(length * (1 - fraction) * 1000) / 1000;

    return (
      <span
        ref={ref}
        role="progressbar"
        aria-valuenow={now}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuetext={valueText ?? text}
        className={cn("s-anillo-marco", className)}
        {...props}
      >
        <svg
          className={cn("s-anillo", ringToneClasses[tone])}
          width={box}
          height={box}
          viewBox={`0 0 ${box} ${box}`}
          aria-hidden="true"
          focusable="false"
        >
          <circle className="s-anillo__pista" cx={center} cy={center} r={radius} strokeWidth={stroke} />
          <circle
            className="s-anillo__valor"
            cx={center}
            cy={center}
            r={radius}
            strokeWidth={stroke}
            style={{ strokeDasharray: length, strokeDashoffset: offset }}
          />
        </svg>
        {showValue && (
          <span className="s-t-num" aria-hidden="true">
            {children ?? valueText ?? text}
          </span>
        )}
      </span>
    );
  },
);

ProgressRing.displayName = "ProgressRing";
