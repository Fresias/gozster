"use client";

import * as React from "react";
import { ViewTransition } from "react";
import { Calendar, Plus } from "@/components/ui/icons";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { DaysStrip } from "@/components/ui/days-strip";
import { EmptyState } from "@/components/ui/empty-state";
import { StudioButton, useVidrio } from "@/components/coach/glass";
import { detectarSolapes } from "@/lib/clases";
import type { Clase } from "@/types/database.types";
import { ClaseBlock } from "./bloque-clase";
import { DetalleClase, type AccionesDetalleClase } from "./detalle-clase";
import { parseHoraMinutoLocal } from "./fechas-agenda";
import { HuecoAgenda } from "./hueco-agenda";
import { LeyendaActividades } from "./leyenda-actividades";
import { NavegacionAgenda } from "./navegacion-agenda";
import type { Agenda } from "./use-agenda";
import type { GrillaHoraria } from "./use-grilla-horaria";

interface VistaDiaProps {
  agenda: Agenda;
  grilla: GrillaHoraria;
  detalle: AccionesDetalleClase;
  abrirDialogoEditar: (clase: Clase) => void;
  abrirCrearClase: (dia: string) => void;
}

/** Vista Día (Sección 7): grilla en una columna y el panel de detalle. */
export function VistaDia({ agenda, grilla, detalle, abrirDialogoEditar, abrirCrearClase }: VistaDiaProps) {
  const vidrio = useVidrio();
  const {
    vista,
    hoy,
    ahoraMs,
    dia,
    setDia,
    setClaseId,
    diasSemana,
    feriados,
    navegarFecha,
    irAHoy,
    delDia,
    ocupacion,
    seleccionada,
    elegirClase,
    cerrarDetalle,
    sheetDetalleAbierto,
  } = agenda;
  const { slots, totalAlturaGrid, calcularTop, toggleGap, mostrarLineaAhora, topAhora, textoLeyenda } = grilla;
  const navegacion = <NavegacionAgenda vista={vista} navegarFecha={navegarFecha} irAHoy={irAHoy} />;

  const solapesDia = React.useMemo(() => detectarSolapes(delDia), [delDia]);

  return (
    <div className="space-y-6">
      <div className="max-w-xl">
        <DaysStrip
          dias={diasSemana}
          seleccionado={dia}
          hoy={hoy}
          feriados={feriados}
          onSeleccionar={(c) => {
            setDia(c);
            setClaseId(null);
          }}
        />
      </div>

      {feriados[dia] && (
        <Alert
          role="note"
          icon={<Calendar className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
          className="max-w-xl"
          data-testid="feriado-banner"
        >
          Feriado: {feriados[dia].nombre}. Sin clases por defecto; podés agregar una clase manual.
        </Alert>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {/* Grilla horaria en 1 columna */}
        <div className="min-w-0 space-y-3">
        {navegacion}
        <Card className="s-agenda min-w-0 overflow-hidden">
          <div className="grid grid-cols-[56px_1fr] border-b border-border bg-muted">
            <div className="h-12 border-r border-border" aria-hidden="true" />
            <div className="flex h-12 items-center justify-between px-4">
              <span className="s-t-label text-subtle-foreground">
                {diasSemana.find((d) => d.clave === dia)?.etiqueta} {dia}
              </span>
              <span className="s-t-sec text-subtle-foreground tabular-nums">
                {delDia.length} clases
              </span>
            </div>
          </div>

          <div className="relative overflow-x-auto">
            <div className="grid grid-cols-[56px_1fr] relative select-none">
              {slots.map((slot) => {
                if (slot.tipo !== "hora") {
                  return (
                    <HuecoAgenda
                      key={`dia-gap-${slot.tipo}-${slot.gap.inicio}`}
                      gap={slot.gap}
                      abierto={slot.tipo === "colapsar"}
                      toggleGap={toggleGap}
                    />
                  );
                }

                return (
                  <React.Fragment key={`dia-hora-${slot.hora}`}>
                    <div className="s-agenda__hora h-[72px] border-t border-border pr-2 text-right text-xs text-subtle-foreground tabular-nums">
                      {`${String(slot.hora).padStart(2, "0")}:00`}
                    </div>
                    <div
                      data-hoy={dia === hoy ? "true" : undefined}
                      className="s-agenda__celda h-[72px] border-t border-l border-border bg-card"
                    />
                  </React.Fragment>
                );
              })}

              {/* Layer 2: Capa de clases absolutas en 1 columna */}
              <div
                className="absolute inset-y-0 left-[56px] right-0 pointer-events-none"
                style={{ height: `${totalAlturaGrid}px` }}
              >
                <div className="relative h-full">
                  {dia === hoy && mostrarLineaAhora && (
                    <div
                      className="absolute left-0 right-0 z-20 pointer-events-none"
                      style={{ top: `${topAhora}px` }}
                    >
                      <div className="relative w-full h-0.5 bg-primary">
                        <div className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full bg-primary" />
                      </div>
                    </div>
                  )}

                  {delDia.map((c) => {
                    const { hora, minuto } = parseHoraMinutoLocal(c.inicio);
                    const topPx = calcularTop(hora, minuto);
                    const heightPx = ((c.duracion_minutos || 60) / 60) * 72;
                    const solape = solapesDia.get(c.id);

                    return (
                      <ClaseBlock
                        key={c.id}
                        clase={c}
                        ocupados={ocupacion(c.id)}
                        activa={seleccionada?.id === c.id}
                        ahoraMs={ahoraMs}
                        solape={solape}
                        vista="dia"
                        top={topPx}
                        height={heightPx}
                        onSelect={(id) => elegirClase(id, "dia")}
                        onEdit={(clase) => abrirDialogoEditar(clase)}
                      />
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Leyenda informativa de acotamiento dinámico (GOZS-385) */}
          <div className="s-t-sec flex items-center justify-between border-t border-border px-4 py-3 text-subtle-foreground">
            <span data-testid="agenda-dia-rango-dinamico-leyenda">
              {textoLeyenda}
            </span>
            {vidrio && <LeyendaActividades />}
          </div>
        </Card>
        </div>

        {/* Panel de detalle/gestión existente a la derecha */}
        {!sheetDetalleAbierto && seleccionada ? (
          <ViewTransition
          key={seleccionada.id}
          name="s-vt-agenda-panel"
          share="s-vt-panel"
          enter={vidrio ? "s-vt-panel" : undefined}
          exit={vidrio ? "s-vt-panel" : undefined}
          default="none"
        >
          <div className="min-w-0">
          <DetalleClase seleccionada={seleccionada} {...detalle} onCerrar={cerrarDetalle} />
          </div>
          </ViewTransition>
        ) : !seleccionada && delDia.length > 0 ? (
          // Solo con el vidrio prendido (sin vidrio siempre hay una clase elegida si el día tiene clases).
          <EmptyState
            icon={<Calendar className="s-ic s-ic-24 h-6 w-6" aria-hidden="true" />}
            title="Elegí una clase para ver quiénes están anotados."
            size="compact"
            data-testid="class-detail-vacio"
          />
        ) : !seleccionada ? (
          <EmptyState
            icon={<Calendar className="s-ic s-ic-24 h-6 w-6" aria-hidden="true" />}
            title="No hay clases programadas para este día."
            size="compact"
            action={
              <StudioButton
                variant="outline"
                size="sm"
                onClick={() => abrirCrearClase(dia)}
              >
                <Plus className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
                Crear clase el {dia}
              </StudioButton>
            }
          />
        ) : null}
      </div>
    </div>
  );
}
