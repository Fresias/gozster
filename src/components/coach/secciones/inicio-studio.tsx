"use client";

import * as React from "react";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { useAlumnosEstancados } from "@/components/coach/use-alumnos-estancados";
import { ConDatos, useDatos } from "./base";

function Inicio({ initialEstado }: { initialEstado?: string }) {
  const { coachName, dataset, userRole, userId } = useDatos();
  // GOZS-1437: la lista se muestra sin esperar a estancados; la marca aparece cuando llega.
  const estancados = useAlumnosEstancados(userId);
  return (
    <CoachStudioView
      coachName={coachName}
      initialDataset={dataset}
      estancados={estancados ?? []}
      userRole={userRole}
      userId={userId}
      initialEstado={initialEstado}
    />
  );
}

export function InicioStudio(props: { initialEstado?: string }) {
  return (
    <ConDatos>
      <Inicio {...props} />
    </ConDatos>
  );
}
