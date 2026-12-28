"use client";

import * as React from "react";
import { mensajeDeError } from "@/lib/mensaje-error";
import { useClasesStore } from "@/store/use-clases-store";
import type { ActividadClase } from "@/types/database.types";
import { diaIsoDeFecha } from "./fechas-agenda";
import type { Agenda } from "./use-agenda";
import type { StoreClases } from "./use-datos-agenda";

const ACTIVIDAD_INICIAL: ActividadClase = "FUNCIONAL";
const HORA_INICIAL = "18:00";

export type CrearClase = ReturnType<typeof useCrearClase>;

/** Formulario de «Crear nueva clase» (única o recurrente estilo Google Calendar). */
export function useCrearClase(
  { crearClase, crearClasesRecurrentes }: StoreClases,
  { hoy, setDia, setClaseId }: Agenda,
) {
  const [crearAbierto, setCrearAbierto] = React.useState(false);
  const [crearActividad, setCrearActividad] = React.useState<ActividadClase>(ACTIVIDAD_INICIAL);
  const [crearFecha, setCrearFecha] = React.useState(hoy);
  const [fechaInicial, setFechaInicial] = React.useState(hoy);
  const [crearHora, setCrearHora] = React.useState(HORA_INICIAL);
  const [crearDuracion, setCrearDuracion] = React.useState(60);
  const [crearCapacidad, setCrearCapacidad] = React.useState<number | null>(null);
  const [crearSinLimite, setCrearSinLimite] = React.useState(true);
  const [crearRecurrencia, setCrearRecurrencia] = React.useState<"UNICA" | "SEMANAL">("UNICA");
  const [crearDiasSemana, setCrearDiasSemana] = React.useState<number[]>(() => [diaIsoDeFecha(hoy)]);
  const [crearFinModo, setCrearFinModo] = React.useState<"semanas" | "fecha">("semanas");
  const [crearSemanas, setCrearSemanas] = React.useState(4);
  const [crearFechaFin, setCrearFechaFin] = React.useState("");
  const [creandoClase, setCreandoClase] = React.useState(false);
  const [crearErrorLocal, setCrearErrorLocal] = React.useState<string | null>(null);

  /** Abre el diálogo con los valores de siempre y la fecha de `dia`: nada queda de la vez anterior. */
  const abrirCrearClase = (dia: string) => {
    setCrearActividad(ACTIVIDAD_INICIAL);
    setFechaInicial(dia);
    setCrearFecha(dia);
    setCrearHora(HORA_INICIAL);
    setCrearDuracion(60);
    setCrearSinLimite(true);
    setCrearCapacidad(null);
    setCrearRecurrencia("UNICA");
    setCrearDiasSemana([diaIsoDeFecha(dia)]);
    setCrearFinModo("semanas");
    setCrearSemanas(4);
    setCrearFechaFin("");
    setCrearErrorLocal(null);
    setCrearAbierto(true);
  };

  /** Abierta y con algo distinto de como abrió. */
  const hayCambios =
    crearAbierto &&
    (crearActividad !== ACTIVIDAD_INICIAL ||
      crearFecha !== fechaInicial ||
      crearHora !== HORA_INICIAL ||
      crearDuracion !== 60 ||
      !crearSinLimite ||
      crearRecurrencia !== "UNICA");

  const handleCrearClase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creandoClase) return;
    setCreandoClase(true);
    setCrearErrorLocal(null);

    try {
      const capacidadFinal = crearSinLimite ? null : (crearCapacidad ?? null);
      if (crearRecurrencia === "SEMANAL") {
        const dias =
          crearDiasSemana.length > 0 ? crearDiasSemana : [diaIsoDeFecha(crearFecha)];
        const creadas = await crearClasesRecurrentes({
          actividad: crearActividad,
          hora_inicio: crearHora,
          fecha_inicio: crearFecha,
          dias_semana: dias,
          semanas: crearFinModo === "semanas" ? crearSemanas : undefined,
          fecha_fin: crearFinModo === "fecha" && crearFechaFin ? crearFechaFin : null,
          duracion_minutos: crearDuracion || 60,
          capacidad: capacidadFinal,
        });
        setDia(crearFecha);
        if (creadas[0]) setClaseId(creadas[0].id);
      } else {
        const fechaHora = `${crearFecha}T${crearHora}:00-03:00`;
        const nueva = await crearClase({
          actividad: crearActividad,
          inicio: new Date(fechaHora).toISOString(),
          duracion_minutos: crearDuracion || 60,
          capacidad: capacidadFinal,
        });
        setDia(crearFecha);
        setClaseId(nueva.id);
      }
      setCrearDuracion(60);
      setCrearSinLimite(true);
      setCrearCapacidad(null);
      setCrearRecurrencia("UNICA");
      setCrearSemanas(4);
      setCrearFechaFin("");
      setCrearAbierto(false);
    } catch (err: any) {
      setCrearErrorLocal(
        mensajeDeError(err, useClasesStore.getState().error || "No pudimos crear la clase.", "coach.agenda.crear_clase"),
      );
    } finally {
      setCreandoClase(false);
    }
  };

  return {
    crearAbierto,
    setCrearAbierto,
    crearActividad,
    setCrearActividad,
    crearFecha,
    setCrearFecha,
    crearHora,
    setCrearHora,
    crearDuracion,
    setCrearDuracion,
    crearCapacidad,
    setCrearCapacidad,
    crearSinLimite,
    setCrearSinLimite,
    crearRecurrencia,
    setCrearRecurrencia,
    crearDiasSemana,
    setCrearDiasSemana,
    crearFinModo,
    setCrearFinModo,
    crearSemanas,
    setCrearSemanas,
    crearFechaFin,
    setCrearFechaFin,
    creandoClase,
    crearErrorLocal,
    hayCambios,
    abrirCrearClase,
    handleCrearClase,
  };
}
