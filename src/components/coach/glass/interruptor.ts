/**
 * Interruptor del vidrio (Liquid Glass) de Coach Studio.
 *
 * Apagado por defecto: con el vidrio apagado los envoltorios `Studio*` dibujan los componentes de
 * siempre y no se descarga ni una línea de la librería. Se prende con `NEXT_PUBLIC_STUDIO_GLASS=on`
 * (variable de build). El layout de Studio lo refleja en `data-glass` sobre `.theme-studio`.
 */
export const VIDRIO_POR_ENTORNO = process.env.NEXT_PUBLIC_STUDIO_GLASS === "on";

/** Clase que abre el ámbito de la hoja de Tailwind v4 del vidrio (ver scripts/glass-css.mjs). */
export const AMBITO_VIDRIO = "s-vidrio";
