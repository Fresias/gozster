"use client";

import * as React from "react";
import { ActionBar } from "@/components/ui/action-bar";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { AlertCircle, Check, CheckCircle } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import type { PlanEntrenamiento } from "@/types/database.types";
import { mensajeRutinaGuardada } from "./constructor-comunes";
import type { SaveMode } from "./constructor-tipos";
import type { BorradorRutina } from "./use-borrador-rutina";
import type { EstadoGuardado } from "./use-guardado-rutina";

/** Avisos y botones de guardado de la vista clásica. */
export function PieConstructor({
  borrador,
  guardado,
  planInicial,
  alumnoId,
  alumnoNombre,
  soloLectura,
  esEdicionAlumno,
  ofreceTambienPlantilla,
  onCancelar,
  onGuardar,
}: {
  borrador: BorradorRutina;
  guardado: EstadoGuardado;
  planInicial?: PlanEntrenamiento | null;
  alumnoId?: string;
  alumnoNombre: string;
  soloLectura: boolean;
  esEdicionAlumno: boolean;
  ofreceTambienPlantilla: boolean;
  onCancelar: () => void;
  onGuardar: (modo?: SaveMode) => Promise<void>;
}) {
  const { estado, setEstado, esPlantilla } = borrador;
  const {
    isSaving,
    saveSuccess,
    errorMessage,
    needsNewVersion,
    asignarAlumno,
    setAsignarAlumno,
    tambienPlantilla,
    setTambienPlantilla,
    plantillaGuardada,
    copiaPlantilla,
  } = guardado;
  return (
    <ActionBar
      message={
        errorMessage ? (
          <span className="s-c-error" data-testid="save-routine-error">
            <AlertCircle className="s-ic s-ic-16 inline-block align-text-bottom" aria-hidden="true" /> {errorMessage}
          </span>
        ) : saveSuccess ? (
          <span className="text-success-soft-foreground" data-testid="save-routine-success">
            <CheckCircle className="s-ic s-ic-16 inline-block align-text-bottom" aria-hidden="true" />{" "}
            {mensajeRutinaGuardada(plantillaGuardada, copiaPlantilla)}
          </span>
        ) : undefined
      }
    >
      <StudioButton variant="outline" onClick={onCancelar} disabled={isSaving}>
        Cancelar
      </StudioButton>
      {!soloLectura && (
        <>
          {esPlantilla && (
            <Field label="Estado" className="w-44">
              <Select
                value={estado}
                onChange={(e) => setEstado(e.target.value as "BORRADOR" | "ACTIVO")}
                disabled={isSaving || planInicial?.estado === "INACTIVO"}
                data-testid="routine-estado-select"
                options={[
                  { value: "BORRADOR", label: "Borrador" },
                  { value: "ACTIVO", label: "Activo" },
                ]}
              />
            </Field>
          )}
          {alumnoId && !planInicial && (
            <Checkbox
              label={`Nueva para ${alumnoNombre}`}
              checked={asignarAlumno}
              onChange={(e) => setAsignarAlumno(e.target.checked)}
              disabled={isSaving}
            />
          )}
          {ofreceTambienPlantilla && (
            <Checkbox
              label={
                <>
                  Guardar también como plantilla{" "}
                  <span className="s-t-sec text-muted-foreground">(copia aparte: editar una no cambia la otra)</span>
                </>
              }
              checked={tambienPlantilla}
              onChange={(e) => setTambienPlantilla(e.target.checked)}
              disabled={isSaving || saveSuccess}
              data-testid="save-routine-also-template-checkbox"
            />
          )}
          {esEdicionAlumno && (
            <StudioButton
              variant="outline"
              onClick={() => onGuardar("plantilla")}
              disabled={isSaving || saveSuccess}
              data-testid="save-routine-as-template-btn"
            >
              Guardar como plantilla
            </StudioButton>
          )}
          <StudioButton
            variant="outline"
            onClick={() => onGuardar("nueva")}
            disabled={isSaving || saveSuccess}
            data-testid="save-routine-as-new-btn"
          >
            Guardar como rutina nueva
          </StudioButton>
          {needsNewVersion && (
            <StudioButton
              variant="outline"
              onClick={() => onGuardar("version")}
              disabled={isSaving || saveSuccess}
              data-testid="save-routine-new-version-btn"
            >
              Guardar como nueva versión
            </StudioButton>
          )}
          <StudioButton
            loading={isSaving}
            done={saveSuccess}
            onClick={() => onGuardar()}
            disabled={isSaving || saveSuccess}
            data-testid="save-routine-to-supabase-btn"
          >
            {isSaving || saveSuccess ? (
              "Guardando…"
            ) : (
              <>
                <Check className="s-ic s-ic-16" aria-hidden="true" />
                Guardar
              </>
            )}
          </StudioButton>
        </>
      )}
    </ActionBar>
  );
}
