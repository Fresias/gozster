/**
 * GOZS-1380 · Con «reducir movimiento», una transición de vista de Studio no deja animaciones en `<html>`.
 *
 * El CSS (09-movimiento-reducido.css) ya deja sin animación los `::view-transition-*`, pero React crea por su
 * cuenta animaciones de 0 ms con `fill: forwards` sobre `<html>` (`element.animate` en
 * `::view-transition-group(root)` y `::view-transition` cuando cancela la captura de la raíz). Como Studio pone
 * `view-transition-name: none` en la raíz, React no las encuentra al terminar y no las cancela: quedan para
 * siempre en `document.getAnimations()`, y el criterio «0 animaciones» no se cumple.
 *
 * La transición sigue ocurriendo (los tipos, como `ficha-entra`, se siguen declarando); solo se cancelan las
 * animaciones ya terminadas de `::view-transition-*` cuando la transición termina y no hay otra en curso.
 */
export const CONSULTA_MOVIMIENTO_REDUCIDO = "(prefers-reduced-motion: reduce)";

type IniciarTransicion = (arg?: unknown) => ViewTransition;

/** Cancela las animaciones terminadas de `::view-transition-*`. Devuelve cuántas canceló. */
export function cancelarResidualesTransicionVista(doc: Document): number {
  let enCurso = false;
  try {
    enCurso = doc.documentElement.matches(":active-view-transition");
  } catch {
    // Sin soporte del selector: no hay forma de saberlo; se limpia igual.
  }
  if (enCurso) return 0;
  let n = 0;
  for (const a of doc.getAnimations()) {
    const pseudo = (a.effect as KeyframeEffect | null)?.pseudoElement ?? "";
    if (a.playState === "finished" && pseudo.startsWith("::view-transition")) {
      a.cancel();
      n++;
    }
  }
  return n;
}

/**
 * Mientras «reducir movimiento» esté activo, envuelve `document.startViewTransition` para limpiar al terminar.
 * Devuelve la función que quita el envoltorio (al desmontar Studio).
 */
export function limpiarTransicionesVistaSiReduce(doc: Document, win: Window): () => void {
  const mq = typeof win.matchMedia === "function" ? win.matchMedia(CONSULTA_MOVIMIENTO_REDUCIDO) : null;
  const original = (doc as { startViewTransition?: IniciarTransicion }).startViewTransition;
  if (!mq || typeof original !== "function") return () => {};

  const envuelta: IniciarTransicion = (arg) => {
    const t = original.call(doc, arg);
    t.finished.finally(() => cancelarResidualesTransicionVista(doc)).catch(() => {});
    return t;
  };
  let puesta = false;
  const quitar = () => {
    if (!puesta) return;
    if ((doc as { startViewTransition?: unknown }).startViewTransition === envuelta) {
      delete (doc as { startViewTransition?: unknown }).startViewTransition;
    }
    puesta = false;
  };
  const aplicar = () => {
    if (mq.matches && !puesta) {
      Object.defineProperty(doc, "startViewTransition", { value: envuelta, configurable: true, writable: true });
      puesta = true;
      // Lo que ya dejó una transición anterior (por ejemplo, al cargar) también se limpia.
      cancelarResidualesTransicionVista(doc);
    } else if (!mq.matches) {
      quitar();
    }
  };

  aplicar();
  mq.addEventListener("change", aplicar);
  return () => {
    mq.removeEventListener("change", aplicar);
    quitar();
  };
}
