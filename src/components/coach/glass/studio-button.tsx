"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useModuloVidrio } from "./contexto";
import type { StudioButtonProps } from "./tipos";

/** Variantes que son texto sin cuerpo: no llevan vidrio y quedan como están. */
const SIN_VIDRIO: ReadonlySet<StudioButtonProps["variant"]> = new Set(["ghost", "link"]);

/**
 * Botón de Studio. Con el vidrio apagado es `Button`, sin ningún cambio. Con el vidrio prendido es
 * un `GlassButton` teñido con los tokens de Studio: `default` va de tinta, el resto de superficie.
 */
export const StudioButton = React.forwardRef<HTMLButtonElement, StudioButtonProps>((props, ref) => {
  const vidrio = useModuloVidrio();
  if (!vidrio || SIN_VIDRIO.has(props.variant)) return <Button ref={ref} {...props} />;
  return <vidrio.BotonVidrio ref={ref} {...props} />;
});

StudioButton.displayName = "StudioButton";
