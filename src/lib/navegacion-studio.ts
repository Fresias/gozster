import type * as React from "react";

/**
 * GOZS-1559 (ADR-007 T10a): cambio de pestaña en `/studio` sin ir al servidor.
 *
 * Las páginas de estas secciones son armazón estático: no traen datos del servidor (los lee el
 * navegador). Entre ellas, el armazón cambia la URL con `history.pushState` (Next 16 sincroniza
 * `usePathname` sin pedir `_rsc`) y `SeccionCliente` pinta la sección desde su módulo ya cargado.
 * Hacia cualquier otra sección (o desde ella) sigue la navegación de Next.
 */
export const RUTAS_SECCION_CLIENTE = [
  "/studio",
  "/studio/agenda",
  "/studio/rutinas",
  "/studio/cobros",
  "/studio/auditoria",
] as const;

export type RutaSeccionCliente = (typeof RUTAS_SECCION_CLIENTE)[number];

const RUTAS: ReadonlySet<string> = new Set(RUTAS_SECCION_CLIENTE);

export const esRutaSeccionCliente = (ruta: string | null | undefined): ruta is RutaSeccionCliente =>
  typeof ruta === "string" && RUTAS.has(ruta);

type Seccion = React.ComponentType;

const CARGAR: Record<RutaSeccionCliente, () => Promise<Seccion>> = {
  "/studio": () => import("@/components/coach/secciones/inicio-studio").then((m) => m.InicioStudio),
  "/studio/agenda": () => import("@/components/coach/secciones/agenda-studio").then((m) => m.AgendaStudio),
  "/studio/rutinas": () => import("@/components/coach/secciones/rutinas-studio").then((m) => m.RutinasStudio),
  "/studio/cobros": () => import("@/components/coach/secciones/cobros-studio").then((m) => m.CobrosStudioCliente),
  "/studio/auditoria": () => import("@/components/coach/secciones/auditoria-studio").then((m) => m.AuditoriaStudio),
};

const cargadas = new Map<RutaSeccionCliente, Seccion>();
const enCurso = new Map<RutaSeccionCliente, Promise<Seccion>>();

/** Módulo de la sección si ya llegó (se pinta en el mismo render, sin suspender). */
export const seccionCargada = (ruta: RutaSeccionCliente): Seccion | undefined => cargadas.get(ruta);

/** Pide el módulo de la sección una sola vez por pestaña. Es JS estático, no un `_rsc`. */
export function cargarSeccionCliente(ruta: RutaSeccionCliente): Promise<Seccion> {
  const lista = cargadas.get(ruta);
  if (lista) return Promise.resolve(lista);
  let promesa = enCurso.get(ruta);
  if (!promesa) {
    promesa = CARGAR[ruta]().then(
      (seccion) => {
        cargadas.set(ruta, seccion);
        enCurso.delete(ruta);
        return seccion;
      },
      (err: unknown) => {
        enCurso.delete(ruta);
        throw err;
      },
    );
    enCurso.set(ruta, promesa);
  }
  return promesa;
}

/**
 * Con el navegador ocioso después del arranque, deja listos los módulos de las secciones cliente: el
 * primer cambio de pestaña no espera red. Reemplaza al precalentado `_rsc` de `/studio/rutinas`.
 */
export function precargarSeccionesCliente(): () => void {
  if (typeof window === "undefined") return () => {};
  const correr = () => {
    // La actual también: su módulo ya está en la página (no hay red), pero así queda registrado y
    // volver a ella desde otra sección se pinta en el mismo render, sin pasar por `React.lazy`.
    for (const ruta of RUTAS_SECCION_CLIENTE) void cargarSeccionCliente(ruta).catch(() => {});
  };
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(correr, { timeout: 2_000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(correr, 1_000);
  return () => window.clearTimeout(id);
}

/** Cuántas `SeccionCliente` hay montadas: solo con una montada el árbol de Next puede pintar otra sección. */
let montadas = 0;

export function marcarSeccionClienteMontada(): () => void {
  montadas += 1;
  return () => {
    montadas -= 1;
  };
}

/**
 * Ruta a la que se puede ir sin el servidor, o null si el cambio tiene que seguir por Next: destino
 * con parámetros, fuera del grupo, igual a la actual, o la página actual no es una sección cliente.
 */
export function destinoEnCliente(
  href: string | null | undefined,
  rutaActual: string | null | undefined,
): RutaSeccionCliente | null {
  if (montadas <= 0 || !href || href === rutaActual) return null;
  if (!esRutaSeccionCliente(href) || !esRutaSeccionCliente(rutaActual)) return null;
  return href;
}

/** Cambia la URL en el mismo tick del clic; Next actualiza `usePathname` sin pedir nada al servidor. */
export function navegarEnCliente(ruta: RutaSeccionCliente): void {
  void cargarSeccionCliente(ruta).catch(() => {});
  window.history.pushState(null, "", ruta);
  window.scrollTo({ top: 0 });
}

interface ClicEnEnlace {
  defaultPrevented: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target: EventTarget | null;
  preventDefault: () => void;
}

/**
 * Clic (en captura, desde la raíz del armazón) sobre un enlace a otra sección cliente: cambia la URL
 * sin el servidor y anula la navegación de `next/link`, que respeta el `preventDefault` después de
 * correr su propio `onClick`. Clic con modificadores, otra ventana o descarga: sigue el navegador.
 * Devuelve true si navegó.
 */
export function navegarDesdeClic(e: ClicEnEnlace, rutaActual: string | null | undefined): boolean {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  const objetivo = e.target as { closest?: (selector: string) => Element | null } | null;
  const enlace = typeof objetivo?.closest === "function" ? objetivo.closest("a[href]") : null;
  if (!enlace || (enlace.getAttribute("target") ?? "_self") !== "_self" || enlace.hasAttribute("download")) return false;
  const destino = destinoEnCliente(enlace.getAttribute("href"), rutaActual);
  if (!destino) return false;
  e.preventDefault();
  navegarEnCliente(destino);
  return true;
}

/** Para pruebas. */
export function olvidarNavegacionStudio(): void {
  montadas = 0;
  cargadas.clear();
  enCurso.clear();
}
