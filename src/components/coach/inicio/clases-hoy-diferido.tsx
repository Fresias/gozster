"use client";

import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";

// GOZS-1867: separado de `diferidos.tsx` (los modales de Inicio). «Clases de hoy» se ve en el primer render
// de Inicio y lo importa `resumen-inicio.tsx`; si siguiera ahí, arrastraría las declaraciones de todos los
// modales al JS inicial de /studio.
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
