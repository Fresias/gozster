"use client";

import * as React from "react";
import { despuesDelArranqueStudio } from "@/lib/arranque-studio";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";
import { useOrganizacion } from "@/store/use-organizacion";

/**
 * GOZS-1769: carga el contexto multi-org una vez por cuenta, después del arranque de Studio
 * (ADR-007: el montaje inicial hace un solo viaje, `sync_studio`).
 */
export function useCargarContextoOrg() {
  const userId = useInicioStudioSync((s) => s.userId);
  React.useEffect(() => {
    if (!userId) return;
    return despuesDelArranqueStudio(() => {
      const s = useOrganizacion.getState();
      if (s.userId === userId && (s.estado === "listo" || s.estado === "cargando")) return;
      void s.cargar(userId);
    });
  }, [userId]);
}
