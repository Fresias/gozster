"use client";

import * as React from "react";
import { MoreHorizontal, Plus, Eye } from "@/components/ui/icons-iniciales";
import { Card } from "@/components/ui/card";
import { ChipButton } from "@/components/ui/chip";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { Select } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { StudioInput, StudioButton } from "@/components/coach/glass";
import type { ListaVistaAlumnos } from "@/store/use-vista-alumnos";
import type { Perfil } from "@/types/database.types";
import { CUOTA } from "@/lib/estado-cuota";
import type { ContextoColumnasAlumnos } from "@/components/coach/directorio/columnas-alumnos";
import { TablaAlumnos } from "@/components/coach/directorio/tabla-alumnos";
import { FILAS_INICIO, type FiltroCuotaInicio } from "./filtro-cuota";

interface PropsDirectorioInicio {
  conteosChips: Record<FiltroCuotaInicio, number | undefined>;
  filterQuery: string;
  setFilterQuery: React.Dispatch<React.SetStateAction<string>>;
  setCurrentPage: (page: number) => void;
  veFinanzas: boolean;
  paymentFilter: FiltroCuotaInicio;
  handlePaymentFilterChange: (filter: FiltroCuotaInicio) => void;
  sinEntrenarFilter: boolean;
  setSinEntrenarFilter: React.Dispatch<React.SetStateAction<boolean>>;
  herramientasOpen: boolean;
  setHerramientasOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setLocalIsBuilderOpen: React.Dispatch<React.SetStateAction<boolean>>;
  previewAlumno: Perfil | null;
  setPreviewAlumno: React.Dispatch<React.SetStateAction<Perfil | null>>;
  alumnos: Perfil[];
  selectedAlumno: null;
  isWhatsAppEnabled: boolean;
  setWhatsAppEnabled: (enabled: boolean) => void;
  filasInicio: Perfil[];
  contextoTabla: ContextoColumnasAlumnos;
  totalDirectorio: number | undefined;
  directorioEnBase: boolean;
  listaDirectorio: ListaVistaAlumnos | null;
  alumnoNuevoId: string | null;
  hayFiltros: boolean;
  filteredAlumnos: Perfil[];
  reintentarDirectorio: () => void;
  navegar: (url: string, opciones?: { scroll: boolean; }) => void;
  rutaTodosLosAlumnos: string;
}

