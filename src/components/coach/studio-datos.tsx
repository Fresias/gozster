"use client";

import * as React from "react";
import { ViewTransition } from "react";
import { mapearSyncStudioRpc, type LiveSupabaseDataset, type SyncStudioBloques } from "@/services/alumnos-service";
import { armarSemillaDirectorio, type ConteoDirectorio, type PaginaVistaAlumnos, type SemillaDirectorio } from "@/services/vista-alumnos-service";
import { vigilarSesionCatalogo } from "@/lib/catalogo-ejercicios-cache";
import { publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { cargarCatalogoEjercicios, hidratarStudioUnaVez, datasetYaHidratado, useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import type { StudioSnapshotGuardado } from "@/lib/studio-snapshot-cache";
import { obtenerSupabase } from "@/lib/supabase/perezoso";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { recibirSemillaDirectorio } from "@/store/use-vista-alumnos";
import type { EntrenadorStaff, PlanMembresia } from "@/types/database.types";

/** GOZS-1299: lo que el layout de Studio trae una sola vez y comparten todas las secciones. */
export interface DatosStudio {
  coachName: string;
  userRole: string;
  userId: string | null;
  dataset: LiveSupabaseDataset;
  /** GOZS-1445: primera página del directorio de Alumnos y sus contadores (null si no pudimos leer). */
  semillaDirectorio?: SemillaDirectorio | null;
}

type DatosOPromesa = DatosStudio | Promise<DatosStudio>;

/** Puente interno que comparte `DatosStudioContext` entre `StudioDatosProvider` y `StudioLocalFirstProvider`. */
export interface ContextoDatosStudioLocalFirst {
  readonly __localFirst: true;
  datos: DatosStudio | null;
  promesa: Promise<DatosStudio> | null;
  /**
   * GOZS-1554: true cuando ya se sabe si hay snapshot local. Hasta entonces (prerender, hidratación
   * y la lectura de la Cache API) las secciones muestran un marcador neutro, no el esqueleto.
   */
  lecturaLocalResuelta?: boolean;
}

type ValorContextoDatos = DatosOPromesa | ContextoDatosStudioLocalFirst | null;

// La promesa que llega del servidor (Flight) es un thenable: se reconoce por `then`.
const esPromesa = (d: ValorContextoDatos): d is Promise<DatosStudio> =>
  d !== null && typeof (d as { then?: unknown }).then === "function";

const esLocalFirst = (d: ValorContextoDatos): d is ContextoDatosStudioLocalFirst =>
  d !== null && typeof d === "object" && "__localFirst" in d && d.__localFirst === true;

export const DatosStudioContext = React.createContext<ValorContextoDatos>(null);

/**
 * Construye `DatosStudio` (mismo contrato consumido por los 10 componentes de `secciones/*.tsx`)
 * a partir de un `StudioSnapshotGuardado` hidratado desde Cache API o devuelto por `sync_studio`.
 */
export function construirDatosStudioDesdeSnapshot(
  snapshot: StudioSnapshotGuardado | null,
  opciones?: { userId?: string | null; errorMensaje?: string | null },
): DatosStudio {
  if (!snapshot) {
    const vacio = mapearSyncStudioRpc(null, { currentUserId: opciones?.userId ?? null });
    vacio.dataset.datasetError = opciones?.errorMensaje ?? null;
    return {
      userRole: vacio.userRole,
      coachName: "",
      userId: opciones?.userId ?? null,
      dataset: vacio.dataset,
      semillaDirectorio: null,
    };
  }

  const contadores =
    snapshot.contadores && typeof snapshot.contadores.todos === "number"
      ? (snapshot.contadores as ConteoDirectorio)
      : undefined;
  const directorioP1 =
    snapshot.directorio_p1 && Array.isArray(snapshot.directorio_p1.filas)
      ? (snapshot.directorio_p1 as PaginaVistaAlumnos)
      : undefined;

  const bloques: SyncStudioBloques = {
    perfil: snapshot.perfil,
    staff: Array.isArray(snapshot.staff) ? (snapshot.staff as EntrenadorStaff[]) : [],
    planes_membresia: Array.isArray(snapshot.planes_membresia)
      ? (snapshot.planes_membresia as PlanMembresia[])
      : [],
    contadores,
    directorio_p1: directorioP1,
  };

  const sync = mapearSyncStudioRpc(
    {
      sin_cambios: false,
      versiones: snapshot.versiones,
      bloques,
    },
    {
      currentUserId: snapshot.userId,
      currentUserRol: snapshot.perfil?.rol,
    },
  );

  const resolvedUserId = sync.userId || snapshot.userId;
  const userRole = sync.userRole || snapshot.perfil?.rol || "ENTRENADOR";
  const semillaDirectorio =
    userRole.toUpperCase() === "ALUMNO"
      ? null
      : armarSemillaDirectorio(resolvedUserId, sync.directorioP1, sync.contadores);

  return {
    userRole,
    coachName: sync.coachName,
    userId: resolvedUserId,
    dataset: sync.dataset,
    semillaDirectorio,
  };
}

/**
 * true cuando el dataset del layout ya llegó en esta sesión: desde ahí las secciones no necesitan
 * límite de carga (`router.refresh()` es una transición y conserva la página mientras llega el nuevo).
 */
let datosLlegaron = false;

const sinSuscripcion = () => () => {};

export function StudioDatosProvider({
  datos,
  catalogoAparte = false,
  children,
}: {
  datos: DatosOPromesa;
  /** El dataset del layout viene sin el catálogo de ejercicios: lo lee el navegador. */
  catalogoAparte?: boolean;
  children: React.ReactNode;
}) {
  // Vigila SIGNED_OUT y cambio de userId para purgar la caché del catálogo en este navegador.
  React.useEffect(() => {
    void obtenerSupabase().then((supabase) => vigilarSesionCatalogo(supabase));
  }, []);
  // Se empieza a leer apenas monta el armazón, en paralelo con el dataset que todavía viaja desde
  // el servidor: así el catálogo no llega más tarde que cuando venía dentro del documento.
  const userIdInicial = !esPromesa(datos) ? datos.userId : undefined;
  const versionCatalogoInicial = !esPromesa(datos)
    ? (datos.dataset.syncVersiones?.catalogo ?? null)
    : undefined;
  React.useEffect(() => {
    if (catalogoAparte) {
      void cargarCatalogoEjercicios({
        userId: userIdInicial,
        versionConocida: versionCatalogoInicial,
      });
    }
  }, [catalogoAparte, userIdInicial, versionCatalogoInicial]);
  // Una sola vez por dataset (misma promesa entre secciones; `router.refresh()` trae otra).
  React.useEffect(() => {
    let vigente = true;
    void Promise.resolve(datos).then((d) => {
      datosLlegaron = true;
      if (vigente) {
        if (d.userId) {
          const userId = d.userId;
          void obtenerSupabase().then((supabase) => {
            publicarIdentidadValidada(supabase, userId);
            vigilarSesionCatalogo(supabase, userId);
          });
        }
        hidratarStudioUnaVez(d.dataset);
        // GOZS-1445: desde acá, en cualquier sección, un cobro o un alta deja vieja la semilla.
        recibirSemillaDirectorio(d.semillaDirectorio);
      }
    });
    return () => {
      vigente = false;
    };
  }, [datos]);
  return <DatosStudioContext.Provider value={datos}>{children}</DatosStudioContext.Provider>;
}

/**
 * Datos del layout; null fuera de Studio (specs que renderizan una vista suelta). Suspende solo
 * mientras la promesa de la primera carga no llegó; después devuelve el valor en el mismo render.
 */
export function useDatosStudio(): DatosStudio | null {
  const valor = React.useContext(DatosStudioContext);
  if (valor === null) return null;
  if (esLocalFirst(valor)) return valor.datos;
  return esPromesa(valor) ? React.use(valor) : valor;
}

/**
 * Lee el contexto de `StudioDatosProvider` / `StudioLocalFirstProvider` sin suspender (`React.use`):
 * sirve para secciones como Agenda cuya grilla arranca en paralelo al dataset en carga fría.
 */
export function useDatosStudioSinSuspender(): {
  enProveedor: boolean;
  datos: DatosStudio | null;
  promesa: Promise<DatosStudio> | null;
} {
  const valor = React.useContext(DatosStudioContext);
  if (valor === null) return { enProveedor: false, datos: null, promesa: null };
  if (esLocalFirst(valor)) {
    return {
      enProveedor: true,
      datos: valor.datos,
      promesa: valor.datos ? null : valor.promesa,
    };
  }
  if (esPromesa(valor)) return { enProveedor: true, datos: null, promesa: valor };
  return { enProveedor: true, datos: valor, promesa: null };
}

/**
 * GOZS-1554: lugar de la sección mientras se lee el snapshot local. Sin brillo ni bloques: en una
 * recarga con snapshot dura menos que un cuadro y no tiene que verse como una carga.
 * GOZS-1560 (T10b): sin `aria-busy`. Va en el HTML estático y el parser lo inserta antes de que el
 * script de la pintura previa corra: `<main>` no anuncia una carga en ningún cuadro de la recarga.
 */
function CargaLocalPendiente() {
  return (
    <div role="status" data-testid="studio-carga-local" className="min-h-[50dvh]">
      <span className="sr-only">Cargando Coach Studio</span>
    </div>
  );
}

/**
 * Envuelve una sección que usa el dataset.
 * - Bajo `StudioLocalFirstProvider` (ADR-007 T06):
 *   - Si `esperarDatos` (secciones cliente que llaman `useDatos()`): en SSR, hidratación y mientras
 *     se lee el snapshot muestra un marcador neutro (GOZS-1554); `respaldo` solo en primera visita sin snapshot; en cuanto hidrata desde `gozs-studio-snapshot-v1` (< 80 ms) o
 *     llega el primer `sync_studio`, muestra `children` sin volver al esqueleto al abrir modales.
 *   - Si `!esperarDatos` (páginas servidor con `<Suspense>` propio como Agenda/Auditoría/Cobros/Ranking):
 *     mantiene el límite `<React.Suspense>` en primera carga/prerender para servir el shell estático.
 * - Bajo `StudioDatosProvider` (tests unitarios): conserva el comportamiento con `Promise` + `<Suspense>`.
 */
export function ConDatosStudio({
  respaldo,
  esperarDatos = true,
  sinMarcador = false,
  children,
}: {
  respaldo: React.ReactNode;
  esperarDatos?: boolean;
  /** El esqueleto ya está a la vista (lo mandó el servidor): se sigue viendo, en vez del marcador vacío. */
  sinMarcador?: boolean;
  children: React.ReactNode;
}) {
  const valor = React.useContext(DatosStudioContext);
  // GOZS-1444: con el armazón prerenderizado la página llega en un tramo que se hidrata después
  // del layout, cuando el efecto del proveedor ya pudo marcar `datosLlegaron`. Al hidratar se decide
  // igual que el servidor (que nunca ve `datosLlegaron`); `datosLlegaron` vale para lo que monta después.
  const hidratando = React.useSyncExternalStore(sinSuscripcion, () => false, () => true);
  const [conLimite] = React.useState(
    () =>
      valor !== null &&
      ((esPromesa(valor) && (hidratando || !datosLlegaron)) ||
        (esLocalFirst(valor) && !esperarDatos && (hidratando || valor.datos === null))),
  );

  if (esLocalFirst(valor)) {
    if (esperarDatos) {
      // GOZS-1567: la página va dentro de `<Activity>` (`SeccionCliente`), que se hidrata en un paso
      // aparte, cuando el proveedor ya pudo resolver la lectura local. Al hidratar se pinta lo mismo
      // que el servidor (el marcador); los datos entran en el render siguiente.
      if (hidratando && !sinMarcador) return <CargaLocalPendiente />;
      if (hidratando || valor.datos === null) {
        // GOZS-1554: con snapshot, el directorio reemplaza a este marcador antes del primer cuadro;
        // el esqueleto queda para cuando ya se sabe que no hay copia local (primera visita).
        if (!sinMarcador && valor.lecturaLocalResuelta === false) return <CargaLocalPendiente />;
        return <ViewTransition key="esqueleto" exit="s-vt-revela" default="none">{respaldo}</ViewTransition>;
      }
      // GOZS-1596: con otra `key`, sale el esqueleto y entra la sección. Sin ella React actualizaba el mismo
      // <ViewTransition> y no animaba nada.
      return <ViewTransition key="contenido" enter="s-vt-revela" default="none">{children}</ViewTransition>;
    }
    if (!conLimite) return <>{children}</>;
    return (
      <React.Suspense fallback={<ViewTransition exit={sinMarcador ? "none" : "s-vt-revela"} default="none">{respaldo}</ViewTransition>}>
        <ViewTransition enter={sinMarcador ? "none" : "s-vt-revela"} default="none">
          {children}
        </ViewTransition>
      </React.Suspense>
    );
  }

  if (!conLimite) return <>{children}</>;
  // GOZS-1444: el esqueleto → contenido de la primera carga se anima acá (sale el esqueleto, entra la
  // sección) y no con el `update` del <ViewTransition> de la página, que solo anima el cambio de sección.
  return (
    <React.Suspense fallback={<ViewTransition exit="s-vt-revela" default="none">{respaldo}</ViewTransition>}>
      <ViewTransition enter="s-vt-revela" default="none">
        {children}
      </ViewTransition>
    </React.Suspense>
  );
}

type Actualizar = React.SetStateAction<LiveSupabaseDataset>;

/**
 * Dataset vivo para la Biblioteca: si el dataset del layout ya está en los stores, lee y escribe
 * ahí (alumnos, planes, árbol y catálogo en el store de Studio; el resto en `useRestoDatasetStudio`),
 * así lo que cambia en Rutinas se ve en Inicio y no se pierde al cambiar de sección. Si no, estado local.
 */
export function useDatasetVivo(inicial: LiveSupabaseDataset): [LiveSupabaseDataset, (a: Actualizar) => void] {
  const [local, setLocal] = React.useState(inicial);
  const resto = useRestoDatasetStudio((s) => s.resto);
  const alumnos = useCoachStudioStore((s) => s.alumnos);
  const planes = useCoachStudioStore((s) => s.planes);
  const dias = useCoachStudioStore((s) => s.dias);
  const ejerciciosEnRutina = useCoachStudioStore((s) => s.ejerciciosEnRutina);
  const ejercicios = useCoachStudioStore((s) => s.ejercicios);
  const planesError = useCoachStudioStore((s) => s.planesError);
  const isLive = useCoachStudioStore((s) => s.isLiveDatabase);
  const compartido = isLive && resto !== null && datasetYaHidratado(inicial);

  const vivo = React.useMemo<LiveSupabaseDataset>(
    () =>
      compartido && resto
        ? { ...resto, alumnos, planes, dias, ejerciciosEnRutina, ejercicios, planesError }
        : local,
    [compartido, resto, alumnos, planes, dias, ejerciciosEnRutina, ejercicios, planesError, local],
  );

  const vivoRef = React.useRef(vivo);
  vivoRef.current = vivo;

  const actualizar = React.useCallback(
    (a: Actualizar) => {
      if (!compartido) {
        setLocal(a);
        return;
      }
      const siguiente = typeof a === "function" ? a(vivoRef.current) : a;
      vivoRef.current = siguiente;
      useCoachStudioStore.setState({
        alumnos: siguiente.alumnos,
        planes: siguiente.planes,
        dias: siguiente.dias,
        ejerciciosEnRutina: siguiente.ejerciciosEnRutina,
        ejercicios: siguiente.ejercicios,
        planesError: siguiente.planesError ?? null,
      });
      useRestoDatasetStudio.setState({ resto: siguiente });
    },
    [compartido],
  );

  return [vivo, actualizar];
}
