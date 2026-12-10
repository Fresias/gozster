/**
 * GOZS-1384: las transiciones de vista de Studio se escriben por clase (`::view-transition-old(.s-vt-pagina)`,
 * `view-transition-class`) y por tipo (`:active-view-transition-type(...)`). Un navegador que tiene
 * `document.startViewTransition` pero no alguna de esas dos piezas cae en el fundido por defecto: las dos
 * capturas se mezclan con `plus-lighter` y la página vieja y la nueva se ven a la vez. Es mejor no animar.
 *
 * React llama a `document.startViewTransition` dentro de un `try`: si lanza, aplica el cambio en el momento,
 * sin transición. Por eso alcanza con taparla en el documento.
 */

type CssSupports = Pick<typeof CSS, "supports">;

/** Lo que usa Studio: la API, la clase (como propiedad CSS y como la escribe React, `style.viewTransitionClass`) y el tipo. */
export function soportaTransicionesDeStudio(doc: Document, css: CssSupports): boolean {
  if (typeof doc.startViewTransition !== "function") return false;
  return (
    css.supports("view-transition-class", "a") &&
    "viewTransitionClass" in doc.documentElement.style &&
    css.supports("selector(:active-view-transition-type(a))")
  );
}

/** Si falta algo, deja `startViewTransition` lanzando en este documento. Devuelve `true` si la desactivó. */
export function desactivarTransicionesSinSoporte(doc: Document, css: CssSupports): boolean {
  if (typeof doc.startViewTransition !== "function" || soportaTransicionesDeStudio(doc, css)) return false;
  Object.defineProperty(doc, "startViewTransition", {
    configurable: true,
    writable: true,
    value: () => {
      throw new DOMException("Transiciones de vista sin soporte completo: el cambio va sin animar.", "NotSupportedError");
    },
  });
  return true;
}
