"use client";

import * as React from "react";
import StudioCargando from "@/app/(coach)/studio/cargando";
import { StudioSankeyView } from "@/components/coach/studio-sankey-view";
import { useKpisNegocioCliente } from "@/components/coach/use-kpis-negocio-cliente";
import { crearKpisNegocioVacios } from "@/lib/kpis-negocio";
import { ConDatos, useDatos } from "./base";

const ERROR_INGRESOS = "No pudimos cargar los ingresos y la cobranza.";

function Ingresos() {
  const { userId, userRole } = useDatos();
  // GOZS-1408: el flujo se arma con los KPIs leídos en el navegador; sin dato todavía, esqueleto (no ceros).
  const { kpis, error, reintentar } = useKpisNegocioCliente(userId, userRole, ERROR_INGRESOS);
  if (!kpis && !error) return <StudioCargando />;
  return (
    <StudioSankeyView
      kpis={kpis ?? crearKpisNegocioVacios(userRole)}
      isLiveMode={true}
      errorCarga={error}
      onReintentar={reintentar}
    />
  );
}

export function IngresosStudio() {
  return (
    <ConDatos>
      <Ingresos />
    </ConDatos>
  );
}
