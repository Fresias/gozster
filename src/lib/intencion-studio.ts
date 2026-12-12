import { claveDia, rangoInicialAgenda } from "@/lib/clases";
import { cargarFeriados } from "@/lib/feriados";
import { useClasesStore } from "@/store/use-clases-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";

/**
 * Pedir en la intención: cuando el entrenador señala, enfoca o presiona un destino de Studio, se
 * adelanta lo que ese destino va a necesitar, sin esperar a que la sección esté montada.
 *
 * Solo para las secciones cuya página no trae datos del servidor (Inicio, Agenda y Rutinas): su
 * ruta se puede precargar completa sin riesgo de mostrar datos viejos, porque los datos llegan
 * aparte. Cobros, Ranking, Dashboard y Métricas quedan afuera mientras sus datos vengan con la página.
 */
const SIN_DATOS_DE_SERVIDOR: ReadonlySet<string> = new Set(["/studio", "/studio/agenda", "/studio/rutinas"]);

/** Un mismo destino no se vuelve a pedir si se lo acaba de señalar (el puntero dispara muchos eventos). */
const REPETIR_MS = 2_000;
/** Micro-delay en hover de Agenda para no disparar 5 queries al cruzar el cursor accidentalmente. */
export const HOVER_AGENDA_DELAY_MS = 80;
let ultima: { ruta: string; cuando: number } | null = null;
let temporizadorHoverAgenda: ReturnType<typeof setTimeout> | null = null;

interface RouterIntencion {
  prefetch: (href: string, opciones?: { kind: "full" }) => void;
}

/** Ruta de Studio a la que apunta un enlace, o null si lleva parámetros o no es precargable. */
function rutaPrecargable(href: string | null | undefined): string | null {
  if (!href || href.includes("?")) return null;
  const ruta = href.split("#")[0] ?? "";
  return SIN_DATOS_DE_SERVIDOR.has(ruta) ? ruta : null;
}

/** Cancela el micro-delay de hover pendiente para Agenda (al salir el puntero o ante otra acción). */
export function cancelarIntencionPendiente(href?: string | null): void {
  if (temporizadorHoverAgenda === null) return;
  if (href !== undefined && href !== null && rutaPrecargable(href) !== "/studio/agenda") return;
  clearTimeout(temporizadorHoverAgenda);
  temporizadorHoverAgenda = null;
}

/**
 * Variante para eventos de hover (`pointerover` / `pointerenter`): en `/studio/agenda` aplica un
 * micro-delay (~80 ms) cancelable en `pointerleave` para no disparar las 5 queries de la grilla
 * cuando el cursor cruza de paso. Para Inicio y Rutinas ejecuta de inmediato (0 ms).
 */
export function programarIntencionHover(
  href: string | null | undefined,
  rutaActual: string | null | undefined,
  router: RouterIntencion,
  delayMs: number = HOVER_AGENDA_DELAY_MS,
): void {
  const ruta = rutaPrecargable(href);
  if (!ruta || ruta === rutaActual) {
    cancelarIntencionPendiente();
    return;
  }
  if (ruta !== "/studio/agenda") {
    cancelarIntencionPendiente();
    pedirEnLaIntencion(ruta, rutaActual, router);
    return;
  }
  if (temporizadorHoverAgenda !== null) return;
  temporizadorHoverAgenda = setTimeout(() => {
    temporizadorHoverAgenda = null;
    pedirEnLaIntencion(ruta, rutaActual, router);
  }, delayMs);
}

export function pedirEnLaIntencion(
  href: string | null | undefined,
  rutaActual: string | null | undefined,
  router: RouterIntencion,
  ahora: number = Date.now(),
): void {
  const ruta = rutaPrecargable(href);
  if (!ruta || ruta === rutaActual) return;
  if (ruta === "/studio/agenda") cancelarIntencionPendiente(ruta);
  if (ultima && ultima.ruta === ruta && ahora - ultima.cuando >= 0 && ahora - ultima.cuando < REPETIR_MS) return;
  ultima = { ruta, cuando: ahora };

  router.prefetch(ruta, { kind: "full" });

  if (ruta === "/studio/rutinas") {
    // Árbol días → ejercicios (lazy): si todavía está pendiente, adelantarlo al señalar Rutinas.
    void useCoachStudioStore.getState().asegurarArbolRutinas().catch(() => {});
  }

  if (ruta === "/studio/agenda") {
    // La misma lectura que hace Agenda al abrirse: la sección la encuentra en curso o ya hecha.
    const { vista, testAhora, cargarAgenda } = useClasesStore.getState();
    const rango = rangoInicialAgenda(vista, testAhora ? new Date(testAhora) : new Date(ahora));
    if (!rango) return;
    void cargarAgenda(rango).catch(() => {});
    // Feriados de los años visibles: Agenda los pide al abrirse y `cargarFeriados` comparte la lectura.
    const anios = new Set([rango.desde, new Date(new Date(rango.hasta).getTime() - 1)].map((d) => Number(claveDia(d).slice(0, 4))));
    for (const anio of anios) void cargarFeriados(anio).catch(() => {});
  }
}

/**
 * GOZS-1421: con el router de Next 16, `prefetch(ruta, { kind: "full" })` de una ruta cuyo árbol
 * todavía no conoce hace dos viajes en fila: primero el árbol (`_tree`) y después la página. Un clic
 * que llega en el medio pide la página otra vez (un RSC extra) y la URL espera igual a que termine la
 * precarga: Inicio → Rutinas quedaba más lento que sin intención. Con el árbol ya en la caché, la
 * intención es un solo viaje y el clic la reusa. Se pide una vez por sesión, con el navegador ocioso,
 * con la precarga por defecto (árbol + cáscara; el servidor no lee el dataset).
 */
const PRECALENTAR: readonly string[] = ["/studio/rutinas"];
let precalentadas = false;

export function precalentarArbolIntencion(
  rutaActual: string | null | undefined,
  router: { prefetch: (href: string) => void },
): () => void {
  if (precalentadas || typeof window === "undefined") return () => {};
  const correr = () => {
    precalentadas = true;
    for (const ruta of PRECALENTAR) if (ruta !== rutaActual) router.prefetch(ruta);
  };
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(correr, { timeout: 2_000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(correr, 1_000);
  return () => window.clearTimeout(id);
}

/** Para pruebas: olvida el último destino pedido y cancela cualquier hover pendiente. */
export function olvidarIntencionStudio(): void {
  cancelarIntencionPendiente();
  ultima = null;
  precalentadas = false;
}
