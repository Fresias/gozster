"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";

// GOZS-1403: modales, drawers y ChatFab diferidos con next/dynamic fuera del chunk inicial de Inicio.
// GOZS-1444: cada modal diferido lleva su propio límite (`loading: () => null`). Sin él, mientras baja su
// chunk el modal suspende hasta el límite de carga de la sección (`ConDatos`) y la página entera vuelve al
// esqueleto (y pierde el foco) al abrirlo en la primera carga.
export const AssignPlanModal = dynamic(() =>
  import("@/components/coach/assign-plan-modal").then((m) => m.AssignPlanModal),
  { loading: () => null },
);

// ADR-007 T07 (GOZS-1545): las rutinas asignables (genéricas + mías + de otros alumnos) se arman
// dentro del chunk del modal: ni el armado ni el catálogo de genéricas viajan en el JS inicial.
export const AssignRoutinePreviewModal = dynamic(
  () =>
    Promise.all([
      import("@/components/coach/assign-routine-preview-modal"),
      import("@/lib/rutinas-asignables"),
    ]).then(([modal, asignables]) => {
      type PropsModal = React.ComponentProps<typeof modal.AssignRoutinePreviewModal>;
      function AsignarRutinaConAsignables({
        datosRutinas,
        ...props
      }: Omit<PropsModal, "rutinas"> & {
        datosRutinas: Parameters<typeof asignables.construirRutinasAsignables>[0];
      }) {
        const alumnoId = props.alumno?.id;
        const rutinas = React.useMemo(
          () => (alumnoId ? asignables.construirRutinasAsignables(datosRutinas, alumnoId) : []),
          [datosRutinas, alumnoId],
        );
        return <modal.AssignRoutinePreviewModal {...props} rutinas={rutinas} />;
      }
      return AsignarRutinaConAsignables;
    }),
  { loading: () => null },
);

export const AthletePreviewModal = dynamic(() =>
  import("@/components/coach/athlete-preview-modal").then((m) => m.AthletePreviewModal),
  { loading: () => null },
);

export const InviteStudentModal = dynamic(() =>
  import("@/components/coach/invite-student-modal").then((m) => m.InviteStudentModal),
  { loading: () => null },
);

export const HistoricalLoadsDrawer = dynamic(() =>
  import("@/components/coach/historical-loads-drawer").then((m) => m.HistoricalLoadsDrawer),
  { loading: () => null },
);

export const ChatFab = dynamic(() =>
  import("@/components/coach/chat-fab").then((m) => m.ChatFab),
);

export const RoutineBuilderModal = dynamic(() =>
  import("@/components/coach/routine-builder/routine-builder-modal").then((m) => m.RoutineBuilderModal),
  { loading: () => null },
);

export const QuickSwapModal = dynamic(() =>
  import("@/components/coach/quick-swap-modal").then((m) => m.QuickSwapModal),
  { loading: () => null },
);

export const WhatsAppTemplateModal = dynamic(() =>
  import("@/components/coach/whatsapp-template-modal").then((m) => m.WhatsAppTemplateModal),
  { loading: () => null },
);

// ADR-007 T07 (GOZS-1545): «Clases de hoy» trae el store de clases (~35 KB, compartido con Agenda y
// Athlete); sale del JS inicial y baja en paralelo a la hidratación. El hueco conserva el alto.
export const ClasesHoyAtajosChat = dynamic(
  () => import("@/components/coach/clases-hoy-atajos-chat").then((m) => m.ClasesHoyAtajosChat),
  {
    // GOZS-1560: con el bloque `clases_hoy` del snapshot el dato ya está; mientras baja el chunk queda
    // el hueco sin esqueleto (`data-carga-diferida`: la pintura previa espera a que se reemplace).
    loading: () =>
      useInicioStudioSync.getState().clasesHoy ? (
        <div className="h-full min-h-48" aria-hidden="true" data-carga-diferida="" />
      ) : (
        <Skeleton className="h-full min-h-48" />
      ),
  },
);

// GOZS-1742: la primera fila de Inicio en el celular (la próxima clase) usa el mismo store de clases;
// viaja en el mismo chunk diferido que «Clases de hoy». Mientras baja, la lista empieza por los pendientes.
export const FilaProximaClase = dynamic(
  () => import("@/components/coach/clases-hoy-atajos-chat").then((m) => m.FilaProximaClase),
  { loading: () => null },
);

// GOZS-1743: Inicio en el celular (G1, sus hojas, Cobrado y los estados vacío y sin conexión) baja en
// su propio chunk: el shell prerenderizado es el de escritorio y el JS inicial de /studio no lo carga
// (ADR-007 T03). Mientras baja queda un esqueleto con el alto de las fichas.
export const InicioMovilConectado = dynamic(
  () => import("@/components/coach/inicio/inicio-movil-conectado").then((m) => m.InicioMovilConectado),
  { loading: () => <Skeleton className="h-64 w-full" /> },
);
