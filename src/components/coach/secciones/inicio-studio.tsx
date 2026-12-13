"use client";

import * as React from "react";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { useAlumnosEstancados } from "@/components/coach/use-alumnos-estancados";
import { ConDatos, useDatos } from "./base";

type PropsInicio = { initialEstado?: string };

function Inicio({ initialEstado }: PropsInicio) {
  // GOZS-1445: la primera página del directorio llega con los datos del layout (semillaDirectorio).
  const { coachName, dataset, userRole, userId, semillaDirectorio } = useDatos();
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
      semillaDirectorio={semillaDirectorio ?? null}
    />
  );
}

export function InicioStudio(props: PropsInicio) {
  return (
    <ConDatos>
      <Inicio {...props} />
    </ConDatos>
  );
}
