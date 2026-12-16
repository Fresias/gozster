"use client";

import * as React from "react";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { useDatosStudioSinSuspender, type DatosStudio } from "@/components/coach/studio-datos";
import { datasetYaHidratado } from "@/lib/studio-hidratacion";
import { olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { leerUsuarioIdDesdeCookieSupabase } from "@/lib/session-scope";
import { supabase } from "@/lib/supabase/client";
import { useCoachStudioStore } from "@/store/use-coach-studio";

/**
 * GOZS-1403: Agenda desbloqueada de `<ConDatos>`. No suspende esperando el dataset completo del
 * layout (cobros, contrataciones, planes ni estancados): `ClassAgenda` arranca `cargarAgenda`
 * en paralelo al dataset del layout y recibe los alumnos apenas se hidratan en el store.
 */
const sinSuscripcion = () => () => {};
const SIN_ALUMNOS: never[] = [];

export function AgendaStudio() {
  const { enProveedor, datos: datosSincronos, promesa } = useDatosStudioSinSuspender();
  if (!enProveedor) {
    throw new Error("Las secciones de Studio se renderizan dentro del layout de Studio.");
  }

  const [datosResueltos, setDatosResueltos] = React.useState<DatosStudio | null>(datosSincronos);
  const datosActuales = datosSincronos ?? datosResueltos;

  React.useEffect(() => {
    if (datosSincronos) {
      setDatosResueltos(datosSincronos);
      return;
    }
    if (!promesa) return;
    // Una promesa nueva es una cuenta nueva (ADR-007 T06): no se siguen mostrando los datos previos.
    setDatosResueltos(null);
    let vigente = true;
    void promesa.then((d) => {
      if (!vigente) return;
      if (d.userId) publicarIdentidadValidada(supabase, d.userId);
      else olvidarIdentidadAlumno();
      setDatosResueltos(d);
    });
    return () => {
      vigente = false;
    };
  }, [datosSincronos, promesa]);

  // Publicar identidad antes de los efectos de ClassAgenda para evitar GET /auth/v1/user:
  // si el layout ya llegó, usa su userId validado; si todavía viaja en carga fría, usa el sub
  // de la cookie de sesión (ya validada por el middleware al servir /studio/agenda).
  const userIdLayout = datosActuales?.userId ?? null;
  const cargandoLayout = datosActuales === null && promesa !== null;
  React.useLayoutEffect(() => {
    if (userIdLayout) {
      publicarIdentidadValidada(supabase, userIdLayout);
      return;
    }
    if (cargandoLayout) {
      const cookieUserId = leerUsuarioIdDesdeCookieSupabase();
      if (cookieUserId) publicarIdentidadValidada(supabase, cookieUserId);
    }
  }, [userIdLayout, cargandoLayout]);

  const alumnosStore = useCoachStudioStore((s) => s.alumnos);
  const isLive = useCoachStudioStore((s) => s.isLiveDatabase);
  const storeDatasetError = useCoachStudioStore((s) => s.datasetError);

  const alumnos = datosActuales
    ? isLive && datasetYaHidratado(datosActuales.dataset)
      ? alumnosStore
      : datosActuales.dataset.alumnos
    : alumnosStore;
  const initialError = datosActuales?.dataset.datasetError ?? storeDatasetError ?? null;

  // GOZS-1567: la página va dentro de `<Activity>` (`SeccionCliente`), que se hidrata en un paso
  // aparte, cuando los alumnos ya pudieron llegar al store. Al hidratar se pinta lo mismo que el
  // servidor (sin alumnos ni error); llegan en el render siguiente.
  const hidratando = React.useSyncExternalStore(sinSuscripcion, () => false, () => true);
  if (hidratando) return <ClassAgenda isLiveMode={true} alumnosDisponibles={SIN_ALUMNOS} initialError={null} />;

  return <ClassAgenda isLiveMode={true} alumnosDisponibles={alumnos} initialError={initialError} />;
}
