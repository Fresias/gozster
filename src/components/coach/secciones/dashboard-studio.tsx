"use client";

import * as React from "react";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { useKpisNegocioCliente } from "@/components/coach/use-kpis-negocio-cliente";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { ConDatos, useDatos } from "./base";

const ERROR_KPIS = "No pudimos cargar los KPIs del negocio.";

function Dashboard() {
  const { dataset, estancados, userId, userRole } = useDatos();
  // GOZS-1408: los KPIs se leen en el navegador; mientras no llegan, la tarjeta muestra el hueco.
  const { kpis, error, reintentar } = useKpisNegocioCliente(userId, userRole, ERROR_KPIS);
  return (
    <CoachDashboardView
      initialDataset={dataset}
      estancados={estancados}
      kpis={kpis ?? (error ? crearKpisNegocioVacios(userRole) : null)}
      errorKpis={error}
      onReintentarKpis={reintentar}
      userId={userId}
    />
  );
}

export function DashboardStudio() {
  return (
    <ConDatos>
      <Dashboard />
    </ConDatos>
  );
}
