"use client";

import * as React from "react";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Agenda } from "./use-agenda";
import type { AlumnosAgenda } from "./use-alumnos-agenda";
import type { StoreClases } from "./use-datos-agenda";

export type AnotarAlumno = ReturnType<typeof useAnotarAlumno>;

/** Anotar a un alumno en la clase elegida, con la advertencia de cuota o cupo. */
export function useAnotarAlumno(
  { anotarAlumnoCoach }: StoreClases,
  { seleccionada }: Agenda,
  { studioLiveDatabase, listaAlumnos }: AlumnosAgenda,
  isLiveModeProp?: boolean,
) {
  const [anotarAbierto, setAnotarAbierto] = React.useState(false);
  const [anotando, setAnotando] = React.useState(false);
  const [alumnoSeleccionado, setAlumnoSeleccionado] = React.useState<string>("");
  const [advertenciaAnotacion, setAdvertenciaAnotacion] = React.useState<string | null>(null);
  const [requiereConfirmacion, setRequiereConfirmacion] = React.useState(false);

  /** Elegir a quién anotar (lo usan el selector de siempre y el de vidrio). */
  const elegirAlumnoParaAnotar = (nuevoId: string) => {
    setAlumnoSeleccionado(nuevoId);
    if (studioLiveDatabase) {
      setAdvertenciaAnotacion(null);
      setRequiereConfirmacion(false);
      return;
    }
    const alumno = listaAlumnos.find((a) => a.id === nuevoId);
    const isLiveAgenda = Boolean(isLiveModeProp) || studioLiveDatabase;
    const contratacion = isLiveAgenda
      ? undefined
      : useCoachStudioStore.getState().contrataciones.find((c) => c.alumno_id === nuevoId);
    if (!isLiveAgenda && alumno && (!contratacion || contratacion.estado === "VENCIDA")) {
      setAdvertenciaAnotacion(
        `${alumno.nombre_completo} no tiene una suscripción vigente (Estado: ${contratacion ? contratacion.estado : "SIN_SUSCRIPCION"}). Podés forzar la anotación con confirmación.`
      );
      setRequiereConfirmacion(true);
    } else {
      setAdvertenciaAnotacion(null);
      setRequiereConfirmacion(false);
    }
  };

  const abrirAnotarAlumno = () => {
    setAlumnoSeleccionado(listaAlumnos[0]?.id ?? "");
    setAdvertenciaAnotacion(null);
    setRequiereConfirmacion(false);
    setAnotarAbierto(true);
  };

  const handleVerificarAnotar = async (forzar = false) => {
    if (!seleccionada || !alumnoSeleccionado || anotando) return;
    setAnotando(true);
    try {
      const res = await anotarAlumnoCoach(seleccionada.id, alumnoSeleccionado, forzar);
      if (!res.ok) {
        setAdvertenciaAnotacion(res.advertencia ?? "Advertencia al anotar alumno.");
        setRequiereConfirmacion(Boolean(res.requiereConfirmacion));
      } else {
        setAdvertenciaAnotacion(null);
        setRequiereConfirmacion(false);
        setAnotarAbierto(false);
      }
    } finally {
      setAnotando(false);
    }
  };

  return {
    anotarAbierto,
    setAnotarAbierto,
    anotando,
    alumnoSeleccionado,
    advertenciaAnotacion,
    requiereConfirmacion,
    elegirAlumnoParaAnotar,
    abrirAnotarAlumno,
    handleVerificarAnotar,
  };
}
