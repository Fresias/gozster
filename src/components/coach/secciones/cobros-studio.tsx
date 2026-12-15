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
 * GOZS-1408 / ADR-007 T05b (GOZS-1543): cuando el arranque de Studio viene de `sync_studio`,
 * `dataset.cobros` llega `undefined` (0 consultas a cobros en `/studio` Inicio) y `CobrosPanel`
 * carga cuotas/contrataciones bajo demanda reutilizando los `pagos` de `vista_pagos`.
 * Si un caller inyecta un `dataset` con `cobros` precargados (tests), se conserva esa vía.
 */
function Cobros({ pagos, ...props }: Props) {
  const { dataset } = useDatos();
  const cobrosPrecargados = Array.isArray(dataset.cobros);
  const initialDataset = React.useMemo<CobrosSupabaseDataset | undefined>(
    () =>
      cobrosPrecargados
        ? {
            cobros: dataset.cobros ?? [],
            contrataciones: dataset.contrataciones ?? [],
            planesMembresia: dataset.planesMembresia ?? [],
            alumnoActividades: dataset.alumnoActividades ?? [],
            pagos,
          }
        : undefined,
    [cobrosPrecargados, dataset, pagos],
  );
  // GOZS-1412: el permiso financiero es del perfil del usuario; sin él, Cobros enmascara los montos.
  const accesoFinanciero = dataset.accesoFinanciero ?? null;
  const initialPerfiles = React.useMemo(() => {
    if (!cobrosPrecargados || !props.currentUserId) return [];
    const viewer = { userId: props.currentUserId, rol: props.userRole, accesoFinanciero };
    return puedeVerFinanzas(viewer) ? dataset.alumnos : [];
  }, [cobrosPrecargados, dataset.alumnos, props.currentUserId, props.userRole, accesoFinanciero]);

  return (
    <CobrosPanel
      {...props}
      initialDataset={initialDataset}
      initialPerfiles={initialPerfiles}
      pagosIniciales={cobrosPrecargados ? undefined : pagos}
      accesoFinanciero={accesoFinanciero}
      isLiveMode={true}
      datasetDelLayout={cobrosPrecargados}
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
