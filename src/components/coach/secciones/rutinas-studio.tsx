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
  const sinPlanes = useCoachStudioStore((s) => s.planes.length === 0 && !s.planesError);
  // GOZS-1403 / ADR-007 T05b: la lista de planes bajo demanda al entrar a /studio/rutinas, reaccionando
  // también a la hidratación diferida de `StudioDatosProvider`. OPT-15 (GOZS-1667): solo la lista con
  // conteos; el árbol de un plan se pide al abrirlo en el constructor.
  // Con la lista vacía se pide una sola vez por montaje: un entrenador sin rutinas no entra en bucle.
  const listaVaciaPedida = React.useRef(false);
  React.useEffect(() => {
    if (!isLiveDatabase) return;
    if (planesPendientes || (sinPlanes && !listaVaciaPedida.current)) {
      if (sinPlanes) listaVaciaPedida.current = true;
      void useCoachStudioStore.getState().asegurarPlanesRutinas();
    }
  }, [dataset, isLiveDatabase, planesPendientes, sinPlanes]);
  return <RutinasLibrary initialDataset={dataset} />;
}

export function RutinasStudio() {
  return (
    <ConDatos titulo="Rutinas">
      <Rutinas />
    </ConDatos>
  );
}
