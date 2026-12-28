"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useEnDialogo } from "@/components/ui/en-dialogo";
import { useModuloVidrio } from "./contexto";
import type { StudioButtonProps } from "./tipos";

/** Variantes que son texto sin cuerpo: no llevan vidrio y quedan como están. */
const SIN_VIDRIO: ReadonlySet<StudioButtonProps["variant"]> = new Set(["ghost", "link"]);

const CONSULTA_MOVIL = "(max-width: 767px)";

/** true solo bajo 768 px. En el servidor (y al hidratar) devuelve false: se conserva el HTML de siempre. */
export function useEsMovil(): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
      const mq = window.matchMedia(CONSULTA_MOVIL);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(CONSULTA_MOVIL).matches,
    () => false,
  );
}

const BotonSegunVidrio = React.forwardRef<HTMLButtonElement, StudioButtonProps>((props, ref) => {
  const enDialogo = useEnDialogo();
  const esMovil = useEsMovil();
  const vidrio = useModuloVidrio();
  if (!vidrio || SIN_VIDRIO.has(props.variant) || (enDialogo && esMovil)) return <Button ref={ref} {...props} />;
  return <vidrio.BotonVidrio ref={ref} {...props} />;
});
BotonSegunVidrio.displayName = "BotonSegunVidrio";

/**
 * Botón de Studio. Con el vidrio apagado es `Button`, sin ningún cambio. Con el vidrio prendido es
 * un `GlassButton` teñido con los tokens de Studio: `default` va de tinta, el resto de superficie.
 * GOZS-1689: dentro de un diálogo en celular (< 768 px) la lente WebGL dejaba un halo blanco fuera
 * de la forma del botón (iOS): ahí se dibuja `Button` plano, con las mismas props y `data-testid`.
 * Con `plano` (lo que se repite por fila o tarjeta) es `Button` siempre, sin mirar el modo ni la ventana.
 */
export const StudioButton = React.forwardRef<HTMLButtonElement, StudioButtonProps>(({ plano = false, ...props }, ref) =>
  plano ? <Button ref={ref} {...props} /> : <BotonSegunVidrio ref={ref} {...props} />,
);

StudioButton.displayName = "StudioButton";
