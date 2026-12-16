/** Tope: si el navegador no pinta un cuadro (pestaña en segundo plano, nada que dibujar), igual corre. */
const TOPE_MS = 50;

/**
 * GOZS-1581 (ADR-007 T10g): corre `fn` una vez, en una tarea después del próximo pintado. El callback de
 * `requestAnimationFrame` corre justo antes de pintar; la tarea que agenda, después. Para sacar del
 * camino del clic lo que la sección nueva no necesita para verse (escribir la URL, arrancar una
 * lectura). Devuelve con qué cancelarlo.
 */
export function despuesDelPintado(fn: () => void): () => void {
  let hecho = false;
  const correr = () => {
    if (hecho) return;
    hecho = true;
    cancelar();
    fn();
  };
  const tope = setTimeout(correr, TOPE_MS);
  let tarea: ReturnType<typeof setTimeout> | null = null;
  const cuadro =
    typeof window !== "undefined" && typeof window.requestAnimationFrame === "function"
      ? window.requestAnimationFrame(() => {
          tarea = setTimeout(correr, 0);
        })
      : null;
  function cancelar() {
    clearTimeout(tope);
    if (cuadro !== null) window.cancelAnimationFrame(cuadro);
    if (tarea !== null) clearTimeout(tarea);
  }
  return () => {
    hecho = true;
    cancelar();
  };
}
