"use client";

import { ChevronLeft, ChevronRight } from "@/components/ui/icons";
import { ButtonGroup, ButtonGroupItem } from "@/components/ui/button-group";
import type { Agenda } from "./use-agenda";

// GOZS-1589: la barra ‹ Hoy/Semana/Mes › va justo encima de la grilla, centrada en su misma columna
// (en Semana y Día la grilla comparte fila con el panel de detalle, así que no se centra en la cabecera).
export function NavegacionAgenda({ vista, navegarFecha, irAHoy }: Pick<Agenda, "vista" | "navegarFecha" | "irAHoy">) {
  return (
    // Selector de semana y controles de navegación temporal accesibles (GOZS-385)
    <div
      role="group"
      aria-label="Navegación temporal y selector de semana"
      data-testid="week-selector"
      className="flex items-center justify-center gap-2"
    >
      <ButtonGroup aria-label="Navegación temporal">
        <ButtonGroupItem
          onClick={() => navegarFecha(-1)}
          aria-label={vista === "semana" ? "Semana anterior" : vista === "dia" ? "Día anterior" : "Mes anterior"}
          aria-keyshortcuts="ArrowLeft"
          data-testid="prev-week-btn"
        >
          <ChevronLeft className="s-ic s-ic-20 h-5 w-5" aria-hidden="true" />
        </ButtonGroupItem>
        <ButtonGroupItem
          onClick={irAHoy}
          data-testid="today-btn"
          aria-label={
            vista === "semana"
              ? "Ir a la semana actual"
              : vista === "mes"
                ? "Ir al mes actual"
                : "Ir a la fecha de hoy"
          }
          aria-keyshortcuts="T"
        >
          {vista === "semana" ? "Semana" : vista === "mes" ? "Mes" : "Hoy"}
        </ButtonGroupItem>
        <ButtonGroupItem
          onClick={() => navegarFecha(1)}
          aria-label={vista === "semana" ? "Semana siguiente" : vista === "dia" ? "Día siguiente" : "Mes siguiente"}
          aria-keyshortcuts="ArrowRight"
          data-testid="next-week-btn"
        >
          <ChevronRight className="s-ic s-ic-20 h-5 w-5" aria-hidden="true" />
        </ButtonGroupItem>
      </ButtonGroup>
    </div>
  );
}
