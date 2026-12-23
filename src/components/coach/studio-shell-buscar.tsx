"use client";

import * as React from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { EmptyState } from "@/components/ui/empty-state";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { Perfil } from "@/types/database.types";

/**
 * Buscador de alumnos del celular: hoja inferior con la búsqueda y los resultados del armazón.
 * Como la hoja «Más», sale del JS inicial de Studio y se carga al tocar la lupa.
 */
export function HojaBuscarStudio({
  open,
  onOpenChange,
  consulta,
  onConsulta,
  resultados,
  onElegir,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  consulta: string;
  onConsulta: (consulta: string) => void;
  resultados: ReadonlyArray<Perfil>;
  onElegir: (alumno: Perfil) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" aria-labelledby="studio-buscar-titulo" data-testid="mobile-search-sheet">
        <SheetHeader>
          <SheetTitle id="studio-buscar-titulo">Buscar alumno</SheetTitle>
        </SheetHeader>
        <div className="space-y-3">
          <SearchInput
            value={consulta}
            onChange={(e) => onConsulta(e.target.value)}
            onClear={() => onConsulta("")}
            onKeyDown={(e) => {
              if (e.key === "Enter" && resultados[0]) {
                e.preventDefault();
                onElegir(resultados[0]);
              }
            }}
            placeholder="Nombre o email"
            aria-label="Buscar alumno por nombre o email"
            autoComplete="off"
            data-testid="mobile-search-input"
          />
          {resultados.length > 0 ? (
            <ul className="m-0 list-none p-0" aria-label="Alumnos encontrados">
              {resultados.map((alumno) => (
                <li key={alumno.id}>
                  <ListRow
                    onClick={() => onElegir(alumno)}
                    data-testid={`mobile-search-result-${alumno.id}`}
                    leading={
                      <Avatar size="sm" className="shrink-0">
                        <AvatarFallback>{alumno.nombre_completo.slice(0, 2).toUpperCase()}</AvatarFallback>
                      </Avatar>
                    }
                    title={alumno.nombre_completo}
                    detail={alumno.email || "Alumno"}
                    chevron
                  />
                </li>
              ))}
            </ul>
          ) : consulta.trim() ? (
            <EmptyState
              role="status"
              size="compact"
              bordered={false}
              title="No encontramos alumnos con esa búsqueda"
              description="Probá con otra parte del nombre o del email."
              data-testid="mobile-search-empty"
            />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  );
}
