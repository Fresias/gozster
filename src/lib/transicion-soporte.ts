/**
 * GOZS-1384: las transiciones de vista de Studio se escriben por clase (`::view-transition-old(.s-vt-pagina)`,
 * `view-transition-class`) y por tipo (`:active-view-transition-type(...)`). Un navegador que tiene
 * `document.startViewTransition` pero no alguna de esas dos piezas cae en el fundido por defecto: las dos
 * capturas se mezclan con `plus-lighter` y la página vieja y la nueva se ven a la vez. Es mejor no animar.
 *
 * React llama a `document.startViewTransition` dentro de un `try`: si lanza, aplica el cambio en el momento,
 * sin transición. Por eso alcanza con taparla en el documento.
 *
 * WebKit (Safari y cualquier navegador de iOS) queda afuera aunque soporte todo: en el iPhone la página vieja y la
 * nueva se ven superpuestas al cambiar de sección (IMG_8482/8483, y IMG_8491 con la raíz capturada de GOZS-1384), y
 * el WebKit de Playwright en Windows no pinta las imágenes ::view-transition-new, así que no hay cómo validarlo en
 * CI. Hasta validarlo en un WebKit que pinte (Safari de macOS o el iPhone), en WebKit no se anima.
 */

type CssSupports = Pick<typeof CSS, "supports">;

/**
 * WebKit por el user agent: AppleWebKit sin un motor Blink (Chrome/Chromium/Edge/Opera/Android). Chrome y Firefox
 * de iOS (CriOS, FxiOS) son WebKit y quedan adentro.
 */
export function esWebKit(ua: string): boolean {
  return /AppleWebKit\//.test(ua) && !/(Chrome|Chromium|Edg|OPR|Android)\//.test(ua);
}

/**
 * Lo que usa Studio: la API, la clase (como propiedad CSS y como la escribe React, `style.viewTransitionClass`) y el
 * tipo, en un motor donde se validó que se pinta bien (no WebKit, ver arriba).
 */
export function soportaTransicionesDeStudio(doc: Document, css: CssSupports, ua: string): boolean {
  if (typeof doc.startViewTransition !== "function" || esWebKit(ua)) return false;
  return (
    css.supports("view-transition-class", "a") &&
    "viewTransitionClass" in doc.documentElement.style &&
    css.supports("selector(:active-view-transition-type(a))")
  );
}

/** Si falta algo, deja `startViewTransition` lanzando en este documento. Devuelve `true` si la desactivó. */
export function desactivarTransicionesSinSoporte(doc: Document, css: CssSupports, ua: string): boolean {
  if (typeof doc.startViewTransition !== "function" || soportaTransicionesDeStudio(doc, css, ua)) return false;
  Object.defineProperty(doc, "startViewTransition", {
    configurable: true,
    writable: true,
    value: () => {
      throw new DOMException("Transiciones de vista sin soporte validado: el cambio va sin animar.", "NotSupportedError");
    },
  });
  return true;
}
