import * as React from "react";
import { cn } from "@/lib/utils";
import { ArrowDown, ArrowUp } from "./icons";

export type DeltaDirection = "up" | "down" | "flat";

export interface DeltaLabels {
  up: string;
  down: string;
  flat: string;
}

export interface DeltaProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** Diferencia con signo: el signo decide el sentido. Cero (o no numérico) es neutro y sin ícono. */
  value: number;
  /** Unidad que acompaña a la cifra («kg», «%»). */
  unit?: React.ReactNode;
  /** Cuando bajar es lo bueno (deuda, tiempo): invierte el color, no la flecha. */
  invertTone?: boolean;
  /** Palabras que dicen el sentido al lector de pantalla. */
  labels?: Partial<DeltaLabels>;
  /** Cifra ya formateada. Por defecto, el valor absoluto en es-AR. */
  children?: React.ReactNode;
}

const FORMATO = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });

const ETIQUETAS: DeltaLabels = { up: "sube", down: "baja", flat: "sin cambios" };

const toneClasses: Record<DeltaDirection, string> = {
  up: "s-var--sube",
  down: "s-var--baja",
  flat: "",
};

function directionOf(value: number): DeltaDirection {
  if (!Number.isFinite(value) || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

/** K39 · Variación: flecha + cifra. El sentido va en el ícono y en el texto accesible, nunca solo en el color. */
export const Delta = React.forwardRef<HTMLSpanElement, DeltaProps>(
  ({ value, unit, invertTone = false, labels, className, children, ...props }, ref) => {
    const direction = directionOf(value);
    const texts = { ...ETIQUETAS, ...labels };
    const tone: DeltaDirection =
      invertTone && direction !== "flat" ? (direction === "up" ? "down" : "up") : direction;
    const figure = children ?? FORMATO.format(Number.isFinite(value) ? Math.abs(value) : 0);

    return (
      <span
        ref={ref}
        className={cn("s-var", toneClasses[tone], className)}
        data-direction={direction}
        {...props}
      >
        {direction === "up" && <ArrowUp className="s-ic s-ic-16" />}
        {direction === "down" && <ArrowDown className="s-ic s-ic-16" />}
        <span className="s-sr">{texts[direction]} </span>
        <span aria-hidden={direction === "flat" ? true : undefined}>
          {figure}
          {unit != null && <> {unit}</>}
        </span>
      </span>
    );
  },
);

Delta.displayName = "Delta";
