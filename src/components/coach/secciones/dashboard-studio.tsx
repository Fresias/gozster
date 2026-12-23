"use client";

import * as React from "react";
import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { useKpisNegocioCliente } from "@/components/coach/use-kpis-negocio-cliente";
import { useAlumnosEstancados } from "@/components/coach/use-alumnos-estancados";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { ConDatos, useDatos } from "./base";

const ERROR_KPIS = "No pudimos cargar los KPIs del negocio.";

function Dashboard() {
  const { dataset, userId, userRole } = useDatos();
  // GOZS-1437: `null` mientras no llegó; el panel de estancados muestra su esqueleto.
  const estancados = useAlumnosEstancados(userId);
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
    <ConDatos titulo="Métricas & Retención" descripcion="Métricas de retención del gimnasio y supervisión automática de sobrecarga progresiva." indicadores={1}>
      <Dashboard />
    </ConDatos>
  );
}
