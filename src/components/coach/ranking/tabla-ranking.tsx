"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { ChevronsUpDown, ArrowDown, ArrowUp } from "@/components/ui/icons";
import { TableHead, Table, TableHeader, TableRow, TableBody, TableCell } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { ResultadoRanking } from "@/store/use-ranking-store";
import { formatearNumero, formatearRatio } from "@/lib/formato";

/**
 * Chip semántico neutro de categoría (Masculino / Femenino).
 * Garantiza contraste de color >= 4.5:1 (WCAG AA) en modo claro y oscuro,
 * sin recurrir a tonalidades pastel inaccesibles.
 */
export function CategoryChip({
  categoria,
  className,
}: {
  categoria: "Masculino" | "Femenino" | "M" | "F";
  className?: string;
}) {
  const isMale = categoria === "Masculino" || categoria === "M";
  const label = isMale ? "Masculino" : "Femenino";
  return (
    <span
      data-testid={`chip-categoria-${isMale ? "masculino" : "femenino"}`}
      className={cn(
        "s-chip inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold select-none border",
        "border-neutral-soft-border bg-neutral-soft text-neutral-soft-foreground",
        className,
      )}
    >
      {label}
    </span>
  );
}

export type SortCol = "posicion" | "atleta" | "carga" | "peso_corporal" | "ratio";

export type SortDir = "asc" | "desc";

type FilaRanking = ResultadoRanking["hombres"][number];

const ETIQUETA_ORDEN: Record<SortCol, string> = {
  posicion: "Ordenar por posición",
  atleta: "Ordenar por nombre de alumno",
  carga: "Ordenar por carga levantada",
  peso_corporal: "Ordenar por peso corporal",
  ratio: "Ordenar por ratio de fuerza relativa",
};

/** Encabezado ordenable de K6: `<th>` con rol, foco, `aria-sort` y el ícono del orden. */
function EncabezadoOrden({
  col,
  sortCol,
  sortDir,
  onSort,
  align = "start",
  children,
}: {
  col: SortCol;
  sortCol: SortCol;
  sortDir: SortDir;
  onSort: (col: SortCol) => void;
  align?: "start" | "center" | "end";
  children: React.ReactNode;
}) {
  const activa = sortCol === col;
  const Icono = !activa ? ChevronsUpDown : sortDir === "desc" ? ArrowDown : ArrowUp;
  return (
    <TableHead
      scope="col"
      role="columnheader"
      tabIndex={0}
      aria-sort={activa ? (sortDir === "desc" ? "descending" : "ascending") : "none"}
      aria-label={ETIQUETA_ORDEN[col]}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSort(col);
        }
      }}
      onClick={() => onSort(col)}
      className={cn(
        "cursor-pointer select-none",
        align === "end" && "text-right",
        align === "center" && "text-center",
      )}
    >
      {/* `s-tabla__orden` va adentro: es `inline-flex` y sobre el `<th>` lo sacaba de la grilla de la tabla. */}
      <span
        className={cn(
          "s-tabla__orden",
          align === "end" && "justify-end",
          align === "center" && "justify-center",
        )}
      >
        {children}
        <Icono className={cn("s-ic s-ic-16", !activa && "text-subtle-foreground")} aria-hidden="true" />
      </span>
    </TableHead>
  );
}

/** Medalla (K40): disco con el número. Oro, plata y bronce por token (C4). */
function Medalla({ posicion }: { posicion: number | null | undefined }) {
  if (posicion === 1 || posicion === 2 || posicion === 3) {
    const clase = posicion === 1 ? "s-medalla--1" : posicion === 2 ? "s-medalla--2" : "s-medalla--3";
    return (
      <span className={cn("s-medalla", clase)} title={`${posicion}º lugar`}>
        {posicion}
      </span>
    );
  }
  return <span className="s-t-num text-subtle-foreground">{posicion}º</span>;
}

export function TablaRanking({
  titulo,
  cardTestId,
  tableTestId,
  rowTestIdPrefix,
  vacio,
  items,
  sortCol,
  sortDir,
  onSort,
}: {
  titulo: "Masculino" | "Femenino";
  cardTestId: string;
  tableTestId: string;
  rowTestIdPrefix: string;
  vacio: string;
  items: FilaRanking[];
  sortCol: SortCol;
  sortDir: SortDir;
  onSort: (col: SortCol) => void;
}) {
  const orden = { sortCol, sortDir, onSort };
  return (
    <Card className="overflow-hidden" data-testid={cardTestId}>
      <div className="flex items-center justify-between gap-2 border-b border-border p-4 lg:px-5">
        <CardTitle className="s-t-bs">{titulo}</CardTitle>
        <span className="s-t-sec tabular-nums text-subtle-foreground">{items.length} con récord</span>
      </div>

      {items.length === 0 ? (
        <EmptyState size="compact" bordered={false} title={vacio} />
      ) : (
        <Table stacked embedded data-testid={tableTestId}>
          <TableHeader>
            <TableRow>
              <EncabezadoOrden col="posicion" align="center" {...orden}>
                #
              </EncabezadoOrden>
              <EncabezadoOrden col="atleta" {...orden}>
                Alumno
              </EncabezadoOrden>
              <EncabezadoOrden col="carga" align="end" {...orden}>
                PR (kg)
              </EncabezadoOrden>
              <EncabezadoOrden col="peso_corporal" align="end" {...orden}>
                Peso corp.
              </EncabezadoOrden>
              <EncabezadoOrden col="ratio" align="end" {...orden}>
                Ratio relativo
              </EncabezadoOrden>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow
                key={item.alumno_id}
                className={item.posicion === 1 ? "bg-muted" : undefined}
                data-testid={`${rowTestIdPrefix}${item.alumno_id}`}
              >
                <TableCell className="s-tabla__accion text-center">
                  <Medalla posicion={item.posicion} />
                </TableCell>
                <TableCell className="s-tabla__principal s-t-strong text-foreground">
                  {item.nombre_completo}
                </TableCell>
                <TableCell data-rot="PR (kg)" className="text-right">
                  <span className="s-t-num text-foreground">{formatearNumero(item.peso_kg ?? 0)} kg</span>
                  <span className="s-t-sec block text-subtle-foreground">× {item.reps}</span>
                </TableCell>
                <TableCell data-rot="Peso corp." className="s-t-num text-right text-muted-foreground">
                  {formatearNumero(item.peso_corporal_kg ?? 0)} kg
                </TableCell>
                <TableCell data-rot="Ratio relativo" className="text-right">
                  <Badge variant="neutral" className="s-t-num">
                    {`${formatearRatio(item.ratio ?? 0)}×`}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
