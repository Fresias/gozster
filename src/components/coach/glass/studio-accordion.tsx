"use client";

import * as React from "react";
import { Collapsible } from "@/components/ui/collapsible";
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
  const [abiertos, setAbiertos] = React.useState<ReadonlySet<string>>(() => new Set(defaultValue ?? []));
  const cambiar = (value: string, abierto: boolean) =>
    setAbiertos((prev) => {
      const sig = new Set(prev);
      if (abierto) sig.add(value);
      else sig.delete(value);
      return sig;
    });

  return (
    <div role="list" aria-label={ariaLabel} className={cn("space-y-2", className)}>
      {items.map((item) => {
        const abierto = abiertos.has(item.value);
        return (
          <div key={item.value} role="listitem" data-testid={item["data-testid"]} data-abierto={abierto || undefined}>
            {/* K25 de ui/: el botón con aria-expanded/aria-controls. El contenido se monta solo al abrir. */}
            <Collapsible
              title={item.trigger}
              open={abierto}
              onOpenChange={(sig) => cambiar(item.value, sig)}
              className="s-acordeon-studio"
            >
              {abierto ? item.content : null}
            </Collapsible>
          </div>
        );
      })}
    </div>
  );
}
