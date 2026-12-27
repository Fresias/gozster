"use client";

import * as React from "react";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { StudioButton } from "@/components/coach/glass";
import { X } from "@/components/ui/icons-iniciales";
import { formatearDinero } from "@/lib/formato";
import { rutaFichaAlumno } from "@/lib/ficha-en-url";
import type { AvisoAltaAlumno } from "@/services/organizacion-service";

const MAX_VISIBLES = 3;

/** «cobro pendiente $45.000», o sin monto si todavía no hay precio (nunca $0). */
export function textoCobroPendiente(monto: number | null): string {
  return monto !== null && monto > 0 ? `cobro pendiente ${formatearDinero(monto)}` : "cobro pendiente";
}

export interface AvisosAltaAlumnoProps {
  avisos: readonly AvisoAltaAlumno[];
  onDescartar: (id: string) => void;
}

/**
 * GOZS-1769 (spec §4): aviso al head coach cuando un coach da de alta un alumno. Máximo 3 visibles y
 * «Ver todas». Descartar no borra el cobro pendiente: sigue en Cobros.
 */
export function AvisosAltaAlumno({ avisos, onDescartar }: AvisosAltaAlumnoProps) {
  const [todas, setTodas] = React.useState(false);
  if (avisos.length === 0) return null;
  const visibles = todas ? avisos : avisos.slice(0, MAX_VISIBLES);
  return (
    <div className="space-y-2" data-testid="avisos-alta-alumno">
      {visibles.map((a) => (
        <Alert key={a.id} variant="warning" data-testid={`aviso-alta-${a.id}`}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1">
              <strong>Nuevo alumno de {a.coachNombre}:</strong> {a.alumnoNombre} · {textoCobroPendiente(a.montoPendiente)}
            </p>
            <Link href={rutaFichaAlumno(a.alumnoId)} className="underline" data-testid={`aviso-alta-ficha-${a.id}`}>
              Ver ficha
            </Link>
            <Link href="/studio/cobros" className="underline" data-testid={`aviso-alta-cobro-${a.id}`}>
              Registrar cobro
            </Link>
            <StudioButton
              plano
              variant="ghost"
              size="touch"
              aria-label={`Descartar aviso de ${a.alumnoNombre}`}
              onClick={() => onDescartar(a.id)}
              data-testid={`aviso-alta-descartar-${a.id}`}
            >
              <X className="s-ic s-ic-16" aria-hidden="true" />
            </StudioButton>
          </div>
        </Alert>
      ))}
      {!todas && avisos.length > MAX_VISIBLES ? (
        <StudioButton variant="link" onClick={() => setTodas(true)} data-testid="avisos-alta-ver-todas">
          Ver todas ({avisos.length})
        </StudioButton>
      ) : null}
    </div>
  );
}
