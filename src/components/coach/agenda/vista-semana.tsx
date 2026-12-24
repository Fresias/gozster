"use client";

import * as React from "react";
import { ViewTransition } from "react";
import { AgendaDia } from "@/components/ui/agenda";
import { Card } from "@/components/ui/card";
import { useVidrio } from "@/components/coach/glass";
import { claveDia, detectarSolapes } from "@/lib/clases";
import type { Clase } from "@/types/database.types";
import { ClaseBlock } from "./bloque-clase";
import { DetalleClase, type AccionesDetalleClase } from "./detalle-clase";
import { parseHoraMinutoLocal } from "./fechas-agenda";
import { HuecoAgenda } from "./hueco-agenda";
import { LeyendaActividades } from "./leyenda-actividades";
import { NavegacionAgenda } from "./navegacion-agenda";
import type { Agenda } from "./use-agenda";
import type { GrillaHoraria } from "./use-grilla-horaria";

interface VistaSemanaProps {
  agenda: Agenda;
  grilla: GrillaHoraria;
  detalle: AccionesDetalleClase;
  abrirDialogoEditar: (clase: Clase) => void;
}

/** Vista Semana (Sección 5): grilla horaria de siete columnas y, si hay lugar, el detalle al lado. */
export function VistaSemana({ agenda, grilla, detalle, abrirDialogoEditar }: VistaSemanaProps) {
  const vidrio = useVidrio();
  const {
    vista,
    hoy,
    ahoraMs,
    dia,
    setDia,
    diasSemana,
    feriados,
    navegarFecha,
    irAHoy,
    clasesSemana,
    ocupacion,
    seleccionada,
    elegirClase,
    cerrarDetalle,
    sheetDetalleAbierto,
  } = agenda;
  const { slots, totalAlturaGrid, calcularTop, toggleGap, mostrarLineaAhora, topAhora, textoLeyenda } = grilla;
  const navegacion = <NavegacionAgenda vista={vista} navegarFecha={navegarFecha} irAHoy={irAHoy} />;

  const solapesSemanaPorDia = React.useMemo(() => {
    const mapa = new Map<string, ReturnType<typeof detectarSolapes>>();
    for (const d of diasSemana) {
      const clasesDelDia = clasesSemana.filter((c) => claveDia(c.inicio) === d.clave);
      mapa.set(d.clave, detectarSolapes(clasesDelDia));
    }
    return mapa;
  }, [diasSemana, clasesSemana]);

  return (
    <div
      className={`grid items-start gap-4 ${
        !sheetDetalleAbierto && seleccionada ? "xl:grid-cols-[minmax(0,1fr)_356px]" : ""
      }`}
    >
      <div className="min-w-0 space-y-3">
      {navegacion}
      <Card className="s-agenda min-w-0 overflow-hidden">
        {/* Cabecera de días y grilla dentro del mismo contenedor con desplazamiento (K52) */}
        <div className="relative overflow-x-auto">
          <div className="min-w-[700px] select-none">
            {/* Header de días: LUN 26 (hoy con pill bg-primary) */}
            <div className="grid grid-cols-[56px_repeat(7,1fr)] border-b border-border">
              <div className="h-14 border-r border-border" aria-hidden="true" />
              {diasSemana.map((d) => {
                const esHoy = d.clave === hoy;
                const esSeleccionado = d.clave === dia;
                const feriado = feriados[d.clave];
                return (
                  <AgendaDia
                    key={d.clave}
                    hoy={esHoy}
                    seleccionado={esSeleccionado}
                    feriado={Boolean(feriado)}
                    onClick={() => setDia(d.clave)}
                    className={`flex h-14 flex-col items-center justify-center gap-1 border-r border-border p-2 text-center last:border-r-0 ${
                      esSeleccionado && !esHoy ? "bg-muted" : ""
                    }`}
                  >
                    <span className="s-t-label text-subtle-foreground">{d.etiqueta}</span>
                    {esHoy ? (
                      <b className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-foreground px-1 text-sm font-semibold text-background">
                        {d.numero}
                      </b>
                    ) : (
                      <b className="text-sm font-semibold text-foreground">{d.numero}</b>
                    )}
                    {feriado && <span className="sr-only">Feriado: {feriado.nombre}</span>}
                  </AgendaDia>
                );
              })}
            </div>

            {/* Grilla horaria con slots y posicionamiento absoluto */}
            <div className="grid grid-cols-[56px_repeat(7,1fr)] relative">
              {slots.map((slot) => {
                if (slot.tipo !== "hora") {
                  return (
                    <HuecoAgenda
                      key={`gap-${slot.tipo}-${slot.gap.inicio}`}
                      gap={slot.gap}
                      abierto={slot.tipo === "colapsar"}
                      toggleGap={toggleGap}
                    />
                  );
                }

                return (
                  <React.Fragment key={`hora-${slot.hora}`}>
                    <div className="s-agenda__hora h-[72px] border-t border-border pr-2 text-right text-xs text-subtle-foreground tabular-nums">
                      {`${String(slot.hora).padStart(2, "0")}:00`}
                    </div>
                    {diasSemana.map((d) => {
                      const esHoy = d.clave === hoy;
                      const esDomingo = d.etiqueta === "DOM";
                      const sinClases =
                        clasesSemana.filter((c) => claveDia(c.inicio) === d.clave).length === 0;

                      return (
                        <div
                          key={`${d.clave}-${slot.hora}`}
                          data-hoy={esHoy ? "true" : undefined}
                          data-inactivo={!esHoy && (esDomingo || sinClases) ? "true" : undefined}
                          className="s-agenda__celda h-[72px] border-t border-r border-border bg-card last:border-r-0"
                        />
                      );
                    })}
                  </React.Fragment>
                );
              })}

              {/* Layer 2: Capa de clases absolutas y línea de ahora */}
              <div
                className="absolute inset-y-0 left-[56px] right-0 pointer-events-none grid grid-cols-7"
                style={{ height: `${totalAlturaGrid}px` }}
              >
                {diasSemana.map((d) => {
                  const esHoy = d.clave === hoy;
                  const clasesDia = clasesSemana.filter((c) => claveDia(c.inicio) === d.clave);
                  const solapesMap = solapesSemanaPorDia.get(d.clave);

                  return (
                    <div key={`layer-${d.clave}`} className="relative h-full">
                      {/* Línea de "ahora": solo en columna de hoy */}
                      {esHoy && mostrarLineaAhora && (
                        <div
                          className="absolute left-0 right-0 z-20 pointer-events-none"
                          style={{ top: `${topAhora}px` }}
                        >
                          <div className="relative w-full h-0.5 bg-primary">
                            <div className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full bg-primary" />
                          </div>
                        </div>
                      )}

                      {/* Bloques de clases del día */}
                      {clasesDia.map((c) => {
                        const { hora, minuto } = parseHoraMinutoLocal(c.inicio);
                        const topPx = calcularTop(hora, minuto);
                        const heightPx = ((c.duracion_minutos || 60) / 60) * 72;
                        const solape = solapesMap?.get(c.id);

                        return (
                          <ClaseBlock
                            key={c.id}
                            clase={c}
                            ocupados={ocupacion(c.id)}
                            activa={seleccionada?.id === c.id}
                            ahoraMs={ahoraMs}
                            solape={solape}
                            vista="semana"
                            top={topPx}
                            height={heightPx}
                            onSelect={(id) => elegirClase(id, "semana", () => setDia(claveDia(c.inicio)))}
                            onEdit={(clase) => abrirDialogoEditar(clase)}
                          />
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Leyenda informativa de acotamiento dinámico (GOZS-385) */}
        <div className="s-t-sec flex items-center justify-between border-t border-border px-4 py-3 text-subtle-foreground">
          <span data-testid="agenda-rango-dinamico-leyenda">
            {textoLeyenda}
          </span>
          {vidrio && <LeyendaActividades />}
        </div>
      </Card>
      </div>

      {/* Panel de detalle de la clase seleccionada en vista semanal (cuando el Sheet no está desplegado) */}
      {!sheetDetalleAbierto && seleccionada && (
        // GOZS-1378: un panel por clase; al cambiar de clase el viejo y el nuevo comparten nombre (ficha 07).
        <ViewTransition
          key={seleccionada.id}
          name="s-vt-agenda-panel"
          share="s-vt-panel"
          enter={vidrio ? "s-vt-panel" : undefined}
          exit={vidrio ? "s-vt-panel" : undefined}
          default="none"
        >
        <div className="min-w-0 xl:sticky xl:top-20">
          <DetalleClase seleccionada={seleccionada} {...detalle} onCerrar={cerrarDetalle} />
        </div>
        </ViewTransition>
      )}
    </div>
  );
}
