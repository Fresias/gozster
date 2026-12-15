"use client";

import * as React from "react";
import { ViewTransition } from "react";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { SemillaDirectorio } from "@/services/vista-alumnos-service";
import { vigilarSesionCatalogo } from "@/lib/catalogo-ejercicios-cache";
import { publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { cargarCatalogoEjercicios, hidratarStudioUnaVez, datasetYaHidratado, useRestoDatasetStudio } from "@/lib/studio-hidratacion";
import { supabase } from "@/lib/supabase/client";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { recibirSemillaDirectorio } from "@/store/use-vista-alumnos";

/** GOZS-1299: lo que el layout de Studio trae una sola vez y comparten todas las secciones. */
export interface DatosStudio {
  coachName: string;
  userRole: string;
  userId: string | null;
  dataset: LiveSupabaseDataset;
  /** GOZS-1445: primera página del directorio de Alumnos y sus contadores (null si no se pudo leer). */
  semillaDirectorio?: SemillaDirectorio | null;
}

type DatosOPromesa = DatosStudio | Promise<DatosStudio>;

// La promesa que llega del servidor (Flight) es un thenable: se reconoce por `then`.
const esPromesa = (d: DatosOPromesa): d is Promise<DatosStudio> =>
  typeof (d as { then?: unknown }).then === "function";

const DatosStudioContext = React.createContext<DatosOPromesa | null>(null);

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
    vigilarSesionCatalogo(supabase);
  }, []);
  // Se empieza a leer apenas monta el armazón, en paralelo con el dataset que todavía viaja desde
  // el servidor: así el catálogo no llega más tarde que cuando venía dentro del documento.
  const userIdInicial = !esPromesa(datos) ? datos.userId : undefined;
  React.useEffect(() => {
    if (catalogoAparte) void cargarCatalogoEjercicios({ userId: userIdInicial });
  }, [catalogoAparte, userIdInicial]);
  // Una sola vez por dataset (misma promesa entre secciones; `router.refresh()` trae otra).
  React.useEffect(() => {
    let vigente = true;
    void Promise.resolve(datos).then((d) => {
      datosLlegaron = true;
      if (vigente) {
        if (d.userId) {
          publicarIdentidadValidada(supabase, d.userId);
          vigilarSesionCatalogo(supabase, d.userId);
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
  const datos = React.useContext(DatosStudioContext);
  if (datos === null) return null;
  return esPromesa(datos) ? React.use(datos) : datos;
}

/**
 * Lee el contexto de `StudioDatosProvider` sin suspender (`React.use`): sirve para secciones como
 * Agenda cuya grilla arranca en paralelo al dataset completo del layout en carga fría.
 */
export function useDatosStudioSinSuspender(): {
  enProveedor: boolean;
  datos: DatosStudio | null;
  promesa: Promise<DatosStudio> | null;
} {
  const valor = React.useContext(DatosStudioContext);
  if (valor === null) return { enProveedor: false, datos: null, promesa: null };
  if (esPromesa(valor)) return { enProveedor: true, datos: null, promesa: valor };
  return { enProveedor: true, datos: valor, promesa: null };
}

/**
 * Envuelve una sección que usa el dataset. Solo pone un límite de carga (con `respaldo`) si el dataset
 * todavía no llegó: en la primera carga se ve el esqueleto. Después no hay límite: si algo de la sección
 * nueva suspende (su código en frío, por ejemplo), la navegación conserva la página anterior en vez de
 * mostrar el esqueleto (que sería una segunda transición). Se decide al montar, así no cambia el árbol.
 */
export function ConDatosStudio({ respaldo, children }: { respaldo: React.ReactNode; children: React.ReactNode }) {
  const datos = React.useContext(DatosStudioContext);
  // GOZS-1444: con el armazón prerenderizado (PPR) la página llega en un tramo que se hidrata después
  // del layout, cuando el efecto del proveedor ya pudo marcar `datosLlegaron`. Al hidratar se decide
  // igual que el servidor (que nunca ve `datosLlegaron`); `datosLlegaron` vale para lo que monta después.
  const hidratando = React.useSyncExternalStore(sinSuscripcion, () => false, () => true);
  const [conLimite] = React.useState(
    () => datos !== null && esPromesa(datos) && (hidratando || !datosLlegaron),
  );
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
