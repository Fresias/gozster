import * as React from "react";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight } from "./icons";
import { Select } from "./select";

export interface PaginationRange {
  from: number;
  to: number;
  total: number;
}

export interface PaginationPosition {
  page: number;
  pageCount: number;
}

export interface PaginationProps
  extends Omit<React.HTMLAttributes<HTMLElement>, "children"> {
  /** Página actual, empezando en 1. */
  page: number;
  pageSize: number;
  /** Total de filas. */
  total: number;
  onPageChange?: (page: number) => void;
  /** Con esto, anterior y siguiente son enlaces: sirve en páginas de servidor sin JavaScript. */
  getPageHref?: (page: number) => string;
  /** Con opciones, dibuja el selector de tamaño de página (`Select` `sm`). */
  pageSizeOptions?: ReadonlyArray<number>;
  onPageSizeChange?: (pageSize: number) => void;
  /** `name` del selector de tamaño, para enviarlo en un formulario. */
  pageSizeName?: string;
  pageSizeLabel?: string;
  previousLabel?: React.ReactNode;
  nextLabel?: React.ReactNode;
  /** Texto del rango. Por defecto «1–20 de 143». */
  formatRange?: (range: PaginationRange) => React.ReactNode;
  /** Texto de la posición. Por defecto «Página 1 de 8». */
  formatPage?: (position: PaginationPosition) => React.ReactNode;
  /** Las partes reciben `<data-testid>-anterior`, `-siguiente`, `-info`, `-pagina` y `-tamano`. */
  "data-testid"?: string;
}

const STEP_CLASS = "s-btn s-btn--contorno s-btn--sm";

function defaultFormatRange({ from, to, total }: PaginationRange): React.ReactNode {
  return total === 0 ? "0 de 0" : `${from}–${to} de ${total}`;
}

function defaultFormatPage({ page, pageCount }: PaginationPosition): React.ReactNode {
  return `Página ${page} de ${pageCount}`;
}

/** K20 · Paginación: rango, anterior y siguiente, posición y tamaño de página opcional. */
export const Pagination = React.forwardRef<HTMLElement, PaginationProps>(
  (
    {
      className,
      page,
      pageSize,
      total,
      onPageChange,
      getPageHref,
      pageSizeOptions,
      onPageSizeChange,
      pageSizeName,
      pageSizeLabel = "Filas por página",
      previousLabel = "Anterior",
      nextLabel = "Siguiente",
      formatRange = defaultFormatRange,
      formatPage = defaultFormatPage,
      "aria-label": ariaLabel = "Paginación",
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => {
    const safeSize = Math.max(1, pageSize);
    const pageCount = Math.max(1, Math.ceil(total / safeSize));
    const current = Math.min(Math.max(1, page), pageCount);
    const from = total === 0 ? 0 : (current - 1) * safeSize + 1;
    const to = Math.min(current * safeSize, total);
    const testId = (part: string) => (dataTestId ? `${dataTestId}-${part}` : undefined);

    const renderStep = (target: number, part: string, content: React.ReactNode) => {
      const enabled = target >= 1 && target <= pageCount && target !== current;
      if (getPageHref) {
        return (
          <a
            className={STEP_CLASS}
            href={enabled ? getPageHref(target) : undefined}
            aria-disabled={enabled ? undefined : true}
            role={enabled ? undefined : "link"}
            onClick={onPageChange && enabled ? () => onPageChange(target) : undefined}
            data-testid={testId(part)}
          >
            {content}
          </a>
        );
      }
      return (
        <button
          type="button"
          className={STEP_CLASS}
          disabled={!enabled}
          onClick={onPageChange ? () => onPageChange(target) : undefined}
          data-testid={testId(part)}
        >
          {content}
        </button>
      );
    };

    return (
      <nav
        ref={ref}
        aria-label={ariaLabel}
        data-testid={dataTestId}
        className={cn("s-pag", className)}
        {...props}
      >
        <span className="s-pag__info" data-testid={testId("info")}>
          {formatRange({ from, to, total })}
        </span>
        <div className="s-pag__nav">
          {pageSizeOptions && pageSizeOptions.length > 0 ? (
            <Select
              size="sm"
              name={pageSizeName}
              aria-label={pageSizeLabel}
              data-testid={testId("tamano")}
              options={pageSizeOptions.map((option) => ({
                value: String(option),
                label: option,
              }))}
              {...(onPageSizeChange
                ? {
                    value: String(pageSize),
                    onChange: (event: React.ChangeEvent<HTMLSelectElement>) =>
                      onPageSizeChange(Number(event.target.value)),
                  }
                : { defaultValue: String(pageSize) })}
            />
          ) : null}
          {renderStep(
            current - 1,
            "anterior",
            <>
              <ChevronLeft className="s-ic s-ic-16" />
              {previousLabel}
            </>,
          )}
          <span className="s-t-sec" aria-current="page" data-testid={testId("pagina")}>
            {formatPage({ page: current, pageCount })}
          </span>
          {renderStep(
            current + 1,
            "siguiente",
            <>
              {nextLabel}
              <ChevronRight className="s-ic s-ic-16" />
            </>,
          )}
        </div>
      </nav>
    );
  },
);

Pagination.displayName = "Pagination";
