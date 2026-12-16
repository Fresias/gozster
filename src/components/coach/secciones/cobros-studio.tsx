"use client";

import * as React from "react";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { puedeVerFinanzas } from "@/lib/entrenador-apoyo";
import type { KpisNegocio } from "@/lib/kpis-negocio";
import type { CobrosSupabaseDataset, CursorPagos, PeriodoPagos } from "@/services/cobros-service";
import type { Pago } from "@/types/database.types";
import { ConDatos, useDatos } from "./base";

interface Props {
  pagos: Pago[];
  /** GOZS-1446: cursor de la página siguiente de pagos (null = el período entró en la primera). */
  cursorPagos?: CursorPagos | null;
  periodoPagos?: PeriodoPagos;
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
  // GOZS-1412: el permiso financiero es del perfil del usuario; sin él, Cobros enmascara los montos.
  const accesoFinanciero = dataset.accesoFinanciero ?? null;
  const initialPerfiles = React.useMemo(() => {
    if (!props.currentUserId) return [];
    const viewer = { userId: props.currentUserId, rol: props.userRole, accesoFinanciero };
    return puedeVerFinanzas(viewer) ? dataset.alumnos : [];
  }, [dataset.alumnos, props.currentUserId, props.userRole, accesoFinanciero]);

  return (
    <CobrosPanel
      {...props}
      initialDataset={initialDataset}
      initialPerfiles={initialPerfiles}
      accesoFinanciero={accesoFinanciero}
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
