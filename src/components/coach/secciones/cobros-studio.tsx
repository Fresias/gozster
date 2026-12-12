"use client";

import * as React from "react";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { puedeVerFinanzasAlumno } from "@/lib/entrenador-apoyo";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import type { CobrosSupabaseDataset } from "@/services/cobros-service";
import type { Pago } from "@/types/database.types";
import { ConDatos, useDatos } from "./base";

interface Props {
  pagos: Pago[];
  kpis: KpisNegocio;
  currentUserId: string | null;
  userRole: string;
  initialError: string | null;
}

/**
 * GOZS-1408: Cobros arma su dataset con lo que el layout ya trajo (cobros, contrataciones, planes,
 * actividades y alumnos) más los pagos que lee la página; no relee esas tablas en cada visita.
 */
function Cobros({ pagos, ...props }: Props) {
  const { dataset } = useDatos();
  const initialDataset = React.useMemo<CobrosSupabaseDataset>(
    () => ({
      cobros: dataset.cobros ?? [],
      contrataciones: dataset.contrataciones ?? [],
      planesMembresia: dataset.planesMembresia ?? [],
      alumnoActividades: dataset.alumnoActividades ?? [],
      pagos,
    }),
    [dataset, pagos],
  );
  const initialPerfiles = React.useMemo(() => {
    if (!props.currentUserId) return [];
    const viewer = { userId: props.currentUserId, rol: props.userRole };
    return dataset.alumnos.filter((p) => puedeVerFinanzasAlumno(p, viewer));
  }, [dataset.alumnos, props.currentUserId, props.userRole]);

  return (
    <CobrosPanel
      {...props}
      initialDataset={initialDataset}
      initialPerfiles={initialPerfiles}
      isLiveMode={true}
      datasetDelLayout
    />
  );
}

export function CobrosStudio(props: Props) {
  return (
    <ConDatos>
      <Cobros {...props} />
    </ConDatos>
  );
}
