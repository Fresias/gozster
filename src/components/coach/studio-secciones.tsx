"use client";

import * as React from "react";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { RutinasLibrary } from "@/components/coach/rutinas-library";
import { ClassAgenda } from "@/components/coach/class-agenda";
import { ConDatosStudio, useDatosStudio } from "@/components/coach/studio-datos";
import { datasetYaHidratado } from "@/lib/studio-hidratacion";
import { publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { supabase } from "@/lib/supabase/client";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import StudioCargando from "@/app/(coach)/studio/cargando";

/**
 * GOZS-1299: secciones de Studio como vistas de cliente sobre el dataset que el layout trajo una
 * vez. Cambiar de sección no pide datos: cada vista lee el store (vivo) o, antes de hidratarlo, la
 * foto del layout. El esqueleto (`StudioCargando`) solo se ve mientras llega la primera carga.
 */
function ConDatos({ children }: { children: React.ReactNode }) {
  return <ConDatosStudio respaldo={<StudioCargando />}>{children}</ConDatosStudio>;
}

function useDatos() {
  const datos = useDatosStudio();
  if (!datos) throw new Error("Las secciones de Studio se renderizan dentro del layout de Studio.");
  // El servidor ya validó la sesión de esta carga. Se publica antes de los efectos de la sección
  // (por eso es de layout): los stores no le vuelven a preguntar a Auth quién es el usuario.
  const userId = datos.userId;
  React.useLayoutEffect(() => {
    if (userId) publicarIdentidadValidada(supabase, userId);
  }, [userId]);
  return datos;
}

function Inicio({ initialEstado }: { initialEstado?: string }) {
  const { coachName, dataset, estancados, userRole, userId } = useDatos();
  return (
    <CoachStudioView
      coachName={coachName}
      initialDataset={dataset}
      estancados={estancados}
      userRole={userRole}
      userId={userId}
      initialEstado={initialEstado}
    />
  );
}

function Dashboard({ kpis, errorKpis }: { kpis: KpisNegocio; errorKpis: string | null }) {
  const { dataset, estancados, userId } = useDatos();
  return (
    <CoachDashboardView
      initialDataset={dataset}
      estancados={estancados}
      kpis={kpis}
      errorKpis={errorKpis}
      userId={userId}
    />
  );
}

function Rutinas() {
  const { dataset } = useDatos();
  return <RutinasLibrary initialDataset={dataset} />;
}

function Agenda() {
  const { dataset } = useDatos();
  const alumnosStore = useCoachStudioStore((s) => s.alumnos);
  const isLive = useCoachStudioStore((s) => s.isLiveDatabase);
  // Alumnos vivos (una baja o un alta en otra sección se ven acá) o la foto del layout hasta hidratar.
  const alumnos = isLive && datasetYaHidratado(dataset) ? alumnosStore : dataset.alumnos;
  return <ClassAgenda isLiveMode={true} alumnosDisponibles={alumnos} initialError={dataset.datasetError ?? null} />;
}

export function InicioStudio(props: { initialEstado?: string }) {
  return (
    <ConDatos>
      <Inicio {...props} />
    </ConDatos>
  );
}

export function DashboardStudio(props: { kpis: KpisNegocio; errorKpis: string | null }) {
  return (
    <ConDatos>
      <Dashboard {...props} />
    </ConDatos>
  );
}

export function RutinasStudio() {
  return (
    <ConDatos>
      <Rutinas />
    </ConDatos>
  );
}

export function AgendaStudio() {
  return (
    <ConDatos>
      <Agenda />
    </ConDatos>
  );
}
