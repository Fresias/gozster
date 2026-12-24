"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { MoreHorizontal, Pencil, Users } from "@/components/ui/icons";
import {
  StudioButton,
  StudioMenu,
  StudioMenuTrigger,
  StudioMenuContent,
  StudioMenuItem,
} from "@/components/coach/glass";
import {
  conteosDePlan,
  nombreAutorPlantilla,
  entrenadoresCompartidosDePlan,
  tagToSlug,
  formatFecha,
} from "@/lib/rutinas-biblioteca";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { activarRutina, archivarRutina } from "@/services/rutinas-service";
import type { PlanEntrenamiento, EntrenadorStaff } from "@/types/database.types";
import { textoHaceDias } from "@/lib/fechas-ar";
import type { PestanaPrincipal } from "./tipos";

interface PropsTarjetaRutina {
  plan: PlanEntrenamiento;
  opciones: { alumno?: boolean; archivada?: boolean; compartida?: boolean };
  dataset: LiveSupabaseDataset;
  entrenadoresStaff: EntrenadorStaff[];
  planesCompartidos: { compartido_por: string; created_at: string; id: string; plan_id: string; profesor_id: string; }[];
  setBuilder: React.Dispatch<React.SetStateAction<{
    plan: PlanEntrenamiento | null;
    alumnoId?: string;
    soloLectura?: boolean;
    autorNombre?: string;
    archivada?: boolean;
  } | null>>;
  setActiveMainTab: React.Dispatch<React.SetStateAction<PestanaPrincipal>>;
  nombreAlumno: (id: string | null) => string;
  duplicarPlantilla: (plan: PlanEntrenamiento) => Promise<void>;
  setError: React.Dispatch<React.SetStateAction<string | null>>;
  setAsignando: React.Dispatch<React.SetStateAction<PlanEntrenamiento | null>>;
  guardarComoPlantilla: (plan: PlanEntrenamiento) => Promise<void>;
  guardandoPlantillaId: string | null;
  abrirCompartir: (plan: PlanEntrenamiento) => void;
  setEliminando: React.Dispatch<React.SetStateAction<PlanEntrenamiento | null>>;
  cambiarEstado: (accion: () => Promise<void>, planId?: string) => Promise<void>;
  aplicarPlanesCambiados: (cambiados: PlanEntrenamiento[]) => void;
  duplicandoId: string | null;
}

