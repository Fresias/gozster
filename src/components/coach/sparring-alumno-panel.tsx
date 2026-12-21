"use client";

import * as React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { AlertCircle } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { formatearFechaClaseAsistencia } from "@/lib/clases";
import { ETIQUETA_SENSACION_SPARRING, listarSparringsAlumno, type SparringRegistro } from "@/lib/sparring";

/**
 * GOZS-1705: sparrings del alumno en la ficha, solo lectura (los carga el alumno desde Athlete).
 * Se pide al abrir la ficha, no en el arranque de Studio. Un alumno sin Boxeo y sin registros no lo ve.
 */
export function SparringAlumnoPanel({ alumnoId, tieneBoxeo }: { alumnoId: string; tieneBoxeo: boolean }) {
  const [filas, setFilas] = React.useState<SparringRegistro[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let vigente = true;
    setFilas(null);
    setError(null);
    listarSparringsAlumno(alumnoId)
      .then((data) => {
        if (vigente) setFilas(data);
      })
      .catch(() => {
        if (vigente) setError("No pudimos cargar los sparrings.");
      });
    return () => {
      vigente = false;
    };
  }, [alumnoId]);

  if (!tieneBoxeo && filas !== null && filas.length === 0) return null;

  return (
    <Card data-testid="sparring-alumno-panel">
      <CardHeader>
        <CardTitle>Sparring</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <p role="alert" className="s-field__error s-c-error s-t-body m-0 text-danger-soft-foreground">
            <AlertCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />
            {error}
          </p>
        ) : filas === null ? (
          <div role="status" aria-label="Cargando…" className="space-y-2">
            <Skeleton shape="text" />
            <Skeleton shape="text" />
          </div>
        ) : filas.length === 0 ? (
          <EmptyState title="Todavía no registró sparrings." size="inline" bordered={false} />
        ) : (
          <ul className="divide-y divide-border">
            {filas.map((f) => (
              <li key={f.reserva_id} className="flex items-center justify-between gap-2 py-2" data-testid="sparring-alumno-fila">
                <span className="s-t-body">{formatearFechaClaseAsistencia(f.fecha)}</span>
                <span className="s-t-body">
                  {f.rounds} {f.rounds === 1 ? "round" : "rounds"} · {ETIQUETA_SENSACION_SPARRING[f.sensacion]} ({f.sensacion}/5)
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
