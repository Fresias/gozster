import { create } from "zustand";
import { crearCacheFresca } from "@/lib/frescura";
import { calcularPeriodoMesEnCurso, type KpisNegocio } from "@/lib/kpis-negocio";
import { volcandoDatasetStudio } from "@/lib/studio-hidratacion";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";

// GOZS-1389: último valor conocido de los KPIs de negocio en esta sesión de la pestaña (sin persistir).
// Al volver a Inicio se pinta este valor al instante en lugar de un 0 inicial; la recarga en segundo
// plano solo lo reemplaza si cambió. La clave incluye usuario, rol y período para no mezclar datos.

export const claveKpisNegocio = (userId: string | null, rol: string, periodo: string) =>
  `${userId ?? ""}|${rol}|${periodo}`;

/** GOZS-1560 (OPT-11 b): el período de la clave son las fechas reales del pedido. */
export const periodoKpis = (desde: string, hasta: string) => `${desde}..${hasta}`;

/**
 * GOZS-1560: Inicio, Dashboard e Ingresos piden el mismo rango (del día 1 del mes a hoy, hora de
 * Argentina) y comparten la entrada. Un rango distinto nunca choca con este.
 */
export function claveKpisMesEnCurso(userId: string | null, rol: string, ahora: Date = new Date()): string {
  const { p_desde, p_hasta } = calcularPeriodoMesEnCurso(ahora);
  return claveKpisNegocio(userId, rol, periodoKpis(p_desde, p_hasta));
}

interface KpisNegocioCacheState {
  porClave: Record<string, KpisNegocio>;
  guardar: (clave: string, kpis: KpisNegocio) => void;
}

/** Tiempo durante el que Inicio da por buena su última lectura de los KPIs de negocio. */
export const KPIS_FRESCURA_MS = 30_000;

// Hora de la última lectura por clave (el valor vive en el store de abajo).
const lecturas = crearCacheFresca<true>(KPIS_FRESCURA_MS);

export const useKpisNegocioCache = create<KpisNegocioCacheState>((set, get) => ({
  porClave: {},
  guardar: (clave, kpis) => {
    lecturas.guardar(clave, true);
    const previo = get().porClave[clave];
    if (previo && JSON.stringify(previo) === JSON.stringify(kpis)) return;
    set((s) => ({ porClave: { ...s.porClave, [clave]: kpis } }));
  },
}));

/** Milisegundos que faltan para volver a pedir los KPIs de esa clave; 0 si no hay dato o ya venció. */
export const faltaParaVencerKpis = (clave: string, ahora?: number): number =>
  clave in useKpisNegocioCache.getState().porClave ? lecturas.faltaParaVencer(clave, ahora) : 0;

/** Da por viejos los KPIs guardados: se siguen mostrando, pero la próxima vez se piden. */
export const invalidarKpisNegocio = () => lecturas.vaciar();

let vigilando = false;
/**
 * Un cobro registrado o un alta o baja de alumno mueve los KPIs: desde que cambian esos datos en
 * los stores, la lectura guardada deja de contar como fresca. Se engancha una sola vez por pestaña.
 * El volcado del dataset del layout no cuenta: es una foto anterior a la lectura de los KPIs.
 */
export function vigilarCambiosDeKpis(): void {
  if (vigilando) return;
  vigilando = true;
  useCobrosStore.subscribe((s, previo) => {
    if (s.cobros !== previo.cobros && !volcandoDatasetStudio()) invalidarKpisNegocio();
  });
  useCoachStudioStore.subscribe((s, previo) => {
    if (s.alumnos !== previo.alumnos && !volcandoDatasetStudio()) invalidarKpisNegocio();
  });
}
