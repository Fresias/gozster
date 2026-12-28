import * as React from "react";

type Elemento = React.ReactElement<Record<string, unknown>>;

const esAsync = (f: unknown): f is (p: unknown) => Promise<unknown> =>
  typeof f === "function" && f.constructor.name === "AsyncFunction";

/** Lo que `<ConDatos>` recibe además del contenido: el encabezado de su armazón de carga. */
const DEL_ARMAZON = new Set(["children", "titulo", "descripcion", "indicadores", "sinMarcador"]);

/** Envoltorio sin props propias (`<ConDatos>`): la página entrega lo que tiene adentro. */
const soloEnvuelve = (el: Elemento) =>
  !esAsync(el.type) && Object.keys(el.props).every((k) => DEL_ARMAZON.has(k)) && React.isValidElement(el.props.children);

/**
 * GOZS-1444: con `cacheComponents`, las páginas de Studio devuelven un límite de carga (`<ConDatos>`) con un
 * componente de servidor async adentro (ahí se leen `searchParams` y la base). Esto resuelve ese árbol como lo hace
 * el servidor en el pedido: baja por los límites de carga y ejecuta los componentes async hasta llegar a la
 * sección cliente que la página entrega con sus props.
 */
export async function resolverPaginaServidor(nodo: unknown): Promise<Elemento> {
  let actual = (await nodo) as Elemento;
  while (React.isValidElement(actual)) {
    if (actual.type === React.Suspense || soloEnvuelve(actual)) actual = actual.props.children as Elemento;
    else if (esAsync(actual.type)) actual = (await actual.type(actual.props)) as Elemento;
    else break;
  }
  return actual;
}
