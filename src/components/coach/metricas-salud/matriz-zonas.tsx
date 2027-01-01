import * as React from "react";
import { PersonaAvatar } from "@/components/coach/persona-fila";
import { Radio } from "@/components/ui/radio";
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { conteoPorZona, leerCelda, type FilaSalud } from "@/lib/metricas-salud";
import { ZONAS_CUERPO } from "@/lib/zonas-cuerpo";
import { MarcaZona } from "./marca-zona";

export interface MatrizZonasProps {
  filas: readonly FilaSalud[];
  /** Alumno elegido: siempre uno de `filas`. */
  elegidaId: string | null;
  onElegir: (alumnoId: string) => void;
  /** Están todas las filas a la vista: recién ahí se puede contar por zona sin mentir. */
  completa: boolean;
}

/**
 * La matriz alumno × zona como tabla de verdad: encabezado de columna por zona y de fila por alumno, así
 * cada celda se lee con su zona y su alumno. La fila se elige con un radio nativo (un grupo, un solo tab,
 * flechas para moverse) que está marcado desde que se abre; los rótulos de columna no son controles.
 */
export function MatrizZonas({ filas, elegidaId, onElegir, completa }: MatrizZonasProps) {
  const grupo = React.useId();
  const conteo = completa ? conteoPorZona(filas) : null;
  return (
    <Table compact embedded className="s-zonas__tabla" data-testid="salud-matriz">
      <TableCaption className="s-sr">
        Lesiones declaradas y dolor activo: una fila por alumno y una columna por zona del cuerpo. Elegí un alumno para ver su detalle debajo.
      </TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Alumno</TableHead>
          {ZONAS_CUERPO.map((z) => (
            <TableHead key={z.id} scope="col" className="s-zonas__col" data-zona={z.id}>
              {z.corto === z.nombre ? (
                z.nombre
              ) : (
                <>
                  <span aria-hidden="true">{z.corto}</span>
                  <span className="s-sr">{z.nombre}</span>
                </>
              )}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {filas.map((f) => {
          const elegida = f.alumnoId === elegidaId;
          return (
            <TableRow
              key={f.alumnoId}
              className="s-zonas__fila"
              data-elegida={elegida ? "true" : undefined}
              data-testid="salud-fila"
              // Comodidad para el puntero: toda la fila elige. El control de verdad es el radio.
              onClick={() => onElegir(f.alumnoId)}
            >
              <TableHead scope="row" className="s-zonas__alumno">
                <label className="s-zonas__persona">
                  <Radio
                    name={grupo}
                    checked={elegida}
                    onChange={() => onElegir(f.alumnoId)}
                    aria-label={`Ver el detalle de ${f.nombre}`}
                    data-testid="salud-fila-radio"
                  />
                  <PersonaAvatar nombre={f.nombre} size="sm" />
                  <span className="truncate">{f.nombre}</span>
                </label>
              </TableHead>
              {f.celdas.map((c) => (
                <TableCell key={c.zona} className="s-zonas__celda" data-zona={c.zona}>
                  <MarcaZona celda={c} />
                  <span className="s-sr">{leerCelda(c)}</span>
                </TableCell>
              ))}
            </TableRow>
          );
        })}
      </TableBody>
      {conteo ? (
        <TableFooter>
          <TableRow className="s-zonas__total" data-testid="salud-total">
            <TableHead scope="row">Alumnos por zona</TableHead>
            {ZONAS_CUERPO.map((z) => (
              <TableCell key={z.id} className="s-zonas__n" data-zona={z.id} data-vacio={conteo[z.id] === 0 ? "true" : undefined}>
                {conteo[z.id]}
              </TableCell>
            ))}
          </TableRow>
        </TableFooter>
      ) : null}
    </Table>
  );
}
