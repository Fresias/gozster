"use client";

import * as React from "react";
import { EmptyState } from "@/components/ui/empty-state";
import { FileText, Users, Dumbbell } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import type { PlanEntrenamiento } from "@/types/database.types";
import type { SubTabBiblioteca, PestanaPrincipal } from "./tipos";

interface PropsEstadoVacioRutinas {
  tipo: SubTabBiblioteca;
  selectedTag: string;
  busqueda: string;
  setSelectedTag: React.Dispatch<React.SetStateAction<string>>;
  setBusqueda: React.Dispatch<React.SetStateAction<string>>;
  setBuilder: React.Dispatch<React.SetStateAction<{
    plan: PlanEntrenamiento | null;
    alumnoId?: string;
    soloLectura?: boolean;
    autorNombre?: string;
    archivada?: boolean;
  } | null>>;
  setActiveMainTab: React.Dispatch<React.SetStateAction<PestanaPrincipal>>;
  compartidasConmigo: PlanEntrenamiento[];
  setSubTab: React.Dispatch<React.SetStateAction<string>>;
  deAlumnos: PlanEntrenamiento[];
  plantillas: PlanEntrenamiento[];
}

/** Aviso de cada pestaña sin rutinas, con y sin filtros. */
export function EstadoVacioRutinas({
  tipo,
  selectedTag,
  busqueda,
  setSelectedTag,
  setBusqueda,
  setBuilder,
  setActiveMainTab,
  compartidasConmigo,
  setSubTab,
  deAlumnos,
  plantillas,
}: PropsEstadoVacioRutinas) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  const tieneFiltros = (selectedTag && selectedTag !== "Todos") || busqueda.trim().length > 0;

  if (tipo === "plantillas") {
    if (tieneFiltros) {
      return (
        <EmptyState
          data-testid="empty-state-plantillas-filtradas"
          icon={<FileText className="s-ic s-ic-24" aria-hidden="true" />}
          title="No se encontraron plantillas"
          description="No hay plantillas propias que coincidan con los filtros seleccionados."
          action={
            <StudioButton
              variant="outline"
              onClick={() => {
                setSelectedTag("Todos");
                setBusqueda("");
              }}
            >
              Limpiar filtros
            </StudioButton>
          }
        />
      );
    }

    return (
      <EmptyState
        data-testid="empty-state-plantillas"
        icon={<FileText className="s-ic s-ic-24" aria-hidden="true" />}
        title="Todavía no hay plantillas."
        description="Creá una plantilla privada reutilizable para acelerar la asignación a tus alumnos o compartirla con otros entrenadores."
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <StudioButton
              onClick={() => {
                setBuilder({ plan: null });
                setActiveMainTab("constructor");
              }}
              data-testid="btn-crear-plantilla"
            >
              Crear plantilla
            </StudioButton>
            {compartidasConmigo.length > 0 && (
              <StudioButton
                  variant="outline"
                onClick={() => setSubTab("compartidas")}
                data-testid="btn-ver-compartidas"
              >
                Ver compartidas conmigo
              </StudioButton>
            )}
            {deAlumnos.length > 0 && (
              <StudioButton
                  variant="outline"
                onClick={() => setSubTab("alumnos")}
                data-testid="btn-ver-rutinas-alumnos"
              >
                Ver rutinas de alumnos
              </StudioButton>
            )}
          </div>
        }
      />
    );
  }

  if (tipo === "compartidas") {
    if (tieneFiltros) {
      return (
        <EmptyState
          data-testid="empty-state-compartidas-filtradas"
          icon={<Users className="s-ic s-ic-24" aria-hidden="true" />}
          title="No se encontraron plantillas compartidas"
          description="No hay plantillas compartidas con vos que coincidan con los filtros seleccionados."
          action={
            <StudioButton
              variant="outline"
              onClick={() => {
                setSelectedTag("Todos");
                setBusqueda("");
              }}
            >
              Limpiar filtros
            </StudioButton>
          }
        />
      );
    }

    return (
      <EmptyState
        data-testid="empty-state-compartidas"
        icon={<Users className="s-ic s-ic-24" aria-hidden="true" />}
        title="Todavía no hay plantillas compartidas con vos."
        description="Cuando otro entrenador te comparta una plantilla, la vas a ver acá, en modo solo lectura, para duplicarla o asignarla."
      />
    );
  }

  if (tipo === "alumnos") {
    if (tieneFiltros) {
      return (
        <EmptyState
          data-testid="empty-state-alumnos-filtradas"
          icon={<Dumbbell className="s-ic s-ic-24" aria-hidden="true" />}
          title="No se encontraron rutinas vigentes"
          description="No hay rutinas de alumnos que coincidan con los filtros seleccionados."
          action={
            <StudioButton
              variant="outline"
              onClick={() => {
                setSelectedTag("Todos");
                setBusqueda("");
              }}
            >
              Limpiar filtros
            </StudioButton>
          }
        />
      );
    }

    return (
      <EmptyState
        data-testid="empty-state-alumnos"
        icon={<Dumbbell className="s-ic s-ic-24" aria-hidden="true" />}
        title="Ningún alumno tiene rutina."
        description="Asigná una rutina a tus alumnos desde una plantilla o creá una nueva rutina desde cero."
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <StudioButton
              onClick={() => {
                setBuilder({ plan: null });
                setActiveMainTab("constructor");
              }}
              data-testid="btn-crear-rutina-alumnos"
            >
              Crear plantilla
            </StudioButton>
            {plantillas.length > 0 && (
              <StudioButton
                  variant="outline"
                onClick={() => setSubTab("plantillas")}
                data-testid="btn-ver-plantillas"
              >
                Ver plantillas
              </StudioButton>
            )}
          </div>
        }
      />
    );
  }

  if (tipo === "borradores") {
    return (
      <EmptyState
        data-testid="empty-state-borradores"
        icon={<FileText className="s-ic s-ic-24" aria-hidden="true" />}
        title={tieneFiltros ? "No se encontraron borradores" : "No hay borradores."}
        description={
          tieneFiltros
            ? "No hay borradores que coincidan con los filtros seleccionados."
            : "Las rutinas en edición o pendientes de asignación aparecen acá."
        }
        action={
          tieneFiltros ? (
            <StudioButton
              variant="outline"
              onClick={() => {
                setSelectedTag("Todos");
                setBusqueda("");
              }}
            >
              Limpiar filtros
            </StudioButton>
          ) : undefined
        }
      />
    );
  }

  return (
    <EmptyState
      data-testid="empty-state-archivadas"
      icon={<FileText className="s-ic s-ic-24" aria-hidden="true" />}
      title={tieneFiltros ? "No se encontraron rutinas archivadas" : "No hay rutinas archivadas."}
      description={
        tieneFiltros
          ? "No hay rutinas archivadas que coincidan con los filtros seleccionados."
          : "Las rutinas dadas de baja o reemplazadas se guardan acá para consulta histórica."
      }
      action={
        tieneFiltros ? (
          <StudioButton
            variant="outline"
            onClick={() => {
              setSelectedTag("Todos");
              setBusqueda("");
            }}
          >
            Limpiar filtros
          </StudioButton>
        ) : undefined
      }
    />
  );
}
