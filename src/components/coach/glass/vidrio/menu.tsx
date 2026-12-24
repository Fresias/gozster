"use client";

import * as React from "react";
import { GlassButtonGroup, GlassButtonGroupItem } from "@/components/liquid-glass/glass-button-group";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from "@/components/liquid-glass/glass-dropdown-menu";
import {
  GlassMenu,
  GlassMenuCheckboxItem,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuItem,
  GlassMenuLabel,
  GlassMenuSeparator,
  GlassMenuTrigger,
} from "@/components/liquid-glass/glass-menu";
import { MoreHorizontal } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { AMBITO_VIDRIO } from "../interruptor";
import { HojaVidrio } from "./estilo";
import type {
  StudioMenuCheckboxItemProps,
  StudioMenuContentProps,
  StudioMenuItemProps,
  StudioMenuParteProps,
  StudioMenuProps,
  StudioMenuTriggerProps,
  StudioRowActionsProps,
} from "../tipos";

// Los menús van con `modal={false}`, como el de siempre: un clic afuera cierra el menú y además hace lo suyo.
export function MenuVidrio({ open, onOpenChange, children }: StudioMenuProps) {
  return (
    <div className={cn(AMBITO_VIDRIO, "s-vidrio-caja")}>
      <HojaVidrio />
      <GlassMenu modal={false} open={open} onOpenChange={(abierto: boolean) => onOpenChange?.(abierto)}>
        {children}
      </GlassMenu>
    </div>
  );
}

export function MenuDisparadorVidrio({
  children,
  forma = "boton",
  className,
  ...resto
}: StudioMenuTriggerProps) {
  return (
    <GlassMenuTrigger
      {...resto}
      // La librería trae el disparador en 48 px: el alto sale de `data-alto`.
      data-alto="md"
      data-cuadrado={forma === "icono" || undefined}
      className={cn(
        "s-vidrio-boton text-sm! text-[var(--s-fg)]",
        forma === "icono" ? "px-0!" : "px-4!",
        className,
      )}
    >
      {children}
    </GlassMenuTrigger>
  );
}

export function MenuContenidoVidrio({ children, align = "end", className, ...resto }: StudioMenuContentProps) {
  return (
    <GlassMenuContent {...resto} align={align} className={cn("min-w-52 text-[var(--s-fg)]", className)}>
      {children}
    </GlassMenuContent>
  );
}

export function MenuItemVidrio({ children, onSelect, variant = "default", ...resto }: StudioMenuItemProps) {
  return (
    <GlassMenuItem {...resto} destructive={variant === "destructive"} onSelect={() => onSelect?.()}>
      {children}
    </GlassMenuItem>
  );
}

export function MenuCasillaVidrio({ children, checked, onCheckedChange, ...resto }: StudioMenuCheckboxItemProps) {
  const valor = React.useId();
  return (
    <GlassMenuCheckboxItem
      {...resto}
      value={valor}
      checked={checked}
      onCheckedChange={(marcada: boolean) => onCheckedChange(marcada)}
    >
      {children}
    </GlassMenuCheckboxItem>
  );
}

const DentroDeGrupo = React.createContext(false);

/** La librería exige que el rótulo viva dentro de un grupo; el de siempre no. Suelto, se le arma el suyo. */
export function MenuRotuloVidrio({ children, className }: StudioMenuParteProps) {
  const enGrupo = React.useContext(DentroDeGrupo);
  const rotulo = <GlassMenuLabel className={className}>{children}</GlassMenuLabel>;
  return enGrupo ? rotulo : <GlassMenuGroup>{rotulo}</GlassMenuGroup>;
}

export function MenuSeparadorVidrio({ className }: StudioMenuParteProps) {
  return <GlassMenuSeparator className={className} />;
}

export function MenuGrupoVidrio({ children, className }: StudioMenuParteProps) {
  return (
    <DentroDeGrupo.Provider value={true}>
      <GlassMenuGroup className={className}>{children}</GlassMenuGroup>
    </DentroDeGrupo.Provider>
  );
}

/** Grupo de acciones de una fila: los íconos muestran su palabra al señalarlos; el resto va en los tres puntos. */
export function AccionesFilaVidrio({
  "aria-label": ariaLabel,
  acciones,
  menu,
  etiquetaMenu = "Más acciones",
  nombres = false,
  onMenuAbierto,
}: Pick<StudioRowActionsProps, "aria-label" | "acciones" | "menu" | "etiquetaMenu" | "nombres"> & {
  onMenuAbierto?: (abierto: boolean) => void;
}) {
  const grupo = (
    <GlassButtonGroup
      size="sm"
      aria-label={ariaLabel}
      className="bg-[var(--s-surface)] text-[var(--s-fg)]"
      style={nombres ? ({ "--glass-open": 1 } as React.CSSProperties) : undefined}
    >
      {acciones.map((a) => (
        <GlassButtonGroupItem
          key={a.id}
          reveal={a.etiqueta}
          disabled={a.deshabilitada}
          {...(a["aria-label"] ? { "aria-label": a["aria-label"] } : undefined)}
          data-accion={a["data-accion"]}
          data-testid={a["data-testid"]}
          onClick={a.onSelect}
        >
          {a.icono}
        </GlassButtonGroupItem>
      ))}
      {menu && menu.length > 0 ? (
        <GlassDropdownMenuTrigger asChild>
          <GlassButtonGroupItem aria-label={etiquetaMenu}>
            <MoreHorizontal />
          </GlassButtonGroupItem>
        </GlassDropdownMenuTrigger>
      ) : null}
    </GlassButtonGroup>
  );
  if (!menu || menu.length === 0) {
    return (
      <>
        <HojaVidrio />
        {grupo}
      </>
    );
  }
  const hayDestructiva = menu.some((m) => m.destructiva);
  return (
    <GlassDropdownMenu modal={false} onOpenChange={(abierto: boolean) => onMenuAbierto?.(abierto)}>
      <HojaVidrio />
      {grupo}
      <GlassDropdownMenuContent align="end" className="min-w-52 text-[var(--s-fg)]">
        {menu
          .filter((m) => !m.destructiva)
          .map((m) => (
            <GlassDropdownMenuItem key={m.id} disabled={m.deshabilitada} data-testid={m["data-testid"]} onSelect={() => m.onSelect()}>
              {m.icono}
              {m.etiqueta}
            </GlassDropdownMenuItem>
          ))}
        {hayDestructiva && menu.some((m) => !m.destructiva) ? <GlassDropdownMenuSeparator /> : null}
        {menu
          .filter((m) => m.destructiva)
          .map((m) => (
            <GlassDropdownMenuItem key={m.id} destructive disabled={m.deshabilitada} data-testid={m["data-testid"]} onSelect={() => m.onSelect()}>
              {m.icono}
              {m.etiqueta}
            </GlassDropdownMenuItem>
          ))}
      </GlassDropdownMenuContent>
    </GlassDropdownMenu>
  );
}
