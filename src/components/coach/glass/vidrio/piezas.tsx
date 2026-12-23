"use client";

import * as React from "react";
// Cada pieza se importa de su archivo, no del índice de la librería: así no viaja lo que no se usa.
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassCard } from "@/components/liquid-glass/glass-card";
import { GlassSwap } from "@/components/liquid-glass/glass-layer";
import { GlassTabs } from "@/components/liquid-glass/glass-tabs";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { GlassSearch } from "@/components/liquid-glass/glass-search";
import { GlassSelect } from "@/components/liquid-glass/glass-select";
import { Search } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { AMBITO_VIDRIO } from "../interruptor";
import { HojaVidrio } from "./estilo";
import type {
  StudioButtonProps,
  StudioInputProps,
  StudioKpiProps,
  StudioSearchProps,
  StudioSelectProps,
  StudioTabsProps,
} from "../tipos";

/* Los colores salen de los tokens de Studio: el vidrio «tinted» toma el fondo de la clase. */
export const TINTA = "bg-[var(--s-primary)] text-[var(--s-on-primary)]";
export const SUPERFICIE = "bg-[var(--s-surface)] text-[var(--s-fg)]";
const HUNDIDA = "bg-[var(--s-surface-2)] text-[var(--s-fg)]";
const PELIGRO = "bg-[var(--s-error)] text-[var(--s-error-on)]";
const PELIGRO_SUAVE = "bg-[var(--s-error-bg)] text-[var(--s-error-fg)]";

const COLOR_BOTON: Record<NonNullable<StudioButtonProps["variant"]>, string> = {
  default: TINTA,
  secondary: HUNDIDA,
  outline: SUPERFICIE,
  elevated: SUPERFICIE,
  destructive: PELIGRO,
  "destructive-soft": PELIGRO_SUAVE,
  // `ghost` y `link` no llegan acá: StudioButton los deja como están.
  ghost: SUPERFICIE,
  link: SUPERFICIE,
};

/* Altos de la librería: 32, 40 y 48 px. Los de 36 y 40 de Studio pasan a 40; los táctiles, a 48. */
const TAM_BOTON: Record<NonNullable<StudioButtonProps["size"]>, "sm" | "md" | "lg"> = {
  sm: "sm",
  default: "md",
  lg: "md",
  icon: "md",
  quick: "lg",
  touch: "lg",
};

export function BotonVidrio({
  variant = "default",
  size = "default",
  loading = false,
  done = false,
  block = false,
  disabled,
  className,
  children,
  type = "button",
  ...resto
}: StudioButtonProps & { ref?: React.Ref<HTMLButtonElement> }) {
  return (
    <>
      <HojaVidrio />
      <GlassButton
      {...(resto as Record<string, unknown>)}
      type={type}
      material="tinted"
      size={TAM_BOTON[size]}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-hecho={done || undefined}
      data-variante={variant}
      className={cn(
        AMBITO_VIDRIO,
        "s-vidrio-boton",
        COLOR_BOTON[variant],
        size === "icon" && "w-10 px-0",
        block && "w-full",
        className,
      )}
    >
      {loading ? <span className="s-vidrio-gira" aria-hidden="true" /> : null}
      {children}
      </GlassButton>
    </>
  );
}

