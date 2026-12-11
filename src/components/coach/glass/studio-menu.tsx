"use client";

import * as React from "react";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useModuloVidrio } from "./contexto";
import type {
  StudioMenuCheckboxItemProps,
  StudioMenuContentProps,
  StudioMenuItemProps,
  StudioMenuParteProps,
  StudioMenuProps,
  StudioMenuTriggerProps,
} from "./tipos";

/**
 * Menú de Studio, con las mismas partes que `DropdownMenu`. Con el vidrio prendido es `GlassMenu`:
 * el botón crece hasta ser el menú. Los ítems avisan con `onSelect` (no reciben el evento).
 */
export function StudioMenu(props: StudioMenuProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <DropdownMenu {...props} />;
  return <vidrio.MenuVidrio {...props} />;
}

export function StudioMenuTrigger({ forma = "boton", claseClasica, className, ...props }: StudioMenuTriggerProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) {
    return (
      <DropdownMenuTrigger
        {...props}
        className={
          claseClasica ?? cn(forma === "icono" ? "s-icon-btn s-icon-btn--contorno" : "s-btn s-btn--contorno", className)
        }
      />
    );
  }
  return <vidrio.MenuDisparadorVidrio forma={forma} className={className} {...props} />;
}

export function StudioMenuContent(props: StudioMenuContentProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <DropdownMenuContent {...props} />;
  return <vidrio.MenuContenidoVidrio {...props} />;
}

export function StudioMenuItem({ onSelect, ...props }: StudioMenuItemProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <DropdownMenuItem {...props} onClick={() => onSelect?.()} />;
  return <vidrio.MenuItemVidrio onSelect={onSelect} {...props} />;
}

export function StudioMenuCheckboxItem(props: StudioMenuCheckboxItemProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <DropdownMenuCheckboxItem {...props} />;
  return <vidrio.MenuCasillaVidrio {...props} />;
}

export function StudioMenuLabel(props: StudioMenuParteProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <DropdownMenuLabel {...props} />;
  return <vidrio.MenuRotuloVidrio {...props} />;
}

export function StudioMenuSeparator({ className }: StudioMenuParteProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <DropdownMenuSeparator className={className} />;
  return <vidrio.MenuSeparadorVidrio className={className} />;
}

export function StudioMenuGroup(props: StudioMenuParteProps) {
  const vidrio = useModuloVidrio();
  if (!vidrio) return <DropdownMenuGroup {...props} />;
  return <vidrio.MenuGrupoVidrio {...props} />;
}
