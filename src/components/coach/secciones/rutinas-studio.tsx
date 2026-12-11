"use client";

import * as React from "react";
import { RutinasLibrary } from "@/components/coach/rutinas-library";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { ConDatos, useDatos } from "./base";

function Rutinas() {
  const { dataset } = useDatos();
  // GOZS-1403: árbol días → ejercicios bajo demanda al entrar a /studio/rutinas.
  React.useEffect(() => {
    void useCoachStudioStore.getState().asegurarArbolRutinas();
  }, [dataset]);
  return <RutinasLibrary initialDataset={dataset} />;
}

export function RutinasStudio() {
  return (
    <ConDatos>
      <Rutinas />
    </ConDatos>
  );
}
