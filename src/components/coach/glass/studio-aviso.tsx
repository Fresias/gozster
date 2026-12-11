"use client";

import * as React from "react";
import { toast } from "@/components/ui/toast";
import { useVidrio } from "./contexto";
import type { StudioAvisoProps } from "./tipos";

/**
 * Aviso flotante que una pantalla dibuja por su cuenta (su propio estado, su propio `<Toast>`).
 * Con el vidrio apagado es ese `<Toast>`, sin cambios. Con el vidrio prendido no dibuja nada acá:
 * manda el texto a los avisos de Studio (`StudioToaster`), que lo muestran en vidrio abajo a la derecha.
 */
export function StudioAviso({ titulo, mensaje, variante = "success", children }: StudioAvisoProps) {
  const vidrio = useVidrio();
  React.useEffect(() => {
    if (!vidrio) return;
    toast(mensaje ? `${titulo}. ${mensaje}` : titulo, { variant: variante });
  }, [vidrio, titulo, mensaje, variante]);
  return vidrio ? null : <>{children}</>;
}
