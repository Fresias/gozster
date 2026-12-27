"use client";

import * as React from "react";
import { usePermisosStudio } from "@/store/use-organizacion";
import { DataTable, type DataTableProps } from "@/components/ui/data-table";
import type { Perfil } from "@/types/database.types";
import { crearColumnasAlumnos, type ContextoColumnasAlumnos } from "./columnas-alumnos";

export interface TablaAlumnosProps
  extends Omit<DataTableProps<Perfil>, "columns" | "data" | "onRowClick" | "onRowPointerDown" | "onRowMouseEnter"> {
  filas: Perfil[];
  contexto: ContextoColumnasAlumnos;
  /** Filas a la vista de `filas`. */
  tramo: number;
  /** Total del filtro según la base; sin él se escribe solo lo que se ve. */
  total?: number;
  /** Qué hay al final a la derecha: «Ver todos los alumnos» o «Ver más alumnos». */
  accion?: React.ReactNode;
}

/** El directorio de alumnos, el mismo en Inicio y en Alumnos: tabla (tarjetas en celular) y pie con la cuenta. */
export function TablaAlumnos({ filas, contexto: contextoBase, tramo, total, accion, ...tabla }: TablaAlumnosProps) {
  const visibles = Math.min(tramo, filas.length);
  const sinEdicion = !usePermisosStudio().gestionarAlumnos;
  const contexto = sinEdicion ? { ...contextoBase, sinEdicion } : contextoBase;
  return (
    <>
      <DataTable
        {...tabla}
        columns={crearColumnasAlumnos(contexto)}
        data={filas}
        filasMontadas={tramo}
        showPagination={false}
        onRowClick={contexto.abrirFicha}
        onRowPointerDown={(alumno) => contexto.adelantarFicha(alumno.id)}
        onRowMouseEnter={(alumno) => contexto.adelantarFicha(alumno.id)}
        containerClassName="border-0 shadow-none rounded-none"
        rowClassName="group cursor-pointer"
      />
      {visibles > 0 && (
        <div className="s-card__pie flex flex-wrap items-center justify-between gap-3 border-t border-border">
          <span className="s-t-sec text-muted-foreground tabular-nums" data-testid="directorio-mostrando">
            {total === undefined ? `Mostrando ${visibles}` : `Mostrando ${visibles} de ${Math.max(total, visibles)}`}
          </span>
          {accion}
        </div>
      )}
    </>
  );
}
