"use client";

import * as React from "react";
import { IconButton } from "@/components/ui/icon-button";
import { useModuloVidrio } from "./contexto";
import type { StudioIconButtonProps } from "./tipos";

/**
 * Botón de solo ícono de Studio. Con el vidrio apagado es `IconButton`, sin ningún cambio. Con el
 * vidrio prendido, el de contorno pasa a vidrio; el `ghost` no tiene cuerpo y queda como está.
 */
export const StudioIconButton = React.forwardRef<HTMLButtonElement, StudioIconButtonProps>((props, ref) => {
  const vidrio = useModuloVidrio();
  if (!vidrio || props.variant !== "outline") return <IconButton ref={ref} {...props} />;
  return <vidrio.BotonIconoVidrio ref={ref} {...props} />;
});

StudioIconButton.displayName = "StudioIconButton";
