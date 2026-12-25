"use client";

import * as React from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useModuloVidrio } from "./contexto";
import type { StudioTabsSeccionProps } from "./tipos";

/** Raíz de unas pestañas con paneles: guarda cuál está elegida. Va afuera de `StudioTabsSeccion` y sus paneles. */
export const StudioTabsRaiz = Tabs;

/** Panel de una pestaña. Es contenido: plano con y sin vidrio. */
export const StudioTabsPanel = TabsContent;

/**
 * Tira de pestañas que cambia el panel de abajo (`StudioTabsRaiz` + `StudioTabsPanel`). Con el vidrio apagado
 * es `TabsList`; con el vidrio prendido, `GlassTabs`, que va en un solo renglón: donde los rótulos no entran, `plano`. Para un segmentado sin paneles va `StudioTabs`.
 */
export function StudioTabsSeccion<T extends string = string>({
  value,
  onChange,
  options,
  variante = "subrayado",
  size,
  className,
  plano = false,
  "aria-label": ariaLabel,
  "data-testid": dataTestId,
}: StudioTabsSeccionProps<T>) {
  const vidrio = useModuloVidrio();
  if (vidrio && !plano) {
    return (
      <vidrio.PestanasVidrio
        value={value}
        onChange={onChange}
        size={size}
        aria-label={ariaLabel}
        data-testid={dataTestId}
        options={options.map((o) => ({ value: o.value, label: o.label, badge: o.cuenta, testId: o.testId }))}
      />
    );
  }
  return (
    <TabsList variant={variante === "segmentado" ? "segmented" : "underline"} className={className} data-testid={dataTestId}>
      {options.map((o) => (
        <TabsTrigger key={o.value} value={o.value} data-testid={o.testId} aria-label={o["aria-label"]}>
          {o.label}
          {o.cuenta !== undefined ? (
            <>
              {" "}
              <span className="s-contador">{o.cuenta}</span>
            </>
          ) : null}
        </TabsTrigger>
      ))}
    </TabsList>
  );
}