export function PestanasVidrio<T extends string = string>({
  value,
  onChange,
  options,
  size = "md",
  className,
  name,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: StudioTabsProps<T>) {
  const opciones = options.map((opcion) => {
    const o = typeof opcion === "string" ? { value: opcion as T, label: opcion as React.ReactNode } : opcion;
    const testId = "testId" in o && o.testId ? o.testId : dataTestId ? `${dataTestId}-${o.value}` : undefined;
    return {
      value: o.value,
      icon: "icon" in o ? o.icon : undefined,
      label: (
        <span data-testid={testId} className="inline-flex items-center gap-1.5">
          {o.label}
          {"badge" in o && o.badge != null ? <span className="s-vidrio-cuenta">{o.badge}</span> : null}
        </span>
      ),
    };
  });
  return (
    <div data-testid={dataTestId} className={cn(AMBITO_VIDRIO, "s-vidrio-caja", className)}>
      <HojaVidrio />
      <GlassTabs<T>
        aria-label={ariaLabel ?? ""}
        value={value}
        onValueChange={onChange}
        options={opciones}
        size={size}
        name={name}
        highlightClassName="bg-[var(--s-lens)]"
        className="text-[var(--s-fg)]"
      />
    </div>
  );
}

export function KpiVidrio({
  label,
  periodo,
  value,
  subtitle,
  onClick,
  className,
  testId,
  valueTestId,
  title,
  compact = false,
  tone = "default",
  destacado = false,
  children,
}: StudioKpiProps) {
  const accion = Boolean(onClick);
  // Sin dato («—») la tarjeta no va de tinta: no hay cifra que destacar.
  const deTinta = destacado && tone !== "muted";
  const cifraSimple = typeof value === "string" || typeof value === "number";
  return (
    <>
      <HojaVidrio />
      <GlassCard
      material="tinted"
      data-testid={testId}
      title={title}
      onClick={onClick}
      role={accion ? "button" : undefined}
      tabIndex={accion ? 0 : undefined}
      onKeyDown={
        accion
          ? (e: React.KeyboardEvent<HTMLDivElement>) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick?.();
              }
            }
          : undefined
      }
      className={cn(
        AMBITO_VIDRIO,
        "s-vidrio-kpi rounded-2xl px-4 py-3.5",
        deTinta ? TINTA : SUPERFICIE,
        deTinta && "s-vidrio-kpi--tinta",
        compact && "s-vidrio-kpi--compacto",
        tone === "danger" && "s-vidrio-kpi--peligro",
        tone === "muted" && "s-vidrio-kpi--sin-dato",
        accion && "cursor-pointer",
        className,
      )}
    >
      <div className="s-vidrio-kpi__cab">
        <span className="s-vidrio-kpi__rotulo">{label}</span>
        {periodo ? <span className="s-vidrio-kpi__periodo">{periodo}</span> : null}
      </div>
      <div data-testid={valueTestId} className="s-t-metric s-vidrio-kpi__cifra">
        {cifraSimple ? <GlassSwap>{value}</GlassSwap> : value}
      </div>
      {subtitle ? <div className="s-vidrio-kpi__pie">{subtitle}</div> : null}
      {children}
      </GlassCard>
    </>
  );
}

export function CampoVidrio({
  value,
  onValueChange,
  busqueda = false,
  clearLabel = "Limpiar búsqueda",
  size = "md",
  className,
  ...resto
}: Omit<StudioInputProps, "children" | "inputRef"> & { ref?: React.Ref<HTMLInputElement> }) {
  return (
    <>
      <HojaVidrio />
      <GlassInput
      {...resto}
      material="tinted"
      size={size}
      value={value}
      onValueChange={(v: string) => onValueChange(v)}
      clearable={busqueda}
      clearLabel={clearLabel}
      start={busqueda ? <Search className="size-4 opacity-60" /> : undefined}
      className={cn(AMBITO_VIDRIO, SUPERFICIE, className)}
      />
    </>
  );
}

export function SelectorVidrio({
  value,
  onValueChange,
  options,
  "aria-label": ariaLabel,
  placeholder,
  disabled,
  name,
  className,
  "data-testid": dataTestId,
}: Omit<StudioSelectProps, "children">) {
  return (
    <div data-testid={dataTestId} className={cn(AMBITO_VIDRIO, "s-vidrio-caja s-vidrio-caja--llena", className)}>
      <HojaVidrio />
      <GlassSelect
        label={<span className="sr-only">{ariaLabel}</span>}
        value={value}
        onValueChange={(v: string | null) => {
          if (v !== null) onValueChange(v);
        }}
        options={options.map((o) => ({ value: o.value, label: o.label, disabled: o.disabled }))}
        placeholder={placeholder}
        disabled={disabled}
        name={name}
        // Fila de 40 px (decisión de diseño): la librería trae el selector en 48.
        className="w-full gap-0! text-[var(--s-fg)] [&_[data-glass-host]]:h-10! [&_[data-glass-host]]:text-sm! [&_[data-glass-host]]:font-semibold!"
      />
    </div>
  );
}

export function BuscadorVidrio({
  label,
  placeholder,
  layers,
  onAction,
  material = "clear",
  empty,
  className,
}: Omit<StudioSearchProps, "children">) {
  return (
    <div className={cn(AMBITO_VIDRIO, "s-vidrio-caja", className)}>
      <HojaVidrio />
      <GlassSearch
        label={label}
        placeholder={placeholder}
        layers={layers}
        onAction={onAction}
        material={material}
        empty={empty}
        className={cn("w-full text-[var(--s-fg)]", material === "tinted" && "bg-[var(--s-surface)]")}
      />
    </div>
  );
}
