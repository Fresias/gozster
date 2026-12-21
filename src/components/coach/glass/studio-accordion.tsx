"use client";

import * as React from "react";
import { ChevronDown } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import { useModuloVidrio } from "./contexto";
import type { StudioAccordionProps } from "./tipos";

/**
 * Acordeón de Studio (GOZS-1698). Con el vidrio apagado es un acordeón de siempre: un
 * `<button aria-expanded aria-controls>` por encabezado y su región, que se monta solo al abrir.
 * Con el vidrio prendido es `GlassAccordion` en pastillas, varias abiertas a la vez.
 */
export function StudioAccordion(props: StudioAccordionProps) {
  const vidrio = useModuloVidrio();
  if (vidrio) return <vidrio.AcordeonVidrio {...props} />;
  return <AcordeonPlano {...props} />;
}

function AcordeonPlano({ items, defaultValue, className, "aria-label": ariaLabel }: StudioAccordionProps) {
  const base = React.useId();
  const [abiertos, setAbiertos] = React.useState<ReadonlySet<string>>(() => new Set(defaultValue ?? []));
  const alternar = (value: string) =>
    setAbiertos((prev) => {
      const sig = new Set(prev);
      if (sig.has(value)) sig.delete(value);
      else sig.add(value);
      return sig;
    });

  return (
    <div role="list" aria-label={ariaLabel} className={cn("space-y-2", className)}>
      {items.map((item, i) => {
        const abierto = abiertos.has(item.value);
        const regionId = `${base}-r${i}`;
        const botonId = `${base}-b${i}`;
        return (
          <div
            key={item.value}
            role="listitem"
            data-testid={item["data-testid"]}
            data-abierto={abierto || undefined}
            className="overflow-hidden rounded-[var(--s-r-sm)] border border-[var(--s-line)]"
          >
            <button
              type="button"
              id={botonId}
              aria-expanded={abierto}
              aria-controls={regionId}
              onClick={() => alternar(item.value)}
              className={cn(
                "flex w-full min-h-11 items-center gap-3 bg-[var(--s-surface-2)] px-3 py-2 text-left text-[var(--s-fg)]",
                "select-none [touch-action:manipulation] [-webkit-tap-highlight-color:transparent]",
                "[@media(pointer:coarse)]:min-h-12",
                "[@media(hover:hover)_and_(pointer:fine)]:hover:bg-[var(--s-capa-hover)]",
                "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--s-primary)]",
              )}
            >
              <span className="min-w-0 flex-1">{item.trigger}</span>
              <ChevronDown
                aria-hidden
                className={cn("s-ic s-ic-16 shrink-0 text-[var(--s-fg-3)]", abierto && "rotate-180")}
              />
            </button>
            {/* La región existe siempre (aria-controls apunta a ella); el contenido se monta solo al abrir. */}
            <div
              id={regionId}
              role="region"
              aria-labelledby={botonId}
              hidden={!abierto}
              className="border-t border-[var(--s-line)] bg-[var(--s-surface)]"
            >
              {abierto ? item.content : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
