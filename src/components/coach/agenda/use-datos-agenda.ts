"use client";

import * as React from "react";
import { useAvisoPasajero } from "@/components/coach/avisos-studio";
import { useClasesStore, type ProfesorClaseInfo, type ReservaAgenda } from "@/store/use-clases-store";
import type { Clase } from "@/types/database.types";

export interface DatosInicialesAgenda {
  clases?: Clase[];
  initialClases?: Clase[];
  initialReservas?: ReservaAgenda[];
  initialProfesoresPorClase?: Record<string, ProfesorClaseInfo[]>;
  initialError: string | null;
}

export type DatosAgenda = ReturnType<typeof useDatosAgenda>;
/** Lo que los hooks de cada diálogo usan del store de clases (la única suscripción es la de `useDatosAgenda`). */
export type StoreClases = DatosAgenda["store"];

/** Clases, reservas y profesores de la Agenda (store o datos iniciales) y el error de su carga. */
export function useDatosAgenda({
  clases: clasesProp,
  initialClases,
  initialReservas,
  initialProfesoresPorClase,
  initialError,
}: DatosInicialesAgenda) {
  const store = useClasesStore();
  const {
    clases: clasesStore,
    agendaReservas: agendaReservasStore,
    profesoresPorClase: profesoresPorClaseStore,
    error,
    aviso,
    cargarAgenda,
    limpiarMensajes,
  } = store;
  useAvisoPasajero(aviso, () => useClasesStore.setState({ aviso: null }), { testId: "agenda-aviso-alert" });
  const [errorInicial, setErrorInicial] = React.useState<string | null>(initialError);
  React.useEffect(() => {
    if (initialError) setErrorInicial(initialError);
  }, [initialError]);
  const errorVisible = error ?? errorInicial;
  const cerrarError = () => {
    setErrorInicial(null);
    limpiarMensajes();
  };
  const reintentarCarga = () => {
    cerrarError();
    const { rangoMes, rangoAgenda: rangoDetalle } = useClasesStore.getState();
    void (rangoMes ? cargarAgenda(rangoMes, { detalle: false }) : cargarAgenda(rangoDetalle ?? undefined));
  };

  const clases = clasesProp ?? (clasesStore.length > 0 ? clasesStore : (initialClases ?? []));
  const agendaReservas =
    agendaReservasStore.length > 0 ? agendaReservasStore : (initialReservas ?? []);
  const profesoresPorClase = React.useMemo(
    () => ({ ...(initialProfesoresPorClase ?? {}), ...profesoresPorClaseStore }),
    [initialProfesoresPorClase, profesoresPorClaseStore]
  );

  React.useEffect(() => {
    if (!initialClases && !initialReservas && !initialProfesoresPorClase) return;
    useClasesStore.setState((state) => ({
      clases: state.clases.length > 0 ? state.clases : (initialClases ?? state.clases),
      agendaReservas:
        state.agendaReservas.length > 0
          ? state.agendaReservas
          : (initialReservas ?? state.agendaReservas),
      profesoresPorClase:
        Object.keys(state.profesoresPorClase).length > 0
          ? state.profesoresPorClase
          : (initialProfesoresPorClase ?? state.profesoresPorClase),
    }));
  }, [initialClases, initialReservas, initialProfesoresPorClase]);

  return { store, clasesProp, clases, agendaReservas, profesoresPorClase, errorVisible, cerrarError, reintentarCarga };
}
