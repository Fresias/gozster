"use client";

import * as React from "react";
import { Segmented } from "@/components/ui/segmented";
import { useModuloVidrio } from "./contexto";
import type { StudioTabsProps } from "./tipos";

/**
 * Pestañas / segmentado de Studio. Con el vidrio apagado es `Segmented`, o las pestañas de siempre
 * si llegan como hijo (`TabsList`). Con el vidrio prendido es `GlassTabs` con la lente en `--s-lens`.
 * Si el control o alguna opción está deshabilitado se queda en lo de siempre: la librería no tiene
 * opciones deshabilitadas.
 */
export function StudioTabs<T extends string = string>(props: StudioTabsProps<T>) {
  const vidrio = useModuloVidrio();
  const { children, ...propias } = props;
  const hayDeshabilitada =
    propias.disabled === true || propias.options.some((o) => typeof o !== "string" && o.disabled === true);
  if (!vidrio || hayDeshabilitada) return children !== undefined ? <>{children}</> : <Segmented {...propias} />;
  return <vidrio.PestanasVidrio {...propias} />;
}
