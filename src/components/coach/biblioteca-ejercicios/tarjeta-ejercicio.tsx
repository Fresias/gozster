"use client";

import * as React from "react";
import { ViewTransition } from "react";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { esEjercicioPropio } from "@/lib/catalogo-ejercicios-v12";
import { nombreVt } from "@/lib/transicion-pestana";
import { Video, MoreHorizontal, Pencil, Trash2 } from "@/components/ui/icons";
import {
  StudioButton,
  StudioMenu,
  StudioMenuTrigger,
  StudioMenuContent,
  StudioMenuItem,
  StudioMenuSeparator,
} from "@/components/coach/glass";
import { ChipEjercicioPropio } from "@/components/coach/routine-builder/chip-ejercicio-propio";
import type { Ejercicio } from "@/types/database.types";

interface PropsTarjetaEjercicio {
  ej: Ejercicio;
  isSelectedInPreview: boolean;
  heroId: string | null;
  videoPreviewEjercicio: Ejercicio | null;
  handleCardMouseEnter: (ej: Ejercicio) => void;
  handleCardMouseLeave: (_ej: Ejercicio) => void;
  enVisor: boolean;
  animarFiltro: boolean;
  nombre: React.JSX.Element;
  cantEnUso: number;
  tieneVideo: boolean;
  abrirVisor: (ej: Ejercicio) => void;
  puedeEditar: ((ej: Ejercicio) => boolean) | undefined;
  handleOpenEdit: (ej: Ejercicio) => void;
  handleOpenDelete: (ej: Ejercicio) => void;
}

/** Tarjeta de un ejercicio en la grilla. */
export function TarjetaEjercicio({
  ej,
  isSelectedInPreview,
  heroId,
  videoPreviewEjercicio,
  handleCardMouseEnter,
  handleCardMouseLeave,
  enVisor,
  animarFiltro,
  nombre,
  cantEnUso,
  tieneVideo,
  abrirVisor,
  puedeEditar,
  handleOpenEdit,
  handleOpenDelete,
}: PropsTarjetaEjercicio) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  return (
    <Card
      key={ej.id}
      selected={isSelectedInPreview}
      data-testid={`ejercicio-card-${ej.id}`}
      data-vt-visor={heroId === ej.id && !videoPreviewEjercicio ? "" : undefined}
      onMouseEnter={() => handleCardMouseEnter(ej)}
      onMouseLeave={() => handleCardMouseLeave(ej)}
      // Con el menú «⋯» abierto la tarjeta sube: si no, la tarjeta de abajo tapa el menú.
      className="s-cambia relative flex flex-col justify-between p-4 has-[[aria-expanded=true]]:z-[var(--s-z-abierta)]"
    >
      <div>
        <div className="mb-2.5 flex items-start justify-between gap-2">
          {/* Fila 15: mientras el visor está abierto el nombre vive allá; al cerrar vuelve acá. */}
          {enVisor || (!animarFiltro && heroId !== ej.id) ? (
            nombre
          ) : (
            <ViewTransition name={`ej-nombre-${nombreVt(ej.id)}`} share="s-vt-compartido" default="none">
              {nombre}
            </ViewTransition>
          )}
          {cantEnUso > 0 && (
            <Chip
              data-testid={`ejercicio-uso-${ej.id}`}
              className="shrink-0"
              title={`En uso en ${cantEnUso} rutina(s)`}
            >
              En {cantEnUso} {cantEnUso === 1 ? "rutina" : "rutinas"}
            </Chip>
          )}
        </div>

        {/* Fichas de código, propio y músculos */}
        <div
          className="mb-2.5 flex flex-wrap items-center gap-1"
          data-testid={`ejercicio-musculos-${ej.id}`}
        >
          {ej.codigo && (
            <Chip variant="outline" className="font-mono" data-testid={`ejercicio-codigo-${ej.id}`}>
              {ej.codigo}
            </Chip>
          )}
          {esEjercicioPropio(ej) && (
            <ChipEjercicioPropio data-testid={`indicador-propio-${ej.id}`} />
          )}
          {ej.nivel && <Chip variant="outline">{ej.nivel}</Chip>}
          {(ej.musculos_principales || []).map((m, idx) => (
            <Chip key={idx}>{m}</Chip>
          ))}
          {ej.usa_barra === true && (
            <Chip data-testid={`ejercicio-barra-${ej.id}`}>Barra</Chip>
          )}
          {(ej.musculos_secundarios || []).map((m, idx) => (
            <Chip key={`sec-${idx}`} variant="outline">
              {m}
            </Chip>
          ))}
        </div>

        {/* Comentario o descripción */}
        {ej.comentario && (
          <p className="s-t-sec mb-3 line-clamp-2 text-muted-foreground">{ej.comentario}</p>
        )}
      </div>

      {/* Pie con Video y Acciones */}
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-3">
        <div>
          {tieneVideo ? (
            <StudioButton
              plano
              variant="ghost"
              size="sm"
              onClick={() => abrirVisor(ej)}
              data-testid={`btn-preview-video-${ej.id}`}
            >
              <Video className="s-ic s-ic-16" aria-hidden="true" />
              Video de YouTube
            </StudioButton>
          ) : (
            <span className="s-t-sec text-subtle-foreground">Sin video</span>
          )}
        </div>

        {/* Editar y Eliminar van en un menú «⋯»: como botones con texto no entraban en la
            tarjeta angosta (tres columnas) y «Eliminar» quedaba fuera del borde. */}
        {(!puedeEditar || puedeEditar(ej)) && (
        <StudioMenu plano>
          <StudioMenuTrigger
            claseClasica="s-icon-btn s-icon-btn--sm shrink-0"
            aria-label={`Acciones para ${ej.nombre}`}
            data-testid={`btn-acciones-ejercicio-${ej.id}`}
          >
            <MoreHorizontal className="s-ic s-ic-16" aria-hidden="true" />
          </StudioMenuTrigger>
          <StudioMenuContent align="end" className="w-44">
            <StudioMenuItem
              onSelect={() => handleOpenEdit(ej)}
              data-testid={`btn-editar-ejercicio-${ej.id}`}
              aria-label={`Editar ejercicio ${ej.nombre}`}
            >
              <Pencil className="s-ic s-ic-16" aria-hidden="true" />
              Editar
            </StudioMenuItem>
            <StudioMenuSeparator />
            <StudioMenuItem
              variant="destructive"
              onSelect={() => handleOpenDelete(ej)}
              data-testid={`btn-eliminar-ejercicio-${ej.id}`}
              aria-label={`Eliminar ejercicio ${ej.nombre}`}
            >
              <Trash2 className="s-ic s-ic-16" aria-hidden="true" />
              Eliminar
            </StudioMenuItem>
          </StudioMenuContent>
        </StudioMenu>
        )}
      </div>
    </Card>
  );
}
