import { claveDia, rangoInicialAgenda } from "@/lib/clases";
import { cargarFeriados } from "@/lib/feriados";
import { useClasesStore } from "@/store/use-clases-store";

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
let ultima: { ruta: string; cuando: number } | null = null;

interface RouterIntencion {
  prefetch: (href: string, opciones?: { kind: "full" }) => void;
}

/** Ruta de Studio a la que apunta un enlace, o null si lleva parámetros o no es precargable. */
function rutaPrecargable(href: string | null | undefined): string | null {
  if (!href || href.includes("?")) return null;
  const ruta = href.split("#")[0] ?? "";
  return SIN_DATOS_DE_SERVIDOR.has(ruta) ? ruta : null;
}

export function pedirEnLaIntencion(
  href: string | null | undefined,
  rutaActual: string | null | undefined,
  router: RouterIntencion,
  ahora: number = Date.now(),
): void {
  const ruta = rutaPrecargable(href);
  if (!ruta || ruta === rutaActual) return;
  if (ultima && ultima.ruta === ruta && ahora - ultima.cuando >= 0 && ahora - ultima.cuando < REPETIR_MS) return;
  ultima = { ruta, cuando: ahora };

  router.prefetch(ruta, { kind: "full" });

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

/** Para pruebas: olvida el último destino pedido. */
export function olvidarIntencionStudio(): void {
  ultima = null;
}
