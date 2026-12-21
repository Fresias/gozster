"use client";

import * as React from "react";
// La pieza se importa de su archivo, no del índice de la librería: así no viaja lo que no se usa.
import {
  GlassAccordion,
  GlassAccordionClose,
  GlassAccordionContent,
  GlassAccordionItem,
  GlassAccordionList,
  GlassAccordionTrigger,
} from "@/components/liquid-glass/glass-accordion";
import { cn } from "@/lib/utils";
import { AMBITO_VIDRIO } from "../interruptor";
import { HojaVidrio } from "./estilo";
import type { StudioAccordionProps } from "../tipos";

/**
 * `StudioAccordion` con el vidrio prendido (GOZS-1698): pastillas de vidrio (`variant="pills"`),
 * varias abiertas a la vez, con los valores por defecto de la librería (tint 0.6, blur 10.25).
 * El vidrio es solo la pastilla: el contenido va sobre `--s-surface`, así las cifras nunca quedan
 * sobre vidrio. El contenido se monta solo al abrir (sin `keepMounted`).
 */
export function AcordeonVidrio({ items, defaultValue, className, "aria-label": ariaLabel }: StudioAccordionProps) {
  return (
    <div className={cn(AMBITO_VIDRIO, "s-vidrio-caja", className)}>
      <HojaVidrio />
      <GlassAccordion variant="pills" multiple collapsible defaultValue={[...(defaultValue ?? [])]} aria-label={ariaLabel}>
        <GlassAccordionList className="w-full">
          {items.map((item) => (
            <GlassAccordionItem key={item.value} value={item.value} data-testid={item["data-testid"]}>
              <GlassAccordionTrigger className="text-[var(--s-fg)] [touch-action:manipulation] [-webkit-tap-highlight-color:transparent] select-none">
                {item.trigger}
              </GlassAccordionTrigger>
              <GlassAccordionContent className="p-2!">
                <div className="flex flex-col gap-2">
                  <div className="px-2 pt-1 text-[var(--s-fg)]">{item.trigger}</div>
                  <div className="rounded-[var(--s-r-lg)] bg-[var(--s-surface)] text-[var(--s-fg)]">{item.content}</div>
                </div>
              </GlassAccordionContent>
            </GlassAccordionItem>
          ))}
        </GlassAccordionList>
        <GlassAccordionClose aria-label="Cerrar ejercicios abiertos" />
      </GlassAccordion>
    </div>
  );
}
