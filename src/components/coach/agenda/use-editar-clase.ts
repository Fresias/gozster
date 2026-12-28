"use client";

import * as React from "react";
import { claveDia, horaLocal } from "@/lib/clases";
import { useClasesStore } from "@/store/use-clases-store";
import type { ActividadClase, Clase } from "@/types/database.types";
import type { Agenda } from "./use-agenda";
import type { DatosAgenda } from "./use-datos-agenda";

interface OpcionesEditarClase {
  initialClaseId?: string;
  initialEditDialogOpen?: boolean;
}

export type EditarClase = ReturnType<typeof useEditarClase>;

/** Formulario del diálogo unificado «Editar clase» (GOZS-419 / GOZS-638). */
export function useEditarClase(
  { store, clases }: DatosAgenda,
  { hoy, setDia, setClaseId, setSheetDetalleAbierto }: Agenda,
  { initialClaseId, initialEditDialogOpen }: OpcionesEditarClase,
) {
  const { actualizarClase } = store;
  const [editDialogAbierto, setEditDialogAbierto] = React.useState<boolean>(
    initialEditDialogOpen ?? false
  );
  const [guardandoEdicion, setGuardandoEdicion] = React.useState(false);
  const [editarErrorLocal, setEditarErrorLocal] = React.useState<string | null>(null);
  const [claseAEditar, setClaseAEditar] = React.useState<Clase | null>(() => {
    const lista = clases;
    if (initialClaseId) {
      return lista.find((c) => c.id === initialClaseId) ?? null;
    }
    if (initialEditDialogOpen) {
      return lista[0] ?? null;
    }
    return null;
  });
  const [editActividad, setEditActividad] = React.useState<ActividadClase>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c?.actividad ?? "FUNCIONAL";
  });
  const [editFecha, setEditFecha] = React.useState<string>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c ? claveDia(c.inicio) : hoy;
  });
  const [editHora, setEditHora] = React.useState<string>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c ? horaLocal(c.inicio) : "18:00";
  });
  const [editDuracion, setEditDuracion] = React.useState<number>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c?.duracion_minutos || 60;
  });
  const [editSinLimite, setEditSinLimite] = React.useState<boolean>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c ? c.capacidad === null : false;
  });
  const [editCapacidad, setEditCapacidad] = React.useState<number | null>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c ? (c.capacidad ?? 6) : 6;
  });
  // GOZS-1704: el comentario de la clase también se edita desde «Editar clase».
  const [editNota, setEditNota] = React.useState<string>(() => {
    const lista = clases;
    const c = initialClaseId ? lista.find((item) => item.id === initialClaseId) : (initialEditDialogOpen ? lista[0] : null);
    return c?.nota ?? "";
  });

  const abrirDialogoEditar = React.useCallback((clase: Clase) => {
    setClaseAEditar(clase);
    setEditActividad(clase.actividad);
    setEditFecha(claveDia(clase.inicio));
    setEditHora(horaLocal(clase.inicio));
    setEditDuracion(clase.duracion_minutos || 60);
    setEditSinLimite(clase.capacidad === null);
    setEditCapacidad(clase.capacidad ?? 6);
    setEditNota(clase.nota ?? "");
    setEditarErrorLocal(null);
    setEditDialogAbierto(true);
  }, []);

  const handleGuardarEdicion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claseAEditar || guardandoEdicion) return;
    const fechaHora = `${editFecha}T${editHora}:00-03:00`;
    const nuevoInicio = new Date(fechaHora).toISOString();
    const capacidadFinal = editSinLimite ? null : (editCapacidad ?? null);

    setGuardandoEdicion(true);
    setEditarErrorLocal(null);
    const ok = await actualizarClase(claseAEditar.id, {
      actividad: editActividad,
      inicio: nuevoInicio,
      duracion_minutos: editDuracion || 60,
      capacidad: capacidadFinal,
      nota: editNota,
    });
    setGuardandoEdicion(false);

    if (ok) {
      setDia(editFecha);
      setClaseId(claseAEditar.id);
      setEditDialogAbierto(false);
      setSheetDetalleAbierto(false);
    } else {
      setEditarErrorLocal(
        useClasesStore.getState().error ?? "No pudimos actualizar la clase.",
      );
    }
  };

  return {
    editDialogAbierto,
    setEditDialogAbierto,
    guardandoEdicion,
    editarErrorLocal,
    editActividad,
    setEditActividad,
    editFecha,
    setEditFecha,
    editHora,
    setEditHora,
    editDuracion,
    setEditDuracion,
    editSinLimite,
    setEditSinLimite,
    editCapacidad,
    setEditCapacidad,
    editNota,
    setEditNota,
    abrirDialogoEditar,
    handleGuardarEdicion,
  };
}