/** Tarjeta del directorio: filtros, herramientas y tabla. */
export function DirectorioInicio({
  conteosChips,
  filterQuery,
  setFilterQuery,
  setCurrentPage,
  veFinanzas,
  paymentFilter,
  handlePaymentFilterChange,
  sinEntrenarFilter,
  setSinEntrenarFilter,
  herramientasOpen,
  setHerramientasOpen,
  setLocalIsBuilderOpen,
  previewAlumno,
  setPreviewAlumno,
  alumnos,
  selectedAlumno,
  isWhatsAppEnabled,
  setWhatsAppEnabled,
  filasInicio,
  contextoTabla,
  totalDirectorio,
  directorioEnBase,
  listaDirectorio,
  alumnoNuevoId,
  hayFiltros,
  filteredAlumnos,
  reintentarDirectorio,
  navegar,
  rutaTodosLosAlumnos,
}: PropsDirectorioInicio) {
  "use no memo"; // Igual que Inicio antes de partirlo: sin React Compiler.
  return (
    <Card
      id="alumnos-directory"
      role="region"
      aria-labelledby="dir-t"
      className="min-w-0"
      data-testid="alumnos-directory"
    >
      {/* Barra del directorio: título y cuenta · buscador · filtros con cuenta · herramientas */}
      <div className="s-dir-barra flex flex-wrap items-center gap-3 border-b border-border">
        <div className="flex items-baseline gap-3">
          <h2 id="dir-t" className="s-t-bs m-0 text-base font-semibold text-foreground">
            Alumnos
          </h2>
          {conteosChips.ALL !== undefined && (
            <span className="s-t-sec text-xs text-subtle-foreground tabular-nums">
              {conteosChips.ALL} {conteosChips.ALL === 1 ? "activo" : "activos"}
            </span>
          )}
        </div>
        <div className="s-dir-barra__buscar">
          <StudioInput
            busqueda
            size="sm"
            value={filterQuery}
            onValueChange={(v) => {
              setFilterQuery(v);
              setCurrentPage(1);
            }}
            placeholder="Buscar alumno"
            aria-label="Buscar alumno"
            className="w-full"
          />
        </div>
            <div role="group" aria-label="Filtrar por estado" className="s-barra__filtros">
              {(
                [
                  { id: "ALL", testId: "chip-filtro-todos", label: "Todos" },
                  { id: "ACTIVA", testId: "chip-filtro-al-dia", label: CUOTA.AL_DIA.rotulo },
                  { id: "PENDIENTE", testId: "chip-filtro-pago-pendiente", label: CUOTA.POR_VENCER.rotulo },
                  { id: "VENCIDA", testId: "chip-filtro-vencida", label: CUOTA.VENCIDA.rotulo },
                  { id: "NUEVOS", testId: "chip-filtro-nuevos", label: "Nuevos" },
                ] as const
              )
                // Sin permiso de montos la base no informa la cuota: esos filtros darían siempre vacío.
                .filter((chip) => veFinanzas || chip.id === "ALL" || chip.id === "NUEVOS")
                .map((chip) => {
                const activo = paymentFilter === chip.id;
                return (
                  <ChipButton
                    key={chip.id}
                    onClick={() => handlePaymentFilterChange(chip.id)}
                    data-testid={chip.testId}
                    pressed={activo}
                    data-selected={activo}
                    count={conteosChips[chip.id]}
                  >
                    {chip.label}
                  </ChipButton>
                );
              })}

              {sinEntrenarFilter && (
                <ChipButton
                  onClick={() => {
                    setSinEntrenarFilter(false);
                    setCurrentPage(1);
                  }}
                  data-testid="chip-sin-entrenar"
                  pressed
                  removable
                  aria-label="Sin entrenar +7 días. Quitar filtro"
                >
                  Sin entrenar +7 días
                </ChipButton>
              )}
            </div>

            <div className="ml-auto flex items-center">
              {/* Herramientas secundarias del directorio, fuera de la vista principal */}
              <div
                data-testid="directorio-herramientas"
                onKeyDown={(e) => {
                  // K11: Escape cierra y el foco vuelve al disparador.
                  if (e.key === "Escape" && herramientasOpen) {
                    e.stopPropagation();
                    setHerramientasOpen(false);
                    e.currentTarget.querySelector<HTMLButtonElement>("button[aria-haspopup]")?.focus();
                  }
                }}
              >
                <Popover open={herramientasOpen} onOpenChange={setHerramientasOpen}>
                  <PopoverTrigger
                    className="s-icon-btn s-icon-btn--contorno"
                    aria-label="Más herramientas del directorio"
                    aria-haspopup="dialog"
                    aria-expanded={herramientasOpen}
                  >
                    <MoreHorizontal className="s-ic s-ic-16" aria-hidden="true" />
                  </PopoverTrigger>
                  {/* K0 d: montado con la ventana cerrada (las pruebas leen el botón del constructor en servidor). */}
                  <PopoverContent
                    forceMount
                    align="end"
                    role="dialog"
                    aria-label="Más herramientas del directorio"
                    style={{ top: "100%", bottom: "auto", marginTop: 4, marginBottom: 0 }}
                  >
                    <div className="flex flex-col gap-2">
                    <StudioButton
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setHerramientasOpen(false);
                        setLocalIsBuilderOpen(true);
                      }}
                      data-testid="open-routine-builder-btn"
                      aria-label="Nueva rutina en el constructor"
                    >
                      <Plus className="s-ic s-ic-16" aria-hidden="true" />
                      Nueva rutina en el constructor
                    </StudioButton>
                    <div className="flex items-center gap-2" data-testid="preview-athlete-control">
                      <Select
                        size="sm"
                        value={previewAlumno?.id || ""}
                        onChange={(e) => {
                          const id = e.target.value;
                          if (!id) {
                            setPreviewAlumno(null);
                            return;
                          }
                          const found = alumnos.find((a) => a.id === id);
                          if (found) setPreviewAlumno(found);
                        }}
                        className="min-w-0 flex-1"
                        data-testid="preview-athlete-select"
                        aria-label="Alumno para «Ver como alumno»"
                      >
                        <option value="">Ver como alumno…</option>
                        {alumnos.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.nombre_completo}
                          </option>
                        ))}
                      </Select>
                      <StudioButton
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          const target = previewAlumno || selectedAlumno || alumnos[0] || null;
                          setPreviewAlumno(target);
                        }}
                        data-testid="preview-athlete-btn"
                        aria-label="Ver como alumno"
                      >
                        <Eye className="s-ic s-ic-16" aria-hidden="true" />
                        Ver
                      </StudioButton>
                    </div>
                    <Checkbox
                      id="toggle-whatsapp-config"
                      checked={isWhatsAppEnabled}
                      onChange={(e) => setWhatsAppEnabled(e.target.checked)}
                      data-testid="toggle-whatsapp-config"
                      label="WhatsApp en acciones"
                    />
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
            </div>
      </div>

      <div
        id="directorio-alumnos-body"
        className="w-full min-w-0 max-w-full overflow-x-auto touch-pan-x overscroll-x-contain"
        style={{ WebkitOverflowScrolling: "touch" }}
      >
        <TablaAlumnos
          filas={filasInicio}
          contexto={contextoTabla}
          tramo={FILAS_INICIO}
          total={totalDirectorio}
          cargando={directorioEnBase && (!listaDirectorio || listaDirectorio.cargando)}
          rowNuevo={(alumno) => alumno.id === alumnoNuevoId}
          emptyTitle={hayFiltros ? "Sin alumnos encontrados" : "No tenés alumnos activos"}
          emptyDescription={
            hayFiltros
              ? "No hay alumnos con los filtros seleccionados."
              : "Los alumnos que diste de baja están en Alumnos, pestaña «Bajas»."
          }
          error={
            directorioEnBase && listaDirectorio?.error && filteredAlumnos.length === 0 ? (
              <ErrorSeccion
                className="m-4"
                titulo="No pudimos cargar los alumnos."
                onReintentar={reintentarDirectorio}
                data-testid="directorio-error"
                testIdReintentar="btn-reintentar-directorio"
              />
            ) : undefined
          }
          accion={
            <StudioButton
              variant="outline"
              size="sm"
              onClick={() => navegar(rutaTodosLosAlumnos)}
              data-testid="directorio-ver-todos"
            >
              Ver todos los alumnos
            </StudioButton>
          }
        />
      </div>
    </Card>
  );
}
