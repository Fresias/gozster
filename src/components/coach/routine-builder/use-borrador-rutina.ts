"use client";

import * as React from "react";
import type { Ejercicio, DiaRutina, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
import { DEFAULT_BUILDER_DAYS, type BuilderDay } from "./constructor-tipos";
import { mapPlanToBuilderDays, NOMBRE_SIN_CATALOGO } from "./rutina-payload";

/** Lo que se está editando (nombre, comentarios, etiquetas, estado y días) y su línea base para saber si cambió. */
export function useBorradorRutina({
  planInicial,
  alumnoId,
  diasIniciales,
  ejerciciosEnRutinaIniciales,
  catalogoEjercicios,
}: {
  planInicial?: PlanEntrenamiento | null;
  alumnoId?: string;
  diasIniciales?: DiaRutina[];
  ejerciciosEnRutinaIniciales?: EjercicioEnRutina[];
  catalogoEjercicios: Ejercicio[];
}) {
  const [planName, setPlanName] = React.useState(() => planInicial?.nombre ?? "");
  const [comentarios, setComentarios] = React.useState(() => planInicial?.comentarios ?? "");
  const [selectedTags, setSelectedTags] = React.useState<string[]>(() => (planInicial as any)?.tags ?? []);
  const [days, setDays] = React.useState<BuilderDay[]>(() => {
    if (planInicial) {
      return mapPlanToBuilderDays(
        planInicial.id,
        diasIniciales ?? [],
        ejerciciosEnRutinaIniciales ?? [],
        catalogoEjercicios
      );
    }
    return DEFAULT_BUILDER_DAYS;
  });
  const baselineRef = React.useRef("");
  // Hasta que `cargar` fija la línea base, el estado puede ser el de la apertura anterior
  const [baselineLista, setBaselineLista] = React.useState(false);
  const [estado, setEstado] = React.useState<"BORRADOR" | "ACTIVO">("BORRADOR");
  // El selector de estado solo aplica a plantillas (sin alumno): en planes de alumno la RPC lo ignora
  const esPlantilla = planInicial ? !planInicial.alumno_id : !alumnoId;

  /** Deja en pantalla el plan recibido (o una rutina vacía) y lo toma como línea base. */
  const cargar = () => {
    if (planInicial) {
      setPlanName(planInicial.nombre);
      setComentarios(planInicial.comentarios ?? "");
      setEstado(planInicial.estado === "ACTIVO" ? "ACTIVO" : "BORRADOR");
      const initTags = Array.isArray((planInicial as any).tags) ? (planInicial as any).tags : [];
      setSelectedTags(initTags);
      const mapped = mapPlanToBuilderDays(
        planInicial.id,
        diasIniciales ?? [],
        ejerciciosEnRutinaIniciales ?? [],
        catalogoEjercicios,
      );
      setDays(mapped);
      baselineRef.current = JSON.stringify([planInicial.nombre, planInicial.comentarios ?? "", initTags, mapped]);
    } else {
      setPlanName("");
      setComentarios("");
      setSelectedTags([]);
      setEstado("BORRADOR");
      setDays(DEFAULT_BUILDER_DAYS);
      baselineRef.current = JSON.stringify([
        "",
        "",
        [],
        DEFAULT_BUILDER_DAYS,
      ]);
    }
  };

  /** El catálogo llegó con cambios ya escritos: completa los nombres que faltaban sin tocar el resto. */
  const completarNombres = () =>
    setDays((prev) =>
      prev.map((d) => ({
        ...d,
        ejercicios: d.ejercicios.map((e) => {
          if (e.nombre !== NOMBRE_SIN_CATALOGO) return e;
          const ej = catalogoEjercicios.find((c) => c.id === e.ejercicio_id);
          return ej ? { ...e, nombre: ej.nombre, url_video: ej.url_video } : e;
        }),
      }))
    );

  const handleToggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const enPantalla = () => JSON.stringify([planName, comentarios, selectedTags, days]);
  const difiereDeLaBase = () => enPantalla() !== baselineRef.current;
  /** Lo que está en pantalla ya quedó guardado: pasa a ser la línea base. */
  const marcarGuardado = () => {
    baselineRef.current = enPantalla();
  };

  return {
    planName, setPlanName,
    comentarios, setComentarios,
    selectedTags, handleToggleTag,
    estado, setEstado,
    esPlantilla,
    days, setDays,
    baselineLista, setBaselineLista,
    cargar,
    completarNombres,
    difiereDeLaBase,
    marcarGuardado,
  };
}

export type BorradorRutina = ReturnType<typeof useBorradorRutina>;
