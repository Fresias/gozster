import * as React from "react";
import { ViewTransition } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, ArrowLeft } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import type { LabelActividadItem } from "@/lib/alumno-actividades";
import { mesAnioCorto } from "@/lib/fechas-ar";
import { iniciales } from "@/lib/formato";
import type { Perfil } from "@/types/database.types";

export interface IdentidadFichaProps {
  alumno: Perfil;
  onBack?: () => void;
  /** Insignia de la cuota, o la de «Entrenador de apoyo» para quien no ve montos. */
  insigniaCuota?: React.ReactNode;
  zonaDolor?: string | null;
  modalidades: LabelActividadItem[];
  sinConexion?: boolean;
}

/** Volver, avatar, nombre, insignias (cuota, salud, modalidad) y contacto. */
export function IdentidadFicha({ alumno, onBack, insigniaCuota, zonaDolor, modalidades, sinConexion }: IdentidadFichaProps) {
  return (
    <div className="flex min-w-0 max-w-full flex-1 flex-wrap items-center gap-x-4 gap-y-3 sm:flex-nowrap">
      {/* GOZS-1490: «Volver» visible en todos los anchos; lleva a la pantalla de origen. */}
      <div className="w-full shrink-0 sm:w-auto">
        <StudioButton variant="outline" size="sm" onClick={onBack} className="gap-1.5" data-testid="ficha-volver-btn">
          <ArrowLeft className="s-ic s-ic-16" aria-hidden="true" />
          <span>Volver</span>
        </StudioButton>
      </div>

      {/* GOZS-1297: mismo `name` que el avatar de la fila del directorio (persona-fila.tsx): viaja al abrir. */}
      <ViewTransition name={`alumno-avatar-${alumno.id}`} share="s-vt-compartido" default="none">
        <Avatar className="h-12 w-12 shrink-0 self-start sm:self-center" data-testid="student-avatar">
          <AvatarFallback className="bg-muted text-foreground font-semibold text-sm" aria-label={alumno.nombre_completo}>
            {iniciales(alumno.nombre_completo)}
          </AvatarFallback>
        </Avatar>
      </ViewTransition>

      <div className="grid min-w-0 flex-1 gap-1.5">
        {/* GOZS-1375: mismo `name` que el nombre de la fila del directorio: viaja al abrir. */}
        <ViewTransition name={`alumno-nombre-${alumno.id}`} share="s-vt-compartido" default="none">
          <h1 className="s-t-d m-0 w-fit max-w-full">{alumno.nombre_completo}</h1>
        </ViewTransition>
        <div className="flex flex-wrap items-center gap-1.5">
          {insigniaCuota}
          {zonaDolor && (
            <Badge variant="warning">
              <AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />
              Dolor en {zonaDolor.toLowerCase()}
            </Badge>
          )}
          {modalidades.length > 0 && (
            <span className="contents" data-testid="activity-labels">
              {modalidades.map((m) => (
                <Badge key={m.codigo} variant="secondary" data-testid={`activity-label-${m.codigo}`}>
                  {m.titulo}
                </Badge>
              ))}
            </span>
          )}
          {sinConexion && <Badge variant="warning">Sin conexión</Badge>}
        </div>
        <p className="s-t-body m-0 text-muted-foreground [overflow-wrap:anywhere]">
          {alumno.email ?? "Sin email"}
          {alumno.telefono && (
            <span data-testid="ficha-telefono">
              {" · "}
              <span className="whitespace-nowrap">{alumno.telefono}</span>
            </span>
          )}{" "}
          · <span className="whitespace-nowrap">alumno desde {mesAnioCorto(alumno.created_at)}</span>
        </p>
      </div>
    </div>
  );
}
