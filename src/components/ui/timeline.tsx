import * as React from "react";
import { cn } from "@/lib/utils";
import { ChevronRight } from "./icons";

export type TimelineTone = "default" | "success" | "warning" | "error";

export type TimelineProps = React.OlHTMLAttributes<HTMLOListElement>;

export interface TimelineItemProps extends Omit<React.LiHTMLAttributes<HTMLLIElement>, "title"> {
  title: React.ReactNode;
  /** Fecha u hora ya escrita («Ayer · 19:42»). */
  when?: React.ReactNode;
  /** Fecha legible por máquina: envuelve `when` en `<time>`. */
  dateTime?: string;
  /** Ícono de 16 px dentro del círculo. Sin ícono, la marca es un punto de 8 px. */
  icon?: React.ReactNode;
  tone?: TimelineTone;
  /** Dice el tono con palabras al lector de pantalla («Aviso:»). */
  toneLabel?: string;
  description?: React.ReactNode;
  /** Contenido libre debajo del detalle: por ejemplo, `TimelineChange`. */
  children?: React.ReactNode;
}

export interface TimelineChangeProps extends React.HTMLAttributes<HTMLDivElement> {
  from: React.ReactNode;
  to: React.ReactNode;
  /** Ficha de alcance («Solo este mes»). */
  scope?: React.ReactNode;
  fromLabel?: string;
  toLabel?: string;
}

const markClasses: Record<TimelineTone, string> = {
  default: "",
  success: "s-tiempo__marca--ok",
  warning: "s-tiempo__marca--aviso",
  error: "s-tiempo__marca--error",
};

const dotClasses: Record<TimelineTone, string> = {
  default: "",
  success: "s-dot--ok",
  warning: "s-dot--aviso",
  error: "s-dot--error",
};

/** K27 · Línea de tiempo: `<ol>` con riel. */
export const Timeline = React.forwardRef<HTMLOListElement, TimelineProps>(
  ({ className, ...props }, ref) => <ol ref={ref} className={cn("s-tiempo", className)} {...props} />,
);

Timeline.displayName = "Timeline";

export const TimelineItem = React.forwardRef<HTMLLIElement, TimelineItemProps>(
  (
    { title, when, dateTime, icon, tone = "default", toneLabel, description, className, children, ...props },
    ref,
  ) => (
    <li ref={ref} className={cn("s-tiempo__item", className)} {...props}>
      <span
        className={cn("s-tiempo__marca", icon ? markClasses[tone] : "s-tiempo__marca--punto")}
        aria-hidden="true"
      >
        {icon ?? <span className={cn("s-dot", dotClasses[tone])} />}
      </span>
      <div>
        <div className="s-t-strong">
          {toneLabel && <span className="s-sr">{toneLabel} </span>}
          {title}
        </div>
        {when != null && (
          <div className="s-tiempo__cuando">{dateTime ? <time dateTime={dateTime}>{when}</time> : when}</div>
        )}
        {description != null && <div className="s-t-sec">{description}</div>}
        {children}
      </div>
    </li>
  ),
);

TimelineItem.displayName = "TimelineItem";

/** Ítem de cambio: valor anterior tachado, flecha, valor nuevo y ficha de alcance. */
export const TimelineChange = React.forwardRef<HTMLDivElement, TimelineChangeProps>(
  ({ from, to, scope, fromLabel = "Antes:", toLabel = "Ahora:", className, ...props }, ref) => (
    <div ref={ref} className={cn("s-tiempo__cambio", className)} {...props}>
      <span className="s-sr">{fromLabel} </span>
      <s className="s-tachado">{from}</s>
      <ChevronRight className="s-ic s-ic-16" />
      <span className="s-sr">{toLabel} </span>
      <span className="s-t-strong">{to}</span>
      {scope}
    </div>
  ),
);

TimelineChange.displayName = "TimelineChange";
