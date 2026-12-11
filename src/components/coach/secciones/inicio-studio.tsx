"use client";

import * as React from "react";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { ConDatos, useDatos } from "./base";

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

export function InicioStudio(props: { initialEstado?: string }) {
  return (
    <ConDatos>
      <Inicio {...props} />
    </ConDatos>
  );
}
