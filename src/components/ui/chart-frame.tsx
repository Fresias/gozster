import * as React from "react";
import { cn } from "@/lib/utils";
import { AlertCircle, Inbox } from "./icons";

export type ChartSeries =
  | "ink"
  | "1"
  | "2"
  | "3"
  | "4"
  | "other"
  | "success"
  | "warning"
  | "error";

export type ChartState = "ready" | "loading" | "empty" | "error";

export interface ChartLegendItem {
  id: string;
  label: React.ReactNode;
  series?: ChartSeries;
  /** `line` para series de línea; `square` para barras y áreas. */
  shape?: "square" | "line";
  /** Con leyenda que filtra: si la serie está a la vista. Por defecto, sí. */
  active?: boolean;
  "data-testid"?: string;
}

export interface ChartLegendProps
  extends Omit<React.HTMLAttributes<HTMLUListElement>, "children" | "onToggle"> {
  items: ChartLegendItem[];
  /** Si se pasa, cada entrada es una ficha con `aria-pressed` que filtra su serie. */
  onToggle?: (id: string) => void;
  /** Cada entrada emite `<base>-<id>`, salvo que traiga su propio `data-testid`. */
  "data-testid"?: string;
}

export interface ChartFrameProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title: React.ReactNode;
  titleAs?: "h2" | "h3" | "h4";
  description?: React.ReactNode;
  /** Cifra principal, a la derecha del título. */
  metric?: React.ReactNode;
  /** Selector de período (`Segmented`) u otra acción de cabecera. */
  actions?: React.ReactNode;
  /** Obligatoria con dos series o más. */
  legend?: ChartLegendItem[];
  onLegendToggle?: (id: string) => void;
  state?: ChartState;
  /** M14: las marcas entran al montar. */
  animate?: boolean;
  loadingLabel?: string;
  emptyTitle?: React.ReactNode;
  emptyText?: React.ReactNode;
  errorTitle?: React.ReactNode;
  errorText?: React.ReactNode;
  /** Acción del estado de error («Reintentar»). */
  errorAction?: React.ReactNode;
  /** Los mismos datos en una tabla (`ChartDataTable` o `Table`). */
  table?: React.ReactNode;
  /** `toggle`: detrás de «Ver como tabla». `sr-only`: solo para el lector de pantalla. */
  tableMode?: "toggle" | "sr-only";
  tableLabel?: string;
  /** El lienzo: un `<svg>` dibujado al ancho del contenedor. */
  children?: React.ReactNode;
}

export interface ChartDataTableProps
  extends Omit<React.TableHTMLAttributes<HTMLTableElement>, "children"> {
  caption: React.ReactNode;
  columns: React.ReactNode[];
  /** Una fila por punto; la primera celda es la categoría y el resto, cifras. */
  rows: React.ReactNode[][];
}

export interface ChartTooltipProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Posición en píxeles dentro del lienzo. */
  x: number;
  y: number;
  /** Fecha y serie. */
  label: React.ReactNode;
  value: React.ReactNode;
}

const seriesClasses: Record<ChartSeries, string> = {
  ink: "s-serie-tinta",
  "1": "s-serie-1",
  "2": "s-serie-2",
  "3": "s-serie-3",
  "4": "s-serie-4",
  other: "s-serie-otros",
  success: "s-serie-ok",
  warning: "s-serie-aviso",
  error: "s-serie-error",
};

const estadoDe: Record<ChartState, string> = {
  ready: "listo",
  loading: "carga",
  empty: "vacio",
  error: "error",
};

/** Leyenda (`s-leyenda`): lista de series; con `onToggle`, además filtra. */
export const ChartLegend = React.forwardRef<HTMLUListElement, ChartLegendProps>(
  ({ items, onToggle, className, "data-testid": dataTestId, ...props }, ref) => (
    <ul ref={ref} className={cn("s-leyenda", className)} data-testid={dataTestId} {...props}>
      {items.map((item) => {
        const testId = item["data-testid"] ?? (dataTestId ? `${dataTestId}-${item.id}` : undefined);
        const mark = (
          <i
            className={cn(item.shape === "line" && "s-leyenda--linea", seriesClasses[item.series ?? "ink"])}
            aria-hidden="true"
          />
        );
        return onToggle ? (
          <li key={item.id}>
            <button
              type="button"
              className="s-chip s-chip--accion"
              aria-pressed={item.active !== false}
              data-testid={testId}
              onClick={() => onToggle(item.id)}
            >
              {mark}
              {item.label}
            </button>
          </li>
        ) : (
          <li key={item.id} data-testid={testId}>
            {mark}
            {item.label}
          </li>
        );
      })}
    </ul>
  ),
);

ChartLegend.displayName = "ChartLegend";

