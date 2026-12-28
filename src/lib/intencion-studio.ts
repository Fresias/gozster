import { useCoachStudioStore } from "@/store/use-coach-studio";
import { cargarSeccionCliente, destinoEnCliente } from "@/lib/navegacion-studio";

/**
 * Pedir en la intención: cuando el entrenador señala, enfoca o presiona un destino de Studio, se
 * adelanta lo que ese destino va a necesitar, sin esperar a que la sección esté montada.
 *
 * Solo para las secciones cuya página no trae datos del servidor (Inicio, Agenda, Rutinas y, desde
 * GOZS-1554, Cobros y Auditoría): su ruta se puede precargar completa sin riesgo de mostrar datos
 * viejos, porque los datos llegan aparte. Ranking, Dashboard y Métricas quedan afuera mientras sus
 * datos vengan con la página.
 *
 * GOZS-1449: además de la ruta, se adelanta el módulo diferido de la sección (la ficha del alumno en
 * Inicio; el store de clases en Agenda, que ya no viaja en el armazón de las demás secciones).
 */
const SIN_DATOS_DE_SERVIDOR: ReadonlySet<string> = new Set([
  "/studio",
  "/studio/agenda",
  "/studio/rutinas",
  "/studio/cobros",
  "/studio/auditoria",
]);

/** Un mismo destino no se vuelve a pedir si se lo acaba de señalar (el puntero dispara muchos eventos). */
const REPETIR_MS = 2_000;
/** Micro-delay en hover de Agenda para no disparar 5 queries al cruzar el cursor accidentalmente. */
export const HOVER_AGENDA_DELAY_MS = 80;
let ultima: { ruta: string; cuando: number } | null = null;
let ultimaFicha: { alumnoId: string; cuando: number } | null = null;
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

/** El destino tiene algo para adelantar al señalarlo (ver `SIN_DATOS_DE_SERVIDOR`). */
export const seAdelanta = (href: string): boolean => rutaPrecargable(href) !== null;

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

  // GOZS-1559: si el cambio va a ser en el cliente (sin servidor), una precarga RSC solo sumaría un
  // `_rsc`: alcanza con el módulo de la sección.
  const enCliente = destinoEnCliente(ruta, rutaActual);
  if (enCliente) void cargarSeccionCliente(enCliente).catch(() => {});
  else router.prefetch(ruta, { kind: "full" });

  if (ruta === "/studio/rutinas") {
    // OPT-15 (GOZS-1667): al señalar Rutinas se adelanta la lista con conteos, no el árbol de los planes.
    void useCoachStudioStore.getState().asegurarPlanesRutinas().catch(() => {});
  }

  // Inicio: el chunk de la ficha del alumno. Sin red no pasa nada: la ficha lo vuelve a pedir al abrirse.
  if (ruta === "/studio") import("@/components/coach/student-detail").catch(() => {});

  if (ruta === "/studio/agenda") {
    import("@/lib/intencion-agenda").then((m) => m.adelantarAgenda(ahora)).catch(() => {});
  }
}

/**
 * ADR-007 T06: prefetch por intención al señalar o presionar un alumno para abrir su ficha.
 * Adelanta el chunk diferido de `student-detail` y dispara la carga comercial del alumno
 * (deduplicado durante `REPETIR_MS` para evitar ráfagas al recorrer la tabla).
 * GOZS-1665: `lote` son las otras filas cargadas del listado; van en el mismo pedido por tabla, así
 * recorrer la tabla no pide 4 tablas por alumno (lo ya leído y fresco no se vuelve a pedir).
 */
export function adelantarFichaAlumno(
  alumnoId: string | null | undefined,
  ahora: number = Date.now(),
  lote: readonly string[] = [],
): void {
  if (!alumnoId) return;
  if (
    ultimaFicha &&
    ultimaFicha.alumnoId === alumnoId &&
    ahora - ultimaFicha.cuando >= 0 &&
    ahora - ultimaFicha.cuando < REPETIR_MS
  ) {
    return;
  }
  ultimaFicha = { alumnoId, cuando: ahora };
  import("@/components/coach/student-detail").catch(() => {});
  const state = useCoachStudioStore.getState();
  if (state.isLiveDatabase) {
    void state.cargarFichasAlumnosLazy([alumnoId, ...lote]).catch(() => {});
  }
}

/** Para pruebas: olvida el último destino pedido y cancela cualquier hover pendiente. */
export function olvidarIntencionStudio(): void {
  cancelarIntencionPendiente();
  ultima = null;
  ultimaFicha = null;
}
