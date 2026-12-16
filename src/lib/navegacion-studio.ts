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
  // Página nueva del árbol de Next: sus secciones arrancan de cero, sin el scroll de otra visita.
  if (montadas === 0) scrolls.clear();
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

/**
 * GOZS-1567 (ADR-007 T10d): ruta visible, urgente. Next aplica el `pushState` a `usePathname` como
 * transición (baja prioridad, interrumpible): la sección nueva se pintaba 143–295 ms después del
 * clic. `navegarEnCliente` deja anotado el cambio pendiente (a qué ruta y desde cuál) y avisa en el
 * mismo manejador del clic, así `useSyncExternalStore` re-renderiza con prioridad de evento discreto.
 * El pendiente vale solo mientras `usePathname` sigue en `desde`: cuando Next lo alcanza, o navega a
 * otra ruta por su cuenta, manda `usePathname` (`useRutaStudio`).
 */
export interface RutaPendiente {
  ruta: RutaSeccionCliente;
  desde: string;
}

let pendiente: RutaPendiente | null = null;
const oyentes = new Set<() => void>();

const avisar = () => {
  for (const oyente of oyentes) oyente();
};

/** Atrás/adelante del navegador: lo resuelve Next; el pendiente ya no aplica. */
const alVolver = () => {
  pendiente = null;
  avisar();
};

export function suscribirRutaStudio(oyente: () => void): () => void {
  oyentes.add(oyente);
  if (oyentes.size === 1 && typeof window !== "undefined") window.addEventListener("popstate", alVolver);
  return () => {
    oyentes.delete(oyente);
    if (oyentes.size === 0 && typeof window !== "undefined") window.removeEventListener("popstate", alVolver);
  };
}

/** Cambio de sección hecho en el cliente que Next todavía no aplicó a `usePathname`, o null. */
export const rutaPendienteStudio = (): RutaPendiente | null => pendiente;

/** Next ya aplicó el cambio a `usePathname` (lo llama `useRutaStudio`). */
export function rutaPendienteAlcanzada(ruta: string): void {
  if (pendiente?.ruta === ruta) pendiente = null;
}

/** Scroll de cada sección al dejarla: al volver se restaura (las secciones quedan montadas). */
const scrolls = new Map<RutaSeccionCliente, number>();

export const scrollGuardado = (ruta: RutaSeccionCliente): number => scrolls.get(ruta) ?? 0;

/**
 * Cambia la URL en el mismo tick del clic; Next actualiza `usePathname` sin pedir nada al servidor.
 * GOZS-1567: avisa la ruta nueva en el mismo manejador (pintado urgente) y guarda el scroll de la
 * sección que se deja; `SeccionCliente` restaura el de la que entra.
 */
export function navegarEnCliente(ruta: RutaSeccionCliente): void {
  void cargarSeccionCliente(ruta).catch(() => {});
  const actual = pendiente?.ruta ?? window.location?.pathname;
  if (esRutaSeccionCliente(actual)) scrolls.set(actual, window.scrollY ?? 0);
  // Con un cambio todavía sin aplicar por Next, `usePathname` sigue en el `desde` de ese cambio.
  pendiente = { ruta, desde: pendiente?.desde ?? window.location?.pathname ?? "" };
  window.history.pushState(null, "", ruta);
  avisar();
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
  scrolls.clear();
  pendiente = null;
}
