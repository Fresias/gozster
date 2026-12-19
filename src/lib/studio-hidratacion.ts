import * as React from "react";
import { create } from "zustand";
import { programarEnIdle } from "@/lib/realtime-lazy";
import {
  guardarCatalogo,
  leerCatalogoGuardado,
  obtenerGeneracionCatalogo,
  sincronizarUsuarioCatalogo,
  vigilarSesionCatalogo,
} from "@/lib/catalogo-ejercicios-cache";
import {
  leerUsuarioIdDesdeCookieSupabase,
  resolverUsuarioSesionLocal,
} from "@/lib/session-scope";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import {
  fetchCatalogoEjercicios,
  fetchVersionCatalogoEjercicios,
  type LiveSupabaseDataset,
} from "@/services/alumnos-service";
import { arbolDePlanListo, useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import { comoVolcado, volcandoStores } from "@/lib/volcado-stores";

/**
 * GOZS-1299: el dataset de Studio se trae una vez en el layout y se vuelca a los stores una sola vez.
 * Volver a una sección no lo vuelve a pedir ni pisa con la foto del servidor lo que el entrenador
 * cambió mientras tanto (los stores son la fuente viva). `router.refresh()` trae un dataset nuevo
 * (otro objeto) y ese sí se vuelve a volcar.
 */
let ultimoHidratado: LiveSupabaseDataset | null = null;

/**
 * true mientras `hidratarStudioUnaVez` (u otra lectura, como la de Cobros) escribe en los stores. Quien
 * vigila los stores para saber si el entrenador cambió algo lo consulta: volcar una foto de la base
 * no es un cambio suyo.
 */
export const volcandoDatasetStudio = volcandoStores;

/**
 * Lo que el dataset trae y el store de Studio no guarda (plantillas compartidas, staff, identidad,
 * errores): la Biblioteca lo lee y lo cambia acá, así sobrevive al cambio de sección.
 */
export const useRestoDatasetStudio = create<{ resto: LiveSupabaseDataset | null }>(() => ({ resto: null }));
if (typeof globalThis !== "undefined") {
  (globalThis as Record<string, unknown>).__restoDatasetStudioStore = useRestoDatasetStudio;
}

/** Limpia el estado de hidratación en memoria (logout / cambio de cuenta en PC compartida). */
export function resetearHidratacionStudio(): void {
  cancelarCatalogoIdle?.();
  cancelarCatalogoIdle = null;
  ultimoHidratado = null;
  useRestoDatasetStudio.setState({ resto: null });
}

/** true si este dataset ya está en los stores y el store de Studio sigue vivo (no se reinició). */
export function datasetYaHidratado(dataset: LiveSupabaseDataset | null | undefined): boolean {
  return (
    dataset != null &&
    dataset === ultimoHidratado &&
    useCoachStudioStore.getState().isLiveDatabase &&
    useRestoDatasetStudio.getState().resto !== null
  );
}

/** Vuelca el dataset a los stores; con el mismo objeto no hace nada (devuelve false). */
export function hidratarStudioUnaVez(dataset: LiveSupabaseDataset): boolean {
  if (datasetYaHidratado(dataset)) return false;
  ultimoHidratado = dataset;
  comoVolcado(() => volcarDataset(dataset));
  // GOZS-1403: el árbol días/ejercicios es lazy — se pide al entrar/señalar Rutinas o abrir una ficha,
  // no en cada carga global de Inicio/Agenda/Cobros.
  // El catálogo tampoco viaja en el documento: lo completa el navegador, una vez por pestaña.
  // ADR-007 T07 (GOZS-1545): fuera del arranque. Se pide al abrir Rutinas, Ejercicios o un selector
  // de ejercicios (`useCatalogoBajoDemanda`) y, si no, se precarga en idle después del primer paint.
  // ADR-007 T06: si `sync_studio` ya informó `versiones.catalogo`, se coordina sin pedir versión aparte.
  if (dataset.catalogoPendiente) {
    programarCatalogoEnIdle({
      userId: dataset.currentUserId,
      versionConocida: dataset.syncVersiones?.catalogo ?? null,
    });
  }
  return true;
}

let cancelarCatalogoIdle: (() => void) | null = null;

/**
 * ADR-007 T07 (GOZS-1545): precarga del catálogo cuando el navegador queda ocioso, nunca en el
 * camino del primer paint. Una sola pendiente: la última programación reemplaza a la anterior.
 */
export function programarCatalogoEnIdle(opciones: Parameters<typeof cargarCatalogoEjercicios>[0]): void {
  cancelarCatalogoIdle?.();
  // ADR-007 T07: además, nunca antes de que termine el `sync_studio` del arranque.
  let cancelarEspera: (() => void) | null = null;
  const cancelarIdle = programarEnIdle(
    () => {
      cancelarEspera = despuesDelArranqueStudio(() => {
        cancelarCatalogoIdle = null;
        void cargarCatalogoEjercicios(opciones);
      });
    },
    { timeoutMs: 5_000, fallbackDelayMs: 3_000 },
  );
  cancelarCatalogoIdle = () => {
    cancelarIdle();
    cancelarEspera?.();
  };
}

/**
 * ADR-007 T07 (GOZS-1545): Rutinas, Ejercicios y los selectores de ejercicios piden el catálogo al
 * montarse (si ya está en el store no hay viaje; si hay copia local vigente, tampoco).
 */
export function useCatalogoBajoDemanda(): void {
  // Solo si el dataset hidratado dejó el catálogo pendiente (no vino en el dataset ni llegó aún).
  const pendiente = useRestoDatasetStudio((s) => s.resto?.catalogoPendiente === true);
  const versionCatalogo = useCoachStudioStore((s) => s.syncVersiones?.catalogo ?? null);
  React.useEffect(() => {
    if (!pendiente) return;
    void cargarCatalogoEjercicios({ versionConocida: versionCatalogo });
  }, [pendiente, versionCatalogo]);
}

/**
 * OPT-15 (GOZS-1667): pide el árbol de un plan al montarse y avisa cuándo está. `listo` es true sin base en
 * vivo o sin plan; `error` se muestra con «Reintentar» (`reintentar`).
 */
export function useArbolDePlan(planId: string | null | undefined): {
  listo: boolean;
  error: boolean;
  reintentar: () => void;
} {
  const listo = useCoachStudioStore((s) => arbolDePlanListo(s, planId));
  const estado = useCoachStudioStore((s) => (planId ? s.arbolesPlan[planId]?.estado : undefined));
  const version = useCoachStudioStore((s) =>
    planId ? (s.planes.find((p) => p.id === planId)?.updated_at ?? null) : null,
  );
  const error = !listo && estado === "error";
  React.useEffect(() => {
    if (!planId || listo || error) return;
    void useCoachStudioStore.getState().asegurarArbolDePlan(planId);
  }, [planId, listo, error, version]);
  const reintentar = React.useCallback(() => {
    if (planId) void useCoachStudioStore.getState().asegurarArbolDePlan(planId);
  }, [planId]);
  return { listo, error, reintentar };
}

let catalogoEnCurso: Promise<void> | null = null;

/** Deja asentado en el dataset compartido si el catálogo ya llegó y con qué resultado. */
function asentarCatalogo(error: string | null): void {
  useRestoDatasetStudio.setState((s) =>
    s.resto ? { resto: { ...s.resto, catalogoPendiente: false, ejerciciosError: error } } : s,
  );
}

/**
 * Trae el catálogo de ejercicios aparte del dataset del layout y lo deja en el store de Studio.
 * Lo llama el armazón al montarse (en paralelo con el dataset del servidor) y la hidratación.
 *
 * - Si el store ya lo tiene (cambio de sección, `router.refresh()`), no hace nada.
 * - Si hay una copia en este navegador, se muestra enseguida y se pregunta la versión (una fila):
 *   solo si cambió se vuelve a bajar el catálogo.
 * - Sin copia, se baja y se guarda con su versión para la próxima carga.
 * Hay una sola lectura a la vez; `forzar` lo relee de la base (reintento tras un error).
 */
export function cargarCatalogoEjercicios(opciones?: {
  forzar?: boolean;
  userId?: string | null;
  /** ADR-007 T06: versión del catálogo provista por `sync_studio` para evitar un request separado de versión. */
  versionConocida?: string | null;
}): Promise<void> {
  if (catalogoEnCurso) return catalogoEnCurso;
  const forzar = opciones?.forzar === true;
  if (!forzar && useCoachStudioStore.getState().ejercicios.length > 0) {
    asentarCatalogo(null);
    return Promise.resolve();
  }
  const versionConocida =
    typeof opciones?.versionConocida === "string" && opciones.versionConocida.trim().length > 0
      ? opciones.versionConocida.trim()
      : null;
  catalogoEnCurso = (async () => {
    // Resolver userId de forma síncrona (DatosStudio / store / cookie local de Supabase) antes de
    // caer a `getSession()`, evitando el bloqueo inicial en primera carga.
    const userIdSincrono =
      opciones?.userId ??
      useRestoDatasetStudio.getState().resto?.currentUserId ??
      useCoachStudioStore.getState().currentUserId ??
      leerUsuarioIdDesdeCookieSupabase();
    const userId =
      userIdSincrono && userIdSincrono.trim().length > 0
        ? userIdSincrono.trim()
        : await resolverUsuarioSesionLocal().catch(() => null);
    await sincronizarUsuarioCatalogo(userId);
    const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
    vigilarSesionCatalogo(supabase);
    const generacion = obtenerGeneracionCatalogo();
    const guardado = forzar ? null : await leerCatalogoGuardado(userId);
    if (obtenerGeneracionCatalogo() !== generacion) return;
    if (guardado && useCoachStudioStore.getState().ejercicios.length === 0) {
      useCoachStudioStore.setState({ ejercicios: guardado.ejercicios });
      asentarCatalogo(null);
    }

    // ADR-007 T06: cuando `sync_studio` ya informó `versiones.catalogo`, evitar un viaje extra
    // a `fetchVersionCatalogoEjercicios()`: si la copia local coincide, no se emite ningún request.
    if (versionConocida) {
      if (guardado && guardado.version === versionConocida) {
        asentarCatalogo(null);
        return;
      }
      const { ejercicios, error } = await fetchCatalogoEjercicios();
      if (obtenerGeneracionCatalogo() !== generacion) return;
      if (error) {
        asentarCatalogo(useCoachStudioStore.getState().ejercicios.length > 0 ? null : error);
        return;
      }
      useCoachStudioStore.setState({ ejercicios });
      asentarCatalogo(null);
      void guardarCatalogo(userId, versionConocida, ejercicios);
      return;
    }

    // Sin `versionConocida`: primero la versión (si hay copia), y el catálogo solo si cambió.
    const versionPromise = fetchVersionCatalogoEjercicios();
    if (guardado) {
      const version = await versionPromise;
      if (obtenerGeneracionCatalogo() !== generacion) return;
      // Sin respuesta (sin señal) se sigue con la copia; con la misma versión no hay nada que bajar.
      // Se asienta antes de retornar por si el dataset SSR llegó en paralelo antes que `versionPromise`.
      if (version === null || version === guardado.version) {
        asentarCatalogo(null);
        return;
      }
    }
    const [version, { ejercicios, error }] = await Promise.all([versionPromise, fetchCatalogoEjercicios()]);
    if (obtenerGeneracionCatalogo() !== generacion) return;
    if (error) {
      // Si ya hay un catálogo a la vista se conserva: un reintento fallido no lo vacía.
      asentarCatalogo(useCoachStudioStore.getState().ejercicios.length > 0 ? null : error);
      return;
    }
    useCoachStudioStore.setState({ ejercicios });
    asentarCatalogo(null);
    void guardarCatalogo(userId, version, ejercicios);
  })().finally(() => {
    catalogoEnCurso = null;
  });
  return catalogoEnCurso;
}

function volcarDataset(dataset: LiveSupabaseDataset): void {
  const prev = useCoachStudioStore.getState();
  // GOZS-1595: el dataset de `sync_studio` (y del snapshot local) no trae rutinas, sesiones ni lo
  // comercial de la ficha: llegan vacíos porque el cliente los lee aparte, al abrir la ficha. Con la
  // misma cuenta, volcar ese vacío borraba lo que el cliente ya había leído fresco, y la ficha abierta
  // volvía a «sin rutina» y «0 en total» sin volver a pedirlo. Se conserva lo leído para pintar; con otra
  // cuenta, no (R-01: `limpiarMemoriaStudioPorCambioCuenta` ya reinició el store antes de llegar acá).
  // Las rutinas quedan igual marcadas pendientes: el sync trajo cambios y pueden estar viejas, así que
  // quien las usa (ficha abierta, Rutinas) las vuelve a pedir sin pasar por un cuadro vacío.
  const mismaCuenta =
    prev.isLiveDatabase && prev.currentUserId !== null && prev.currentUserId === (dataset.currentUserId ?? null);
  const conservarRutinas = mismaCuenta && Boolean(dataset.planesPendientes) && prev.planes.length > 0;
  const conservarFichaComercial = mismaCuenta && dataset.estadosAlumno === undefined;
  useCoachStudioStore.setState({
    alumnos: dataset.alumnos || [],
    planes: conservarRutinas ? prev.planes : dataset.planes || [],
    dias: conservarRutinas ? prev.dias : dataset.dias || [],
    ejerciciosEnRutina: conservarRutinas ? prev.ejerciciosEnRutina : dataset.ejerciciosEnRutina || [],
    // Sin catálogo en el dataset se conserva el que ya esté en el store (lo trae `cargarCatalogoEjercicios`).
    ejercicios: dataset.catalogoPendiente ? prev.ejercicios : dataset.ejercicios || [],
    contrataciones: conservarFichaComercial ? prev.contrataciones : dataset.contrataciones || [],
    estadosAlumno: conservarFichaComercial ? prev.estadosAlumno : dataset.estadosAlumno,
    alumnoActividades: conservarFichaComercial ? prev.alumnoActividades : dataset.alumnoActividades || [],
    historialCargas: mismaCuenta ? prev.historialCargas : {},
    fichaAlumno: mismaCuenta ? prev.fichaAlumno : {},
    sustituciones: [],
    isLiveDatabase: true,
    currentUserId: dataset.currentUserId ?? null,
    currentUserRol: dataset.currentUserRol ?? null,
    arbolRutinasPendiente: Boolean(dataset.arbolRutinasPendiente),
    // OPT-15: los árboles por plan siguen valiendo solo si se conservaron los días de la misma cuenta.
    arbolesPlan: conservarRutinas ? prev.arbolesPlan : {},
    planesPendientes: Boolean(dataset.planesPendientes),
    hayMasAlumnosDirectorio: Boolean(dataset.hayMasAlumnosDirectorio),
    cursorDirectorioSiguiente: dataset.cursorDirectorioSiguiente ?? null,
    directorioCargaFallida: false,
    directorioConsultado: false,
    syncVersiones: dataset.syncVersiones ?? null,
    contadoresDirectorio: dataset.contadoresDirectorio ?? null,
    datasetError: dataset.datasetError ?? null,
    planesError: dataset.planesError ?? null,
  });
  useRestoDatasetStudio.setState({ resto: dataset });
  useCobrosStore.getState().hidratarDesdeSyncStudio(dataset);
}
