"use client";

import * as React from "react";
import { Segmented } from "@/components/ui/segmented";
import { useModuloVidrio } from "./contexto";
import type { StudioTabsProps } from "./tipos";

/**
 * Pestañas / segmentado de Studio. Con el vidrio apagado es `Segmented`. Con el vidrio prendido es
 * `GlassTabs` con la lente en `--s-lens`. Si el control o alguna opción está deshabilitado, o si se repite
 * (`plano`), se queda en `Segmented`: la librería no tiene opciones deshabilitadas.
 */
export function StudioTabs<T extends string = string>(props: StudioTabsProps<T>) {
  const vidrio = useModuloVidrio();
  const { plano = false, ...propias } = props;
  const hayDeshabilitada =
    propias.disabled === true || propias.options.some((o) => typeof o !== "string" && o.disabled === true);
  if (!vidrio || plano || hayDeshabilitada) return <Segmented {...propias} />;
  return <vidrio.PestanasVidrio {...propias} />;
}
