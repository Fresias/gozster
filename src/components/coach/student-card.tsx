import * as React from "react";
import type { Perfil, PlanEntrenamiento } from "@/types/database.types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowRight, MessageSquare, WhatsApp } from "@/components/ui/icons";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import {
  generateWhatsAppReactivationUrl,
} from "@/lib/strength-metrics";

export interface StudentCardProps {
  alumno: Perfil;
  rutinaActiva: PlanEntrenamiento | null;
  onSelect: (alumnoId: string) => void;
  ocultarFinanzas?: boolean;
}

export function StudentCard({
  alumno,
  rutinaActiva,
  onSelect,
  ocultarFinanzas = false,
}: StudentCardProps) {
  const isWhatsAppEnabled = useCoachStudioStore((s) => s.isWhatsAppEnabled);
  const openChatForAlumno = useCoachStudioStore((s) => s.openChatForAlumno);
  const getPaymentBadge = (estado: Perfil["estado_membresia"]) => {
    switch (estado) {
      case "ACTIVA":
        return <Badge variant="success">Al día</Badge>;
      case "PENDIENTE":
        return <Badge variant="warning">Pago pendiente</Badge>;
      case "INACTIVA":
        return <Badge variant="secondary">Inactivo</Badge>;
      case "BAJA":
        return <Badge variant="destructive">Baja</Badge>;
      default:
        return <Badge variant="outline">{estado}</Badge>;
    }
  };

  const getInitials = (nombre: string) => {
    return nombre
      .split(" ")
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();
  };



  const whatsappUrl = generateWhatsAppReactivationUrl({
    phone: alumno.telefono,
    studentName: alumno.nombre_completo,
    daysInactive: rutinaActiva ? 4 : 8,
    routineName: rutinaActiva?.nombre,
  });

  return (
    <Card className="w-full max-w-full overflow-hidden">
      <CardContent className="p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="s-avatar flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold text-foreground"
              aria-hidden="true"
            >
              {getInitials(alumno.nombre_completo)}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="s-t-bs truncate text-base font-semibold text-foreground">
                  {alumno.nombre_completo}
                </h3>
              </div>
              <p className="s-t-sec truncate text-xs text-subtle-foreground mt-0.5">
                {alumno.email ?? "Sin email registrado"}
              </p>
            </div>
          </div>
          <div className="shrink-0">
            {ocultarFinanzas ? (
              <Badge variant="secondary" data-testid={`badge-apoyo-card-${alumno.id}`}>
                Apoyo
              </Badge>
            ) : (
              getPaymentBadge(alumno.estado_membresia)
            )}
          </div>
        </div>

        <div className="s-bloque mt-4 rounded-lg bg-muted p-3 text-xs flex items-center justify-between">
          <div className="min-w-0 pr-2">
            <span className="s-t-sec font-medium text-muted-foreground">Plan Activo: </span>
            <span className="s-t-strong font-semibold text-foreground truncate inline-block max-w-[180px] align-bottom">
              {rutinaActiva ? rutinaActiva.nombre : "Sin rutina asignada"}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {/* Botón Chat por la App (Enviar mensaje) */}
          <Button
            type="button"
            variant="outline"
            className="w-full gap-1.5"
            onClick={() => openChatForAlumno(alumno.id)}
            data-testid={`btn-enviar-mensaje-${alumno.id}`}
            aria-label={`Enviar mensaje a ${alumno.nombre_completo}`}
          >
            <MessageSquare className="s-ic s-ic-16" aria-hidden="true" />
            <span>Enviar mensaje</span>
          </Button>

          {/* Botón WhatsApp 1-Clic (solo si está habilitado en config) */}
          {isWhatsAppEnabled && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Contactar a ${alumno.nombre_completo} por WhatsApp`}
              className="s-btn s-btn--contorno inline-flex items-center justify-center gap-2 rounded-full border border-input bg-card px-3.5 py-2.5 text-sm font-semibold text-foreground cursor-pointer"
              data-testid={`whatsapp-btn-${alumno.id}`}
            >
              <WhatsApp className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
              <span>WhatsApp 1-Clic</span>
            </a>
          )}

          <Button
            variant="default"
            size="default"
            className="w-full gap-1.5"
            onClick={() => onSelect(alumno.id)}
          >
            <span>Ver Alumno</span>
            <ArrowRight className="s-ic s-ic-16" aria-hidden="true" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