/** Tarjeta de una rutina o plantilla: resumen, menú y acciones. */
export function TarjetaRutina({
  plan,
  opciones,
  dataset,
  entrenadoresStaff,
  planesCompartidos,
  setBuilder,
  setActiveMainTab,
  nombreAlumno,
  duplicarPlantilla,
  setError,
  setAsignando,
  guardarComoPlantilla,
  guardandoPlantillaId,
  abrirCompartir,
  setEliminando,
  cambiarEstado,
  aplicarPlanesCambiados,
  duplicandoId,
}: PropsTarjetaRutina) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  const origen = plan.plan_origen_id ? dataset.planes.find((p) => p.id === plan.plan_origen_id) : undefined;
  const { dias: cantDias, ejercicios: cantEjercicios } = conteosDePlan(plan, dataset);
  const msDia = 86_400_000;
  const diasDesdeInicio = plan.fecha_inicio
    ? Math.max(0, Math.floor((Date.now() - new Date(plan.fecha_inicio).getTime()) / msDia))
    : null;
  const diasParaVencer = plan.fecha_fin
    ? Math.ceil((new Date(plan.fecha_fin).getTime() - Date.now()) / msDia)
    : null;
  const estadoBadge =
    plan.estado === "ACTIVO"
      ? diasParaVencer !== null && diasParaVencer >= 0 && diasParaVencer <= 5
        ? { variant: "warning" as const, texto: `Vence en ${diasParaVencer} d` }
        : { variant: "success" as const, texto: "Vigente" }
      : plan.estado === "BORRADOR"
      ? { variant: "warning" as const, texto: "Borrador" }
      : { variant: "secondary" as const, texto: "Archivada" };
  const esPlantillaPropia = !opciones.alumno && !opciones.archivada && !opciones.compartida;
  const esPlantillaCompartida = Boolean(opciones.compartida);
  const autorNombre = esPlantillaCompartida ? nombreAutorPlantilla(plan, entrenadoresStaff) : null;
  const cantCompartidos = esPlantillaPropia
    ? entrenadoresCompartidosDePlan(plan.id, planesCompartidos).length
    : 0;
  const abrir = () => {
    setBuilder({
      plan,
      alumnoId: plan.alumno_id ?? undefined,
      soloLectura: esPlantillaCompartida,
      autorNombre: autorNombre ?? undefined,
      archivada: Boolean(opciones.archivada),
    });
    setActiveMainTab("constructor");
  };
  // GOZS-1591: el click en la tarjeta abre la rutina. Los botones y el menú de la tarjeta conservan
  // su acción; los ítems del menú viven en un portal (no están dentro del `li`) y tampoco la abren.
  const abrirDesdeTarjeta = (e: React.MouseEvent<HTMLLIElement>) => {
    const destino = e.target as Element;
    if (!e.currentTarget.contains(destino)) return;
    if (destino.closest("button, a, input, select, textarea, [role='menuitem']")) return;
    abrir();
  };

  return (
    <li
      key={plan.id}
      data-testid="rutina-item"
      onClick={abrirDesdeTarjeta}
      className="s-card s-card--reactiva s-cambia flex cursor-pointer flex-col gap-3 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <StudioButton
            plano
            variant="link"
            size="sm"
            onClick={abrir}
            data-testid={`rutina-abrir-${plan.id}`}
            aria-label={`Abrir ${plan.nombre}`}
            className="s-t-bs h-auto min-h-0 p-0 text-left no-underline line-clamp-2"
          >
            {plan.nombre}
          </StudioButton>
          {plan.alumno_id && (
            <p className="s-t-body m-0 truncate text-muted-foreground">{nombreAlumno(plan.alumno_id)}</p>
          )}
          {esPlantillaCompartida && autorNombre && (
            <p
              className="s-t-body m-0 truncate text-muted-foreground"
              data-testid="plantilla-autor"
            >
              Autor: {autorNombre}
            </p>
          )}
        </div>
        <StudioMenu plano>
          <StudioMenuTrigger
            claseClasica="s-icon-btn shrink-0"
            aria-label={`Acciones de ${plan.nombre}`}
            data-testid="rutina-acciones-btn"
          >
            <MoreHorizontal className="s-ic s-ic-20" aria-hidden="true" />
          </StudioMenuTrigger>
          <StudioMenuContent align="end">
            {esPlantillaCompartida ? (
              <>
                <StudioMenuItem onSelect={abrir} data-testid={`menu-ver-${plan.id}`}>
                  Ver rutina (solo lectura)
                </StudioMenuItem>
                <StudioMenuItem
                  onSelect={() => void duplicarPlantilla(plan)}
                  data-testid={`menu-duplicar-${plan.id}`}
                >
                  Duplicar a mis plantillas
                </StudioMenuItem>
                <StudioMenuItem
                  onSelect={() => {
                    setError(null);
                    setAsignando(plan);
                  }}
                  data-testid={`menu-asignar-${plan.id}`}
                >
                  Asignar a alumno
                </StudioMenuItem>
              </>
            ) : (
              <>
                {!opciones.archivada && opciones.alumno && (
                  <StudioMenuItem onSelect={abrir} data-testid={`menu-editar-${plan.id}`}>
                    <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                    Editar
                  </StudioMenuItem>
                )}
                {!opciones.archivada && !opciones.alumno && <StudioMenuItem onSelect={abrir}>Abrir</StudioMenuItem>}
                {!opciones.archivada && opciones.alumno && (
                  <StudioMenuItem
                    onSelect={() => void guardarComoPlantilla(plan)}
                    disabled={guardandoPlantillaId !== null}
                    data-testid={`menu-guardar-plantilla-${plan.id}`}
                  >
                    Guardar como plantilla
                  </StudioMenuItem>
                )}
                {esPlantillaPropia && (
                  <StudioMenuItem
                    onSelect={() => abrirCompartir(plan)}
                    data-testid={`menu-compartir-${plan.id}`}
                  >
                    Compartir
                  </StudioMenuItem>
                )}
                {esPlantillaPropia && (
                  <StudioMenuItem
                    variant="destructive"
                    onSelect={() => {
                      setError(null);
                      setEliminando(plan);
                    }}
                    data-testid={`menu-eliminar-${plan.id}`}
                  >
                    Eliminar
                  </StudioMenuItem>
                )}
                {opciones.alumno && plan.estado !== "ACTIVO" && (
                  <StudioMenuItem
                    onSelect={() => void cambiarEstado(async () => aplicarPlanesCambiados(await activarRutina(plan)))}
                  >
                    Activar
                  </StudioMenuItem>
                )}
                {opciones.alumno && plan.estado === "ACTIVO" && (
                  <StudioMenuItem onSelect={() => void cambiarEstado(() => archivarRutina(plan.id), plan.id)}>
                    Archivar
                  </StudioMenuItem>
                )}
              </>
            )}
          </StudioMenuContent>
        </StudioMenu>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {esPlantillaCompartida && (
          <Badge variant="secondary" data-testid="badge-solo-lectura">
            Solo lectura
          </Badge>
        )}
        {esPlantillaPropia && cantCompartidos > 0 && (
          <Badge variant="info" data-testid={`badge-compartida-count-${plan.id}`}>
            Compartida ({cantCompartidos})
          </Badge>
        )}
        {plan.etiqueta === "STANDARD" && <Badge variant="info">STANDARD</Badge>}
        {plan.tags && plan.tags.length > 0 && (
          <div className="contents" data-testid="rutina-tags-badges">
            {plan.tags.map((tag) => (
              <Badge key={tag} variant="secondary" data-testid={`badge-tag-${tagToSlug(tag)}`} data-tag={tag}>
                {tag}
              </Badge>
            ))}
          </div>
        )}
        {opciones.alumno && <Badge variant={estadoBadge.variant}>{estadoBadge.texto}</Badge>}
      </div>

      {opciones.archivada && (
        <p className="s-t-sec m-0 text-muted-foreground">
          Creada {formatFecha(plan.fecha_inicio)} · archivada {formatFecha(plan.fecha_fin)}
          {origen && ` · desde “${origen.nombre}” (${formatFecha(origen.fecha_inicio)})`}
        </p>
      )}

      <div className="s-t-sec mt-auto flex items-center gap-4 border-t border-border pt-3 tabular-nums text-muted-foreground">
        <span>
          {cantDias} {cantDias === 1 ? "día" : "días"}
        </span>
        <span>
          {cantEjercicios} {cantEjercicios === 1 ? "ejercicio" : "ejercicios"}
        </span>
        {diasDesdeInicio !== null && (
          <span className="ml-auto">{textoHaceDias(diasDesdeInicio)}</span>
        )}
      </div>

      {esPlantillaPropia && (
        <div className="flex flex-wrap gap-2">
          <StudioButton
            plano
            size="sm"
            variant="outline"
            className="flex-1"
            data-testid={`btn-asignar-${plan.id}`}
            onClick={() => {
              setError(null);
              setAsignando(plan);
            }}
          >
            Asignar a alumno
          </StudioButton>
          <StudioButton
            plano
            size="sm"
            variant="secondary"
            data-testid={`btn-compartir-${plan.id}`}
            onClick={() => abrirCompartir(plan)}
          >
            <Users className="s-ic s-ic-16" aria-hidden="true" />
            Compartir
          </StudioButton>
        </div>
      )}

      {esPlantillaCompartida && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2">
            <StudioButton
              plano
              size="sm"
              variant="outline"
              className="flex-1"
              data-testid={`btn-ver-compartida-${plan.id}`}
              onClick={abrir}
            >
              Ver rutina
            </StudioButton>
            <StudioButton
              plano
              size="sm"
              variant="outline"
              className="flex-1"
              data-testid={`btn-asignar-${plan.id}`}
              onClick={() => {
                setError(null);
                setAsignando(plan);
              }}
            >
              Asignar a alumno
            </StudioButton>
          </div>
          <StudioButton
            plano
            size="sm"
            variant="default"
            block
            data-testid={`btn-duplicar-${plan.id}`}
            loading={duplicandoId === plan.id}
            onClick={() => void duplicarPlantilla(plan)}
          >
            {duplicandoId === plan.id ? "Duplicando…" : "Duplicar a mis plantillas"}
          </StudioButton>
        </div>
      )}
    </li>
  );
}
