"use client";

import * as React from "react";
import { Pencil } from "@/components/ui/icons";
import { Chip } from "@/components/ui/chip";
import { NOMBRE_ACTIVIDAD } from "@/components/ui/days-strip";
import { IconButton } from "@/components/ui/icon-button";
import { Progress } from "@/components/ui/progress";
import { StudioButton, useVidrio } from "@/components/coach/glass";
import { horaLocal } from "@/lib/clases";
import type { VistaAgenda } from "@/store/use-clases-store";
import type { Clase } from "@/types/database.types";
import { useReloj } from "./use-reloj";

interface ClaseBlockProps {
  clase: Clase;
  ocupados: number;
  activa: boolean;
  /** Hora fija (pruebas); sin ella, la del reloj. */
  ahoraMs?: number | null;
  solape?: { columna: number; totalColumnas: number };
  vista: VistaAgenda;
  top: number;
  height: number;
  onSelect: (id: string) => void;
  onEdit?: (clase: Clase) => void;
}

export function ClaseBlock({
  clase,
  ocupados,
  activa,
  ahoraMs: ahoraFijoMs,
  solape,
  vista,
  top,
  height,
  onSelect,
  onEdit,
}: ClaseBlockProps) {
  // Con el vidrio prendido la semana no lleva el lápiz flotante (tapaba el título de la tarjeta):
  // «Editar clase» está en el panel de detalle, que se abre al elegir la clase.
  const vidrio = useVidrio();
  const cancelada = clase.estado === "CANCELADA";
  const finClaseMs = new Date(clase.inicio).getTime() + (clase.duracion_minutos || 60) * 60_000;
  const terminada = useReloj((ahoraMs) => finClaseMs < ahoraMs, ahoraFijoMs);
  const finalizada = !cancelada && terminada;
  const capacidad = clase.capacidad;
  const llena = !cancelada && !finalizada && capacidad !== null && ocupados === capacidad;
  const sobrecupo = !cancelada && !finalizada && capacidad !== null && ocupados > capacidad;

  let colorClasses = "";

  // Objetivo Agenda.html: Funcional gris, Boxeo naranja suave, seleccionada en negro, cancelada punteada.
  // Studio v3 (K52): el aspecto lo da `s-agenda-bloque`; estas utilidades quedan de base fuera del ámbito.
  if (activa && !cancelada) {
    colorClasses = "bg-foreground text-background border-foreground";
  } else if (cancelada) {
    colorClasses = "bg-card border-dashed border-input text-muted-foreground";
  } else if (clase.actividad === "FUNCIONAL") {
    colorClasses = "bg-act-funcional-bg text-foreground border-act-funcional-border";
  } else {
    colorClasses = "bg-act-boxeo-bg text-foreground border-act-boxeo-border";
  }

  let leftStyle = "4px";
  let widthStyle = "calc(100% - 8px)";
  if (solape && solape.totalColumnas > 1) {
    const colAncho = 100 / solape.totalColumnas;
    leftStyle = `calc(${solape.columna * colAncho}% + 2px)`;
    widthStyle = `calc(${colAncho}% - 4px)`;
  }

  const estado = cancelada ? "cancelada" : finalizada && !activa ? "pasada" : undefined;

  return (
    // GOZS-1589: solo el bloque recibe el puntero; la capa y sus columnas lo dejan pasar al hueco «+ N h».
    <div
      className={`pointer-events-auto absolute ${activa ? "z-20" : "z-10"}`}
      style={{
        top: `${top}px`,
        height: `${Math.max(44, height)}px`,
        left: leftStyle,
        width: widthStyle,
      }}
    >
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(clase.id)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect(clase.id);
          }
        }}
        aria-haspopup="dialog"
        aria-pressed={activa && !cancelada}
        aria-label={`${NOMBRE_ACTIVIDAD[clase.actividad]}, ${horaLocal(clase.inicio)}, ${ocupados} de ${capacidad ?? "sin límite"} cupos${cancelada ? ", Cancelada" : ""}`}
        data-estado={estado}
        title={`${NOMBRE_ACTIVIDAD[clase.actividad]} · ${horaLocal(clase.inicio)} · ${capacidad !== null ? `${ocupados}/${capacidad}` : `${ocupados} anotados`}${cancelada ? " · Cancelada" : ""}${!cancelada && clase.nota?.trim() ? ` · ${clase.nota.trim()}` : ""}`}
        className={`s-agenda-bloque ${vista === "semana" ? "s-agenda-bloque--semana" : ""} ${
          clase.actividad === "FUNCIONAL" ? "s-agenda-bloque--funcional" : "s-agenda-bloque--boxeo"
        } h-full rounded-lg border px-2 py-1 text-left ${colorClasses}`}
        data-testid="class-block-card"
      >
        {/* Línea 1 */}
        <div className="flex min-w-0 items-center justify-between gap-1">
          <span className={`s-agenda-bloque__tit truncate text-sm ${cancelada ? "line-through" : ""}`}>
            {NOMBRE_ACTIVIDAD[clase.actividad]}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {llena && <Chip variant={activa ? "neutral" : "ink"}>Llena</Chip>}
            {sobrecupo && <Chip variant="warning">+{ocupados - capacidad!}</Chip>}
            {!cancelada &&
              (vista === "dia" ? (
                <StudioButton
                  plano
                  variant="outline"
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit?.(clase);
                  }}
                  data-testid="edit-class-grid-btn"
                >
                  Editar clase
                </StudioButton>
              ) : vidrio ? null : (
                <IconButton
                  size="sm"
                  className="s-agenda-bloque__editar"
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit?.(clase);
                  }}
                  aria-label="Editar clase"
                  data-testid="edit-class-grid-btn"
                >
                  <Pencil className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
                </IconButton>
              ))}
          </div>
        </div>

        {/* Línea 2 */}
        <div className="s-agenda-bloque__det truncate text-xs">
          {cancelada ? (
            <span>Cancelada</span>
          ) : (
            <span className="tabular-nums">
              {horaLocal(clase.inicio)} ·{" "}
              {capacidad !== null ? `${ocupados}/${capacidad}` : `${ocupados} anotados`}
            </span>
          )}
        </div>

        {/* GOZS-1704: comentario del entrenador, visible en la agenda */}
        {!cancelada && clase.nota?.trim() && (
          <p className="s-agenda-bloque__det m-0 truncate text-xs" data-testid="class-block-note">
            {clase.nota.trim()}
          </p>
        )}

        {/* Línea 3 (Solo en Vista Día) */}
        {vista === "dia" && capacidad !== null && !cancelada && (
          <Progress
            value={ocupados}
            max={Math.max(capacidad, 1)}
            tone={ocupados > capacidad ? "warning" : "default"}
            inverted={activa}
            aria-hidden="true"
            data-testid="class-block-capacity-bar"
          />
        )}
      </div>
    </div>
  );
}
