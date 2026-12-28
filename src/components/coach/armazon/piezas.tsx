"use client";

import * as React from "react";
import { useLinkStatus } from "next/link";
import { CloudOff } from "@/components/ui/icons-iniciales";
import { cn } from "@/lib/utils";

/** Ícono de un destino de navegación. Mientras el destino carga, un anillo de espera ocupa su lugar (M22). */
export function StudioNavLinkIcon({
  icon: Icon,
  className,
}: {
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  className: string;
}) {
  const { pending } = useLinkStatus();
  return (
    <span
      data-link-status=""
      data-pending={pending ? "true" : undefined}
      aria-busy={pending ? "true" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center s-ic-20",
        pending && "text-foreground",
      )}
    >
      {pending ? (
        <span
          className="s-nav__espera"
          data-testid="studio-nav-pending-spinner"
          aria-hidden="true"
        />
      ) : (
        <Icon className={className} aria-hidden="true" />
      )}
    </span>
  );
}

/** K62 · Estado de conexión: nunca solo color (con conexión `Check` implícito en el texto, sin conexión `CloudOff`). */
export function EstadoConexion({ isOnline }: { isOnline: boolean }) {
  return (
    <span className="s-conexion s-t-sec text-muted-foreground" data-online={isOnline ? "true" : "false"}>
      {!isOnline && <CloudOff className="s-ic s-ic-16" aria-hidden="true" />}
      <span className="truncate">{isOnline ? "Sincronizado" : "Sin conexión · reintentando"}</span>
    </span>
  );
}