/** Tabla equivalente armada desde los datos, con el aspecto de K6. */
export const ChartDataTable = React.forwardRef<HTMLTableElement, ChartDataTableProps>(
  ({ caption, columns, rows, className, ...props }, ref) => (
    <table ref={ref} className={cn("s-tabla s-tabla--compacta", className)} {...props}>
      <caption className="s-sr">{caption}</caption>
      <thead>
        <tr>
          {columns.map((column, index) => (
            <th key={index} scope="col" className={index > 0 ? "s-num" : undefined}>
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((cell, index) => (
              <td key={index} className={index > 0 ? "s-num" : undefined}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  ),
);

ChartDataTable.displayName = "ChartDataTable";

/** Cuadro al pasar el mouse o con foco (`s-graf__tip`). Va dentro del lienzo; quien dibuja decide dónde. */
export const ChartTooltip = React.forwardRef<HTMLDivElement, ChartTooltipProps>(
  ({ x, y, label, value, className, style, children, ...props }, ref) => (
    <div
      ref={ref}
      role="tooltip"
      className={cn("s-graf__tip", className)}
      style={{ left: x, top: y, ...style }}
      {...props}
    >
      {label}
      <b>{value}</b>
      {children}
    </div>
  ),
);

ChartTooltip.displayName = "ChartTooltip";

/** K22 · Marco común de cualquier gráfico: `figure` + `figcaption`, leyenda, lienzo, estados y tabla equivalente. */
export const ChartFrame = React.forwardRef<HTMLElement, ChartFrameProps>(
  (
    {
      title,
      titleAs: Title = "h2",
      description,
      metric,
      actions,
      legend,
      onLegendToggle,
      state = "ready",
      animate = true,
      loadingLabel = "Cargando gráfico…",
      emptyTitle = "Todavía no hay datos",
      emptyText = "Cuando haya registros en este período, el gráfico aparece acá.",
      errorTitle = "No pudimos cargar el gráfico",
      errorText = "Probá de nuevo en un momento.",
      errorAction,
      table,
      tableMode = "toggle",
      tableLabel = "Ver como tabla",
      className,
      children,
      ...props
    },
    ref,
  ) => {
    const titleId = React.useId();
    const ready = state === "ready";
    const legendList =
      legend && legend.length > 0 ? <ChartLegend items={legend} onToggle={onLegendToggle} /> : null;
    const legendInHeader = legendList !== null && metric == null && actions == null;

    return (
      <figure
        ref={ref}
        className={cn("s-graf", className)}
        aria-labelledby={titleId}
        aria-busy={state === "loading" ? true : undefined}
        data-entra={ready && animate ? "true" : undefined}
        data-estado={estadoDe[state]}
        {...props}
      >
        <figcaption className="s-graf__cab">
          <div>
            <Title id={titleId} className="s-t-bs">
              {title}
            </Title>
            {description != null && <div className="s-graf__sub">{description}</div>}
          </div>
          {metric != null && <span className="s-t-metric-sm">{metric}</span>}
          {actions}
          {legendInHeader && legendList}
        </figcaption>
        {!legendInHeader && legendList}

        {ready && <div className="s-graf__lienzo">{children}</div>}

        {state === "loading" && (
          <div className="s-graf__lienzo" role="status">
            <span className="s-esq" aria-hidden="true" />
            <span className="s-sr">{loadingLabel}</span>
          </div>
        )}

        {state === "empty" && (
          <div className="s-graf__lienzo">
            <div className="s-vacio s-vacio--compacto">
              <span className="s-vacio__ic">
                <Inbox className="s-ic s-ic-24" />
              </span>
              <div className="s-vacio__titulo">{emptyTitle}</div>
              {emptyText != null && <div className="s-vacio__texto">{emptyText}</div>}
            </div>
          </div>
        )}

        {state === "error" && (
          <div className="s-graf__lienzo">
            <div className="s-vacio s-vacio--compacto" role="alert">
              <span className="s-vacio__ic">
                <AlertCircle className="s-ic s-ic-24" />
              </span>
              <div className="s-vacio__titulo">{errorTitle}</div>
              {errorText != null && <div className="s-vacio__texto">{errorText}</div>}
              {errorAction != null && <div className="s-vacio__accion">{errorAction}</div>}
            </div>
          </div>
        )}

        {ready && table != null && tableMode === "toggle" && (
          <details>
            <summary className="s-btn s-btn--fantasma s-btn--sm">{tableLabel}</summary>
            <div className="s-tabla-marco">{table}</div>
          </details>
        )}
        {ready && table != null && tableMode === "sr-only" && <div className="s-sr">{table}</div>}
      </figure>
    );
  },
);

ChartFrame.displayName = "ChartFrame";
