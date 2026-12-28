"use client";

import * as React from "react";
import { DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { ArrowLeft, Wrench, X } from "@/components/ui/icons";
import { StudioButton, StudioTabs } from "@/components/coach/glass";

/** Título, alcance y conmutador de la vista clásica. */
export function CabeceraConstructor({
  embedded,
  esEdicionAlumno,
  alumnoNombre,
  onCambiarVista,
  onCerrar,
}: {
  embedded: boolean;
  esEdicionAlumno: boolean;
  alumnoNombre: string;
  onCambiarVista: (modo: "modal" | "tablero") => void;
  onCerrar: () => void;
}) {
  const tituloConstructor = "Constructor visual de rutinas";

  const alcance = esEdicionAlumno ? (
    <p className="s-t-sec text-muted-foreground" data-testid="builder-scope-alumno">
      Editando la rutina de <span className="s-t-strong text-foreground">{alumnoNombre}</span>
      {" · "}los cambios se aplican solo a esta rutina asignada
    </p>
  ) : (
    <p className="s-t-sec text-muted-foreground">
      Asignando a: <span className="s-t-strong text-foreground">{alumnoNombre}</span>
    </p>
  );

  const conmutadorDeVista = (
    <StudioTabs
      size="sm"
      value="modal"
      onChange={(modo) => onCambiarVista(modo as "modal" | "tablero")}
      aria-label="Modo de vista del constructor"
      data-testid="routine-builder-view-switcher"
      options={[
        { value: "modal", label: "Vista clásica", testId: "view-mode-classic-btn" },
        { value: "tablero", label: "Tablero semanal", testId: "view-mode-board-btn" },
      ]}
    />
  );

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
      <div className="order-1 flex min-w-0 flex-1 items-center gap-3">
        <span className="hidden size-9 shrink-0 place-items-center rounded-full bg-muted text-foreground md:grid">
          <Wrench className="s-ic s-ic-20" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          {embedded ? (
            <h2 id="routine-builder-titulo" className="s-t-title text-foreground">
              {tituloConstructor}
            </h2>
          ) : (
            <DialogTitle id="routine-builder-titulo">{tituloConstructor}</DialogTitle>
          )}
          {alcance}
        </div>
      </div>
      <div className="order-3 flex w-full flex-wrap items-center gap-2 md:order-2 md:w-auto">
        {conmutadorDeVista}
        {embedded && (
          <StudioButton variant="ghost" size="sm" onClick={onCerrar} data-testid="routine-builder-back-btn">
            <ArrowLeft className="s-ic s-ic-16" aria-hidden="true" />
            Volver a la biblioteca
          </StudioButton>
        )}
      </div>
      {embedded && (
        <IconButton aria-label="Cerrar constructor" onClick={onCerrar} className="order-2 md:order-3">
          <X className="s-ic s-ic-20" aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );
}
