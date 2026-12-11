"use client";

import * as React from "react";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import { ConDatos, useDatos } from "./base";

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

export function DashboardStudio(props: { kpis: KpisNegocio; errorKpis: string | null }) {
  return (
    <ConDatos>
      <Dashboard {...props} />
    </ConDatos>
  );
}
