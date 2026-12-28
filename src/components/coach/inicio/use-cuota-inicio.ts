import * as React from "react";
import type { CoachStudioState } from "@/store/use-coach-studio";
import { useCobrosStore, contarCuotasVencidasDataset } from "@/store/use-cobros-store";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { type EstadoCobroAlumno, mapaEstadoCobros, resolverEstadoCuotaDirectorio } from "@/lib/estado-cuota-directorio";
import type { Perfil } from "@/types/database.types";
import { claveDia } from "@/lib/hora-gimnasio";
import { cuotaDeServidor } from "@/components/coach/directorio/columnas-alumnos";
import type { FiltroCuotaInicio } from "./filtro-cuota";

interface EntradaCuotaInicio {
  initialEstado: string | null;
  estadoUrl: string | null;
  setCurrentPage: (page: number) => void;
  hasInitialData: boolean;
  useHydratedStore: boolean;
  initialDataset: LiveSupabaseDataset | null | undefined;
  isLiveInicio: boolean;
  store: CoachStudioState;
}

/** Filtro de cuota del directorio (también en la URL) y estado de cuota de cada alumno. */
export function useCuotaInicio({
  initialEstado,
  estadoUrl,
  setCurrentPage,
  hasInitialData,
  useHydratedStore,
  initialDataset,
  isLiveInicio,
  store,
}: EntradaCuotaInicio) {
  "use no memo"; // Igual que Inicio antes de partirlo: sin React Compiler.
  // Sincronización bidireccional del filtro activo con la URL mediante querystring ?estado=... (GOZS-394)
  const getFilterFromEstadoParam = React.useCallback(
    (param: string | null | undefined): FiltroCuotaInicio => {
      if (!param) return "ALL";
      const p = param.toLowerCase().trim();
      if (p === "pago_pendiente" || p === "pendiente" || p === "por_vencer") {
        return "PENDIENTE";
      }
      if (p === "vencida") {
        return "VENCIDA";
      }
      if (p === "al_dia" || p === "activa") {
        return "ACTIVA";
      }
      if (p === "nuevos" || p === "nuevo") {
        return "NUEVOS";
      }
      return "ALL";
    },
    [],
  );

  // GOZS-1297: la URL se lee con useSearchParams (Next la sincroniza con pushState, replaceState y «Atrás»);
  // GOZS-1572: la lee `CoachStudioView` y llega como `estadoUrl` / `idAlumnoUrl`.
  const [paymentFilter, setPaymentFilter] = React.useState<
    FiltroCuotaInicio
  >(() => getFilterFromEstadoParam(initialEstado ?? estadoUrl));
  // Si `?estado=` cambia después (Atrás/Adelante del navegador), el filtro lo sigue.
  const [estadoUrlVisto, setEstadoUrlVisto] = React.useState(estadoUrl);
  if (estadoUrlVisto !== estadoUrl) {
    setEstadoUrlVisto(estadoUrl);
    setPaymentFilter(getFilterFromEstadoParam(estadoUrl));
  }

  const handlePaymentFilterChange = (filter: FiltroCuotaInicio) => {
    setPaymentFilter(filter);
    setCurrentPage(1);

    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (filter === "PENDIENTE") {
        url.searchParams.set("estado", "pago_pendiente");
      } else if (filter === "VENCIDA") {
        url.searchParams.set("estado", "vencida");
      } else if (filter === "ACTIVA") {
        url.searchParams.set("estado", "al_dia");
      } else if (filter === "NUEVOS") {
        url.searchParams.set("estado", "nuevos");
      } else {
        url.searchParams.delete("estado");
      }
      window.history.replaceState(null, "", url.pathname + (url.search ? url.search : ""));
    }
  };

  // Fuente única de estado comercial (GOZS-694 + GOZS-1102 B-N2):
  // combina v_estado_alumno con los cobros reales visibles (SSR o store hidratado).
  // Un cobro PENDIENTE o VENCIDO nunca permite mostrar "Al día", y SIN_CONTRATACION ("Sin plan")
  // o EN_PAUSA nunca entran en el filtro "Pago pendiente".
  const hoyIsoAr = React.useMemo(() => claveDia(new Date()), []);
  const cobrosInicio = useCobrosStore((s) => s.cobros);
  const planesCobros = useCobrosStore((s) => s.planes);

  const cobroEstadoPorAlumnoId = React.useMemo((): Map<string, EstadoCobroAlumno> | null => {
    if (hasInitialData && !useHydratedStore) {
      return mapaEstadoCobros(
        (initialDataset!.cobros ?? []).map((c) => ({ alumnoId: c.alumno_id, estado: c.estado, fechaVencimiento: c.fecha_vencimiento })),
        hoyIsoAr,
      );
    }
    if (useHydratedStore || isLiveInicio) return mapaEstadoCobros(cobrosInicio, hoyIsoAr);
    return null;
  }, [hasInitialData, useHydratedStore, initialDataset, isLiveInicio, cobrosInicio, hoyIsoAr]);

  // GOZS-1423: «cuotas en mora» de Inicio sale de las mismas cuotas que el directorio: el dataset del
  // layout hasta que el store lo hidrata, y el store (con las mutaciones de la sesión) desde ahí.
  const cuotasEnMoraInicio = React.useMemo(() => {
    if (hasInitialData && !useHydratedStore && Array.isArray(initialDataset!.cobros)) {
      return contarCuotasVencidasDataset(initialDataset!.cobros, hoyIsoAr);
    }
    // Con las cuotas en el store, la tarjeta las cuenta ella.
    return undefined;
  }, [hasInitialData, useHydratedStore, initialDataset, hoyIsoAr]);

  const estadosAlumnoLive = hasInitialData
    ? (useHydratedStore ? store.estadosAlumno : initialDataset!.estadosAlumno)
    : isLiveInicio
    ? store.estadosAlumno
    : undefined;
  const estadoAlumnoPorId = React.useMemo(
    () => (estadosAlumnoLive ? new Map(estadosAlumnoLive.map((e) => [e.alumno_id, e])) : null),
    [estadosAlumnoLive],
  );

  // GOZS-1445 / ADR-007 T05b + GOZS-1693: con `cuota` proyectada en servidor (`vista_alumnos` /
  // `sync_studio`) Inicio muestra solo esa: el lote lazy de v_estado_alumno (hover) y los cobros de
  // Cobros no la pisan. Un pago la refresca releyendo el directorio. Sin `cuota` (demo / legado), el resolver.
  const resolverEstadoCuota = React.useCallback(
    (alumno: Perfil) =>
      cuotaDeServidor(alumno) ?? resolverEstadoCuotaDirectorio(alumno, cobroEstadoPorAlumnoId, estadoAlumnoPorId),
    [cobroEstadoPorAlumnoId, estadoAlumnoPorId],
  );

  const esCuotaAlDia = React.useCallback((alumno: Perfil): boolean => {
    return resolverEstadoCuota(alumno) === "AL_DIA";
  }, [resolverEstadoCuota]);

  const esCuotaPorVencer = React.useCallback(
    (alumno: Perfil): boolean => resolverEstadoCuota(alumno) === "PENDIENTE",
    [resolverEstadoCuota],
  );
  const esCuotaVencida = React.useCallback(
    (alumno: Perfil): boolean => resolverEstadoCuota(alumno) === "VENCIDA",
    [resolverEstadoCuota],
  );

  return {
    paymentFilter,
    handlePaymentFilterChange,
    cobrosInicio,
    planesCobros,
    cobroEstadoPorAlumnoId,
    cuotasEnMoraInicio,
    estadoAlumnoPorId,
    resolverEstadoCuota,
    esCuotaAlDia,
    esCuotaPorVencer,
    esCuotaVencida,
  };
}
