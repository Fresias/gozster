import * as React from "react";
import { ViewTransition } from "react";
import { cn } from "@/lib/utils";
import { cambiarConDireccion, nombreVt, TIPO_SEGMENTADO } from "@/lib/transicion-pestana";

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
  badge?: React.ReactNode;
  /** Studio v3 (K0 b): `data-testid` propio de la opción; si falta se arma `<base>-<valor>`. */
  testId?: string;
}

export type SegmentedSize = "sm" | "md" | "lg";

export interface SegmentedProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: (SegmentedOption<T> | T)[];
  size?: SegmentedSize;
  disabled?: boolean;
  className?: string;
  name?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

const sizeContainerClasses: Record<SegmentedSize, string> = {
  sm: "p-[3px] rounded-lg text-[13px] gap-0.5",
  md: "p-[3px] rounded-lg text-[13px] gap-0.5",
  lg: "p-1 rounded-lg text-sm gap-1",
};

const sizeItemClasses: Record<SegmentedSize, string> = {
  sm: "h-[30px] px-3 rounded-md text-[13px]",
  md: "h-[30px] px-3 rounded-md text-[13px]",
  lg: "h-9 px-3.5 rounded-md text-sm",
};

export function Segmented<T extends string = string>({
  value,
  onChange,
  options,
  size = "md",
  disabled = false,
  className,
  name,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: SegmentedProps<T>) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  // GOZS-1376 (fila 17): nombre único por control para la pastilla que viaja y para sus etiquetas.
  const idVt = nombreVt(React.useId());

  const normalizedOptions: SegmentedOption<T>[] = React.useMemo(() => {
    return options.map((opt) => {
      if (typeof opt === "string") {
        return { value: opt as T, label: opt };
      }
      return opt;
    });
  }, [options]);

  // El cambio va en una Transition con su dirección (adelante/atras según el orden de las opciones).
  const cambiar = (nuevo: T) => {
    cambiarConDireccion(
      normalizedOptions.map((opt) => opt.value),
      value,
      nuevo,
      () => onChange(nuevo),
      TIPO_SEGMENTADO,
    );
  };

  const enabledOptions = React.useMemo(
    () => normalizedOptions.filter((opt) => !opt.disabled && !disabled),
    [normalizedOptions, disabled],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentVal: T) => {
    if (disabled) return;
    const currentIndex = enabledOptions.findIndex((opt) => opt.value === currentVal);
    if (currentIndex === -1) return;

    let targetIndex = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      targetIndex = (currentIndex + 1) % enabledOptions.length;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      targetIndex = (currentIndex - 1 + enabledOptions.length) % enabledOptions.length;
    } else if (e.key === "Home") {
      e.preventDefault();
      targetIndex = 0;
    } else if (e.key === "End") {
      e.preventDefault();
      targetIndex = enabledOptions.length - 1;
    }

    if (targetIndex >= 0 && targetIndex < enabledOptions.length) {
      const targetOption = enabledOptions[targetIndex];
      if (targetOption) {
        cambiar(targetOption.value);
        // Focus the target button
        const targetBtn = containerRef.current?.querySelector<HTMLButtonElement>(
          `[data-value="${targetOption.value}"]`,
        );
        targetBtn?.focus();
      }
    }
  };

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel || name}
      data-testid={dataTestId}
      className={cn(
        "inline-flex items-center bg-muted p-[3px] rounded-lg text-muted-foreground select-none",
        sizeContainerClasses[size],
        "s-seg",
        disabled && "opacity-50 pointer-events-none",
        className,
      )}
    >
      {normalizedOptions.map((option, indice) => {
        const isSelected = option.value === value;
        const isOptionDisabled = disabled || option.disabled;

        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            data-value={option.value}
            data-testid={
              option.testId ??
              (dataTestId ? `${dataTestId}-${option.value}` : `segmented-option-${option.value}`)
            }
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            disabled={isOptionDisabled}
            onClick={() => {
              if (!isOptionDisabled && option.value !== value) {
                cambiar(option.value);
              }
            }}
            onKeyDown={(e) => handleKeyDown(e, option.value)}
            className={cn(
              "relative inline-flex items-center justify-center font-medium whitespace-nowrap transition-all duration-150 cursor-pointer",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
              sizeItemClasses[size],
              "s-seg__op",
              isSelected
                ? "bg-background text-foreground font-medium shadow-sm shadow-[0_1px_2px_rgb(0_0_0/.08)]"
                : "text-muted-foreground hover:text-foreground hover:bg-background/40",
              isOptionDisabled && "opacity-40 cursor-not-allowed pointer-events-none",
            )}
          >
            {isSelected && (
              <ViewTransition name={`s-vt-pastilla-${idVt}`} share="s-vt-pastilla" default="none">
                <span className="s-seg__pastilla" aria-hidden="true" />
              </ViewTransition>
            )}
            <span
              className="s-seg__etq inline-flex items-center"
              style={{ "--s-vt-etq": `s-vt-etq-${idVt}-${indice}` } as React.CSSProperties}
            >
              {option.icon && <span className="mr-1.5 shrink-0">{option.icon}</span>}
              <span>{option.label}</span>
              {option.badge && <span className="ml-1.5 shrink-0">{option.badge}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
