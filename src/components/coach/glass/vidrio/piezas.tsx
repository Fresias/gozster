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
import { cambiarConDireccion } from "@/lib/transicion-pestana";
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

/* El alto lo ponen los tokens de Studio (`data-alto` en 14-vidrio.css): 32, 36 y 40 px con mouse, 48 con
   dedo, como en `s-btn`. De la librería queda el resto de su talla (relleno, texto, íconos). */
const ALTO_BOTON: Record<NonNullable<StudioButtonProps["size"]>, "sm" | "md" | "lg"> = {
  sm: "sm",
  default: "md",
  icon: "md",
  lg: "lg",
  quick: "lg",
  touch: "lg",
};

const ALTO_CAMPO: Record<NonNullable<StudioInputProps["size"]>, string> = {
  sm: "s-vidrio-campo--sm",
  md: "s-vidrio-campo--md",
  lg: "s-vidrio-campo--lg",
};

export function BotonVidrio({
  variant = "default",
  size = "default",
  loading = false,
  done = false,
  error = false,
  block = false,
  disabled,
  className,
  children,
  type = "button",
  ...resto
}: StudioButtonProps & { ref?: React.Ref<HTMLButtonElement> }) {
  // Falló (K1): como en `Button`, la marca no se pone mientras corre el reintento. El vidrio «tinted» toma el
  // fondo de la clase, así que el color del error entra por la clase y no por una regla aparte.
  const fallo = error && !loading;
  return (
    <>
      <HojaVidrio />
      <GlassButton
      {...(resto as Record<string, unknown>)}
      type={type}
      material="tinted"
      size={ALTO_BOTON[size] === "sm" ? "sm" : "md"}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-hecho={done || undefined}
      data-error={fallo || undefined}
      data-variante={variant}
      data-alto={ALTO_BOTON[size]}
      data-cuadrado={size === "icon" || undefined}
      className={cn(
        AMBITO_VIDRIO,
        "s-vidrio-boton",
        fallo ? PELIGRO_SUAVE : COLOR_BOTON[variant],
        size === "icon" && "px-0",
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
    <div data-testid={dataTestId} data-alto={size} className={cn(AMBITO_VIDRIO, "s-vidrio-caja s-vidrio-pestanas", className)}>
      <HojaVidrio />
      <GlassTabs<T>
        aria-label={ariaLabel ?? ""}
        value={value}
        // Igual que `Segmented`: el panel entra desde el lado de la opción elegida (GOZS-1376). Sin el tipo
        // `segmentado`, que es de la pastilla: acá la marca es la lente, que se mueve sola.
        onValueChange={(nuevo) => cambiarConDireccion(opciones.map((o) => o.value), value, nuevo, () => onChange(nuevo))}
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
        "s-vidrio-kpi rounded-xl px-4 py-3.5",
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

/** Sombra de los campos: la de la librería (una mancha de 40 px) sobra ahora que el borde se ve. */
const SOMBRA_CAMPO = { shadow: 0.7, shadowSoftness: 1.2, shadowOffset: 0.7 };

export function CampoVidrio({
  value,
  onValueChange,
  busqueda = false,
  clearLabel = "Limpiar búsqueda",
  size = "md",
  className,
  ...resto
}: Omit<StudioInputProps, "inputRef"> & { ref?: React.Ref<HTMLInputElement> }) {
  return (
    <>
      <HojaVidrio />
      <GlassInput
      {...resto}
      material="tinted"
      optics={SOMBRA_CAMPO}
      size={size}
      value={value}
      onValueChange={(v: string) => onValueChange(v)}
      clearable={busqueda}
      clearLabel={clearLabel}
      start={busqueda ? <Search className="size-4 opacity-60" /> : undefined}
      // Lo que no es `className` va al <input> de adentro: el alto del cuerpo se elige por clase.
      className={cn(AMBITO_VIDRIO, "s-vidrio-campo", ALTO_CAMPO[size], SUPERFICIE, className)}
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
  size = "lg",
  className,
  "data-testid": dataTestId,
}: StudioSelectProps) {
  const opciones = options.map((o) =>
    typeof o === "string" ? { value: o, label: o } : { value: o.value, label: o.label, disabled: o.disabled },
  );
  // Como en el `<select>`: el texto de «sin elegir» es la primera opción, así se puede volver a él.
  if (placeholder !== undefined && !opciones.some((o) => o.value === "")) opciones.unshift({ value: "", label: placeholder });
  return (
    <div data-testid={dataTestId} data-alto={size} className={cn(AMBITO_VIDRIO, "s-vidrio-caja s-vidrio-caja--llena s-vidrio-selector", className)}>
      <HojaVidrio />
      <GlassSelect
        label={<span className="sr-only">{ariaLabel}</span>}
        value={value}
        onValueChange={(v: string | null) => {
          if (v !== null) onValueChange(v);
        }}
        options={opciones}
        placeholder={placeholder}
        disabled={disabled}
        name={name}
        // La librería trae el selector en 48 px: el alto sale de `data-alto`.
        className="w-full gap-0! text-[var(--s-fg)] [&_[data-glass-host]]:gap-2! [&_[data-glass-host]]:text-sm! [&_[data-glass-host]]:font-semibold!"
      />
    </div>
  );
}

const CONSULTA_DEDO = "(pointer: coarse)";

/** Alto del buscador del encabezado, el de sus vecinos: 36 px con mouse y 48 con dedo (`--s-h-md`). */
function useAltoBuscador(): number {
  return React.useSyncExternalStore(
    (alCambiar) => {
      const mq = window.matchMedia?.(CONSULTA_DEDO);
      mq?.addEventListener("change", alCambiar);
      return () => mq?.removeEventListener("change", alCambiar);
    },
    () => (window.matchMedia?.(CONSULTA_DEDO).matches ? 48 : 36),
    () => 36,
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
  const alto = useAltoBuscador();
  const caja = React.useRef<HTMLDivElement>(null);
  const [filo, setFilo] = React.useState("");
  // El motor resuelve los colores fuera del ámbito de Studio: el token se le pasa ya resuelto, y otra vez al cambiar de tema.
  React.useLayoutEffect(() => {
    const leer = () => {
      if (caja.current) setFilo(getComputedStyle(caja.current).getPropertyValue("--s-vidrio-filo").trim());
    };
    leer();
    const tema = new MutationObserver(leer);
    tema.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => tema.disconnect();
  }, []);
  const optica = React.useMemo(
    () => ({ ...SOMBRA_CAMPO, outlineAlpha: 0, borderColor: filo, borderAlpha: 1, borderWidth: 1 }),
    [filo],
  );
  return (
    <div ref={caja} className={cn(AMBITO_VIDRIO, "s-vidrio-caja s-vidrio-buscador", className)}>
      <HojaVidrio />
      <GlassSearch
        // Otro alto es otro campo: así no crece a la vista al hidratar en una pantalla táctil.
        key={alto}
        height={alto}
        optics={optica}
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
