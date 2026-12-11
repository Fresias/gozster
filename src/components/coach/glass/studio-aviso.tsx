"use client";

import * as React from "react";
import { toast } from "@/components/ui/toast";
import { useVidrio } from "./contexto";
import type { StudioAvisoProps } from "./tipos";

/** Título y mensaje en una sola frase. «¡Listo!» ya cierra la suya: el punto va solo si el título no trae su signo. */
export function textoAviso(titulo: string, mensaje?: string): string {
  const t = titulo.trim();
  if (!mensaje) return t;
  return `${t}${/[.!?…]$/.test(t) ? " " : ". "}${mensaje}`;
}

/**
 * Aviso flotante que una pantalla dibuja por su cuenta (su propio estado, su propio `<Toast>`).
 * Con el vidrio apagado es ese `<Toast>`, sin cambios. Con el vidrio prendido no dibuja nada acá:
 * manda el texto a los avisos de Studio (`StudioToaster`), que lo muestran en vidrio abajo a la derecha.
 */
export function StudioAviso({ titulo, mensaje, variante = "success", children }: StudioAvisoProps) {
  const vidrio = useVidrio();
  React.useEffect(() => {
    if (!vidrio) return;
    toast(textoAviso(titulo, mensaje), { variant: variante });
  }, [vidrio, titulo, mensaje, variante]);
  return vidrio ? null : <>{children}</>;
}
