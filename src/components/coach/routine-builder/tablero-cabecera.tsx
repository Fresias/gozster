"use client";

import * as React from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { AlertCircle, ArrowRightLeft, Check, X } from "@/components/ui/icons";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import type { Ejercicio } from "@/types/database.types";
import { AlertaArchivados, Ayuda, mensajeRutinaGuardada } from "./constructor-comunes";
import type { RoutineBuilderWeeklyBoardProps } from "./routine-builder-weekly-board";
import type { TableroEdicion } from "./use-tablero-edicion";
import type { TableroGuardado } from "./use-tablero-guardado";

type PropsDelTablero = Pick<
  RoutineBuilderWeeklyBoardProps,
  "onClose" | "copiaPlantilla" | "tambienPlantilla" | "onTambienPlantillaChange"
>;

/** Nombre, estado, guardado y avisos del Tablero semanal. */
export function TableroCabecera({
  embedded,
  soloLectura,
  alumnoNombre,
  esEdicionAlumno,
  edicion,
  guardado,
  ejerciciosArchivados,
  onClose,
  copiaPlantilla,
  tambienPlantilla,
  onTambienPlantillaChange,
  onVistaClasica,
}: PropsDelTablero & {
  embedded: boolean;
  soloLectura: boolean;
  alumnoNombre: string;
  esEdicionAlumno: boolean;
  edicion: TableroEdicion;
  guardado: TableroGuardado;
  ejerciciosArchivados: Ejercicio[];
  /** Sin él, no hay botón para volver a la vista clásica. */
  onVistaClasica?: () => void;
}) {
  const { planName, setPlanName, estado, setEstado } = edicion;
  const { plantillaGuardada, isSaving, saveSuccess, errorMessage, handleSaveInternal } = guardado;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Título de rutina y metadata */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="s-t-label text-subtle-foreground">Tablero semanal</span>
            <span className="h-4 border-l border-border" aria-hidden="true" />
            {esEdicionAlumno ? (
              <span className="s-t-sec text-muted-foreground" data-testid="board-scope-alumno">
                Editando la rutina de <strong className="text-foreground">{alumnoNombre}</strong>
                {" · "}los cambios se aplican solo a esta rutina asignada
              </span>
            ) : (
              <span className="s-t-sec text-muted-foreground">
                Asignando a: <strong className="text-foreground">{alumnoNombre}</strong>
              </span>
            )}
          </div>
          <div className="mt-2 max-w-md">
            <Input
              type="text"
              variant="title"
              size="lg"
              aria-label="Nombre de la rutina"
              value={planName}
              onChange={(e) => setPlanName(e.target.value)}
              placeholder="Ej.: Fuerza · Tren inferior o Hipertrofia A"
              data-testid="board-plan-name-input"
              disabled={soloLectura}
            />
          </div>
        </div>

        {/* Acciones principales y conmutador */}
        <div className="flex flex-wrap items-center gap-2">
          {onVistaClasica && (
            <Ayuda texto="Cambiar a la vista por pasos clásica">
              <StudioButton
                variant="outline"
                size="sm"
                onClick={onVistaClasica}
                data-testid="board-switch-to-classic"
              >
                <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                Vista clásica
              </StudioButton>
            </Ayuda>
          )}

          <StudioTabs
            size="sm"
            value={estado}
            onChange={(nuevo) => setEstado(nuevo as "BORRADOR" | "ACTIVO")}
            disabled={soloLectura}
            aria-label="Estado de la rutina"
            options={[
              { value: "BORRADOR", label: "Borrador", testId: "board-status-borrador" },
              { value: "ACTIVO", label: "Activo", testId: "board-status-activo" },
            ]}
          />

          {tambienPlantilla !== undefined && onTambienPlantillaChange && (
            <Checkbox
              label={
                <>
                  Guardar también como plantilla{" "}
                  <span className="s-t-sec text-muted-foreground">(copia aparte)</span>
                </>
              }
              checked={tambienPlantilla}
              onChange={(e) => onTambienPlantillaChange(e.target.checked)}
              disabled={isSaving || saveSuccess}
              data-testid="board-save-also-template-checkbox"
            />
          )}
          {esEdicionAlumno && (
            <StudioButton
              variant="outline"
              disabled={isSaving || saveSuccess}
              onClick={() => handleSaveInternal("plantilla")}
              data-testid="board-save-as-template-btn"
            >
              Guardar como plantilla
            </StudioButton>
          )}
          {!soloLectura && (
            <StudioButton
              loading={isSaving}
              done={saveSuccess}
              disabled={isSaving}
              onClick={() => handleSaveInternal(estado === "BORRADOR" ? "guardar" : "guardar")}
              data-testid="board-save-plan-btn"
            >
              {isSaving ? (
                "Guardando…"
              ) : saveSuccess ? (
                <>
                  <Check className="s-ic s-ic-16" aria-hidden="true" />
                  ¡Guardado!
                </>
              ) : (
                "Guardar y sincronizar"
              )}
            </StudioButton>
          )}

          {/* Cerrar: en la ventana flotante lo trae el propio diálogo */}
          {onClose && embedded && (
            <IconButton aria-label="Cerrar tablero" onClick={onClose} data-testid="board-close-btn">
              <X className="s-ic s-ic-20" aria-hidden="true" />
            </IconButton>
          )}
        </div>
      </div>

      <AlertaArchivados
        ejercicios={ejerciciosArchivados}
        consejo=". Podés mantenerlos para conservar el historial o sustituirlos por ejercicios vigentes."
        className="mt-3"
      />

      {/* Feedback de guardado o error */}
      {errorMessage && (
        <Alert
          variant="destructive"
          icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid="board-save-error-alert"
          className="mt-3"
        >
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      )}

      {saveSuccess && (
        <Alert
          variant="success"
          role="status"
          icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}
          data-testid="board-save-success-alert"
          className="mt-3"
        >
          <AlertDescription>
            {mensajeRutinaGuardada(plantillaGuardada, copiaPlantilla)}
          </AlertDescription>
        </Alert>
      )}
    </>
  );
}
