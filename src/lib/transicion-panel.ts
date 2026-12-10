import { addTransitionType, startTransition } from "react";

/**
 * GOZS-1378 (F3, fila 16): elegir otra clase cambia el panel de detalle de la Agenda con una transición de
 * vista de tipo `panel` (ficha 07: lo viejo se funde en 120 ms; lo nuevo sube 350 ms desde los 80 ms, «Entra»).
 *
 * El cambio va dentro de `startTransition` + `addTransitionType` para que React dispare el `<ViewTransition>`
 * del panel. Un `setState` fuera de la Transition cambia el panel sin animación.
 */
export const TIPO_PANEL = "panel";

/** Media query en la que el panel de detalle queda al lado de la grilla (Tailwind `xl` en semana, `lg` en día). */
export const PANEL_AL_LADO: Record<"semana" | "dia", string> = {
  semana: "(min-width: 1280px)",
  dia: "(min-width: 1024px)",
};

export function cambiarPanel(aplicar: () => void): void {
  startTransition(() => {
    addTransitionType(TIPO_PANEL);
    aplicar();
  });
}
