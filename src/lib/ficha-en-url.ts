import { addTransitionType, startTransition } from "react";

/**
 * GOZS-1297 · La ficha del alumno vive en la URL (`/studio?alumno=<id>`), no en el store.
 *
 * Dentro de `/studio` se abre y se cierra con `history.pushState` dentro de una Transition:
 * no va al servidor (Next sincroniza `useSearchParams` sin pedir nada) y React anima el cambio
 * con `<ViewTransition>`. Desde otra sección se llega con `router.push(rutaFichaAlumno(id), { transitionTypes })`.
 * Un cambio síncrono (estado de store) montaría la ficha antes que la transición y no habría animación.
 */
export const PARAM_ALUMNO = "alumno";
export const TIPO_FICHA_ENTRA = "ficha-entra";
export const TIPO_FICHA_SALE = "ficha-sale";

/** Ruta de la ficha de un alumno, para llegar desde otra sección. */
export function rutaFichaAlumno(id: string): string {
  return `/studio?${PARAM_ALUMNO}=${encodeURIComponent(id)}`;
}

/**
 * GOZS-1490 · Pantalla desde la que se llegó a la ficha desde otra sección (Cobros, Rutinas, Panel…),
 * para que «Volver» lleve ahí. Vive en memoria: con la URL pegada en una pestaña nueva (o recargando) no
 * hay origen y «Volver» va al Inicio de Studio, nunca fuera de la app con `history.back()`.
 */
let origenFicha: string | null = null;

const RUTA_ALUMNOS = "/studio/alumnos";
/** Alumnos como estaba al abrir la última ficha desde ahí: sus filtros (en la URL) y su posición. */
let vistaAlumnos = { url: RUTA_ALUMNOS, scroll: 0 };
/** Se está volviendo a `vistaAlumnos`: la lista toma la posición cuando tiene sus filas (`tomarScrollAlumnos`). */
let volviendoAAlumnos = false;

/** Anota la pantalla actual como origen; se llama justo antes de navegar a la ficha desde otra sección. */
export function anotarOrigenFicha(): void {
  origenFicha = window.location.pathname + window.location.search;
  if (window.location.pathname === RUTA_ALUMNOS) vistaAlumnos = { url: origenFicha, scroll: window.scrollY };
}

type Navegar = (url: string, opciones?: { scroll: boolean }) => void;

/** La miga «Alumnos» de la ficha: a Alumnos con los filtros y la posición que tenía, se haya abierto desde donde sea. */
export function irAAlumnosDesdeFicha(push: Navegar): void {
  origenFicha = null;
  volviendoAAlumnos = true;
  push(vistaAlumnos.url, { scroll: false });
}

/** Posición a restaurar si se está volviendo de una ficha (una sola vez); si no, null. */
export function tomarScrollAlumnos(): number | null {
  if (!volviendoAAlumnos) return null;
  volviendoAAlumnos = false;
  return window.location.pathname + window.location.search === vistaAlumnos.url ? vistaAlumnos.scroll : null;
}

/** «Volver» de la ficha: a la pantalla de origen si se llegó desde otra sección; si no, a la lista de Inicio. */
export function volverDeFicha(push: Navegar): void {
  const origen = origenFicha;
  if (!origen) {
    cerrarFichaEnUrl();
    return;
  }
  if (origen === vistaAlumnos.url) {
    irAAlumnosDesdeFicha(push);
    return;
  }
  origenFicha = null;
  push(origen);
}

/** Scroll de la lista en el momento de abrir la ficha: se restaura al volver. */
let scrollLista = 0;
export function scrollListaGuardado(): number {
  return scrollLista;
}

function navegar(url: URL, tipo: string) {
  startTransition(() => {
    addTransitionType(tipo);
    window.history.pushState(null, "", url.pathname + url.search);
  });
}

/**
 * Abre la ficha estando en `/studio`. Conserva los otros parámetros (`?estado=`) para volver a la
 * lista como estaba. Si la ficha de ese alumno ya está abierta no hace nada: la fila del directorio
 * dispara dos manejadores por clic y el segundo no tiene que apilar otra entrada en el historial.
 */
export function abrirFichaEnUrl(id: string): void {
  const url = new URL(window.location.href);
  const actual = url.searchParams.get(PARAM_ALUMNO);
  if (actual === id) return;
  if (!actual) {
    scrollLista = window.scrollY;
    // Abierta desde la lista de Inicio: «Volver» vuelve a esa lista.
    origenFicha = null;
  }
  url.searchParams.set(PARAM_ALUMNO, id);
  url.hash = "";
  navegar(url, TIPO_FICHA_ENTRA);
}

/** Cierra la ficha y vuelve a la lista de `/studio` con sus filtros. */
export function cerrarFichaEnUrl(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(PARAM_ALUMNO)) return;
  origenFicha = null;
  url.searchParams.delete(PARAM_ALUMNO);
  url.hash = "";
  navegar(url, TIPO_FICHA_SALE);
}
