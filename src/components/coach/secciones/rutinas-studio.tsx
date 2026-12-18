"use client";

import * as React from "react";
import { RutinasLibrary } from "@/components/coach/rutinas-library";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { ConDatos, useDatos } from "./base";

function Rutinas() {
  // GOZS-1591: la lista de rutinas no pide el catálogo de ejercicios; lo pide el constructor al
  // abrirse (`useCatalogoBajoDemanda` en RoutineBuilderModal).
  const { dataset } = useDatos();
  const isLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);
  const planesPendientes = useCoachStudioStore((s) => s.planesPendientes);
  const arbolRutinasPendiente = useCoachStudioStore((s) => s.arbolRutinasPendiente);
  // GOZS-1403 / ADR-007 T05b: planes y árbol días → ejercicios bajo demanda al entrar a
  // /studio/rutinas, reaccionando también a la hidratación diferida de `StudioDatosProvider`.
  React.useEffect(() => {
    if (!isLiveDatabase && !planesPendientes && !arbolRutinasPendiente) return;
    if (planesPendientes || arbolRutinasPendiente) {
      void useCoachStudioStore.getState().asegurarArbolRutinas();
    }
  }, [dataset, isLiveDatabase, planesPendientes, arbolRutinasPendiente]);
  return <RutinasLibrary initialDataset={dataset} />;
}

export function RutinasStudio() {
  return (
    <ConDatos>
      <Rutinas />
    </ConDatos>
  );
}
