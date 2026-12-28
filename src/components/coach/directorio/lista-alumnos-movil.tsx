"use client";

import * as React from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { ListRow } from "@/components/ui/list-row";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PersonaAvatar } from "@/components/coach/persona-fila";
import { estadoFilaAlumno } from "@/lib/estado-fila-alumno";
import type { AlumnoVista } from "@/services/vista-alumnos-service";

const FILAS_ESQUELETO = 6;

export interface ListaAlumnosMovilProps {
  filas: AlumnoVista[];
  /** Filas a la vista de `filas`. */
  tramo: number;
  /** Total del filtro según la base; sin él se escribe solo lo que se ve. */
  total?: number;
  cargando: boolean;
  /** Bloque de error que reemplaza a la lista cuando no hay filas. */
  error?: React.ReactNode;
  emptyTitle: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  /** «Ver más alumnos», al pie. */
  accion?: React.ReactNode;
  abrirFicha: (alumno: AlumnoVista) => void;
  adelantarFicha: (alumnoId: string) => void;
}

/**
 * GOZS-1741 · Alumnos en el celular (opción B): una línea por alumno con su inicial, el nombre y un solo
 * estado; toda la fila abre la ficha. Mismos `data-testid` que la tabla (`gestion-tabla-mobile`,
 * `gestion-fila-<id>`, `directorio-mostrando`) para que los E2E sigan valiendo.
 */
export function ListaAlumnosMovil({
  filas,
  tramo,
  total,
  cargando,
  error,
  emptyTitle,
  emptyDescription,
  emptyAction,
  accion,
  abrirFicha,
  adelantarFicha,
}: ListaAlumnosMovilProps) {
  const visibles = filas.slice(0, tramo);
  const esqueleto = cargando && !error && visibles.length === 0;
  return (
    <>
      <ul className="s-alumnos-linea" data-testid="gestion-tabla-mobile" aria-busy={esqueleto || undefined}>
        {esqueleto &&
          Array.from({ length: FILAS_ESQUELETO }, (_, i) => (
            <li key={i} className="s-alumnos-linea__esq" aria-hidden="true">
              <Skeleton shape="circle" className="size-8" />
              <Skeleton shape="text" style={{ width: "50%" }} />
            </li>
          ))}
        {!esqueleto && visibles.length === 0 && (
          <li>{error ?? <EmptyState bordered={false} title={emptyTitle} description={emptyDescription} action={emptyAction} />}</li>
        )}
        {visibles.map((alumno) => {
          const estado = estadoFilaAlumno(alumno);
          return (
            <li key={alumno.id} data-testid={`gestion-fila-${alumno.id}`}>
              <ListRow
                onClick={() => abrirFicha(alumno)}
                onPointerDown={() => adelantarFicha(alumno.id)}
                aria-label={`Ver ficha de ${alumno.nombre_completo}${estado ? `, ${estado.rotulo}` : ""}`}
                className="s-alumnos-linea__fila"
                leading={<PersonaAvatar nombre={alumno.nombre_completo} size="sm" />}
                title={alumno.nombre_completo}
                meta={
                  estado ? (
                    <StatusBadge variant={estado.tono} size="sm" data-testid="gestion-estado">
                      {estado.rotulo}
                    </StatusBadge>
                  ) : undefined
                }
                chevron
              />
            </li>
          );
        })}
      </ul>
      {cargando && visibles.length === 0 && (
        <span role="status" className="sr-only">
          Cargando alumnos
        </span>
      )}
      {visibles.length > 0 && (
        <div className="s-card__pie flex flex-wrap items-center justify-between gap-3 border-t border-border">
          <span className="s-t-sec text-muted-foreground tabular-nums" data-testid="directorio-mostrando">
            {total === undefined ? `Mostrando ${visibles.length}` : `Mostrando ${visibles.length} de ${Math.max(total, visibles.length)}`}
          </span>
          {accion}
        </div>
      )}
    </>
  );
}
