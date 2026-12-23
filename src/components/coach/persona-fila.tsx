import * as React from "react";
import { ViewTransition } from "react";
import { Avatar, AvatarFallback, type AvatarProps } from "@/components/ui/avatar";
import { iniciales } from "@/lib/formato";
import { cn } from "@/lib/utils";

export interface PersonaAvatarProps extends Omit<AvatarProps, "children"> {
  nombre: string;
}

/** Iniciales de una persona. Es decorativo: el nombre siempre va escrito al lado. */
export function PersonaAvatar({ nombre, size = "md", className, ...props }: PersonaAvatarProps) {
  return (
    <Avatar size={size} aria-hidden="true" className={cn("shrink-0", className)} {...props}>
      <AvatarFallback>{iniciales(nombre)}</AvatarFallback>
    </Avatar>
  );
}

export interface PersonaFilaProps {
  nombre: string;
  /** Segundo renglón: actividades, email, plan. */
  subtitulo?: React.ReactNode;
  /** Al lado del nombre (por ejemplo, «Apoyo»). */
  insignia?: React.ReactNode;
  size?: AvatarProps["size"];
  /**
   * Id del alumno cuando la fila abre su ficha en la misma pantalla: el avatar y el nombre viajan hasta el
   * encabezado (GOZS-1297, GOZS-1375). Solo una fila por alumno puede llevarlo.
   */
  viajaALaFicha?: string;
  className?: string;
}

/** Fila de persona de Studio: avatar, nombre y subtítulo. Va dentro de celdas, botones y listas. */
export function PersonaFila({ nombre, subtitulo, insignia, size = "md", viajaALaFicha, className }: PersonaFilaProps) {
  const avatar = <PersonaAvatar nombre={nombre} size={size} />;
  const texto = <span className="s-persona__nombre truncate text-sm font-semibold text-foreground">{nombre}</span>;
  return (
    <span className={cn("s-persona flex min-w-0 items-center gap-3 text-left", className)}>
      {viajaALaFicha ? (
        <ViewTransition name={`alumno-avatar-${viajaALaFicha}`} share="s-vt-compartido" default="none">
          {avatar}
        </ViewTransition>
      ) : (
        avatar
      )}
      <span className="s-persona__txt grid min-w-0">
        <span className="flex min-w-0 items-center gap-1.5">
          {viajaALaFicha ? (
            <ViewTransition name={`alumno-nombre-${viajaALaFicha}`} share="s-vt-compartido" default="none">
              {texto}
            </ViewTransition>
          ) : (
            texto
          )}
          {insignia}
        </span>
        {subtitulo ? <span className="block truncate text-xs text-muted-foreground">{subtitulo}</span> : null}
      </span>
    </span>
  );
}
