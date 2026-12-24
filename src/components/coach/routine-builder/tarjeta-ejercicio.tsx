"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Chip, ChipButton } from "@/components/ui/chip";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { RangoSegundosInput } from "@/components/ui/rango-segundos-input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  AlertCircle,
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Lightbulb,
  LinkIcon,
  Plus,
  Trash2,
  Video,
} from "@/components/ui/icons";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { esEjercicioArchivado, esEjercicioPropio } from "@/lib/catalogo-ejercicios-v12";
import { leerRangoSegundos, pistaRangoSegundos } from "@/lib/rango-segundos";
import { claveEjercicio, pistaRangoReps } from "@/lib/validar-rutina";
import type { Ejercicio } from "@/types/database.types";
import { ChipEjercicioPropio } from "./chip-ejercicio-propio";
import { Ayuda } from "./constructor-comunes";
import type { BuilderExercise } from "./constructor-tipos";
import type { EdicionDias } from "./use-edicion-dias";
import type { ValidacionRutina } from "./use-validacion-rutina";
import type { VentanasConstructor } from "./use-ventanas-constructor";

// GOZS-1488: la misma tarjeta (y los mismos handlers) en la vista diaria y en el Tablero semanal
export function TarjetaEjercicio({
  ej,
  index,
  soloLectura,
  numerosSuperserie,
  catalogoPorId,
  edicion,
  validacion,
  ventanas,
}: {
  ej: BuilderExercise;
  index: number;
  soloLectura: boolean;
  /** Número visible de cada grupo en el día (A1, A2…). */
  numerosSuperserie: Map<number, number>;
  catalogoPorId: Map<string, Ejercicio>;
  edicion: EdicionDias;
  validacion: ValidacionRutina;
  ventanas: VentanasConstructor;
}) {
  const {
    currentDay,
    openCircuit,
    handleUpdateExercise,
    handleUpdateCampos,
    handleUpdateSeries,
    handleUpdateReps,
    handleUpdateMedicion,
    handleRemoveExercise,
    handleMoveExercise,
    handleToggleSuperset,
    handleMoveToGroup,
    handleToggleTipoSerie,
  } = edicion;
  const { errorDe, propsCampo } = validacion;
  const { abrirPreviewRutina, setSwapTarget, setSustituirTarget } = ventanas;
  const isSuperset = ej.es_superserie;
  const groupLabel = isSuperset ? `Superserie A${numerosSuperserie.get(ej.grupo_superserie ?? -1) ?? 1}` : null;
  const esSuperserie = ej.grupo_superserie !== null;
  const esUltimoDeSuperserie =
    esSuperserie &&
    !currentDay!.ejercicios
      .slice(index + 1)
      .some((e) => e.grupo_superserie !== null && e.grupo_superserie === ej.grupo_superserie);
  const esIntermedioSuperserie = esSuperserie && !esUltimoDeSuperserie;
  const isRestDisabled = ej.tipo_serie === "DROPSET" || esIntermedioSuperserie;
  const ayudaWarmup =
    "Calentamiento / Aproximación: no computa para el tonelaje acumulado ni récords 1RM";
  const claveSeries = claveEjercicio(ej.id, "series");
  const claveReps = claveEjercicio(ej.id, "reps");
  const claveDescanso = claveEjercicio(ej.id, "descanso");
  const claveRpe = claveEjercicio(ej.id, "rpe");
  const pistaReps =
    ej.tipo_medicion === "TIEMPO"
      ? pistaRangoSegundos(leerRangoSegundos(ej.repeticiones), 1)
      : pistaRangoReps(ej.repeticiones);
  const descansoLeido = { min: ej.descanso_segundos, max: ej.descanso_max_segundos ?? null };
  const pistaDescanso = isRestDisabled ? null : pistaRangoSegundos(descansoLeido, 0);
  const otros = [
    ...new Set(
      currentDay!.ejercicios
        .map((e) => e.grupo_superserie)
        .filter((g): g is number => g !== null && g !== ej.grupo_superserie)
    ),
  ];

  const ejCatalogo = catalogoPorId.get(ej.ejercicio_id);
  const esArchivado = ejCatalogo ? esEjercicioArchivado(ejCatalogo) : false;
  const esPropio = ejCatalogo ? esEjercicioPropio(ejCatalogo) : false;

  return (
    <Card selected={isSuperset} className="flex flex-col gap-3 p-4 lg:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="s-t-num grid size-6 shrink-0 place-items-center rounded-full bg-muted text-foreground">
            #{index + 1}
          </span>
          <h4 className="s-t-bs text-foreground">
            <StudioButton
              plano
              variant="link"
              onClick={() => abrirPreviewRutina(ej)}
              data-testid={`preview-ejercicio-${ej.id}`}
            >
              {ej.nombre}
            </StudioButton>
          </h4>
          {esArchivado && (
            <Chip variant="warning" data-testid={`badge-archivado-${ej.id}`}>
              Archivado
            </Chip>
          )}
          {esPropio && (
            <ChipEjercicioPropio data-testid={`indicador-propio-${ej.id}`} />
          )}
          {isSuperset && <Chip variant="ink">{groupLabel}</Chip>}
          {ej.tipo_serie !== "NORMAL" &&
            (ej.tipo_serie === "WARMUP" ? (
              <Ayuda texto={ayudaWarmup}>
                <Chip
                  variant="warning"
                  tabIndex={0}
                  data-testid={`badge-tipo-serie-${ej.id}`}
                >
                  Warmup
                </Chip>
              </Ayuda>
            ) : (
              <Chip variant="error" data-testid={`badge-tipo-serie-${ej.id}`}>
                Dropset
              </Chip>
            ))}
          {ej.tempo_activo && (
            <Chip data-testid={`tempo-badge-${ej.id}`}>
              Tempo <span className="tabular-nums">{ej.tempo || "3-0-1-0"}</span>
            </Chip>
          )}
          {ej.force_rpe_required && (
            <Chip variant="warning" data-testid={`rpe-badge-${ej.id}`}>
              RPE obligatorio
            </Chip>
          )}
          <StudioButton
            plano
            variant="link"
            size="sm"
            onClick={() => abrirPreviewRutina(ej)}
            aria-label={`Ver técnica de ${ej.nombre}`}
            data-testid={`preview-btn-${ej.id}`}
          >
            <Video className="s-ic s-ic-16" aria-hidden="true" />
            Ver técnica
          </StudioButton>
          {!soloLectura && (
            <StudioButton
              plano
              variant="ghost"
              size="sm"
              onClick={() => setSustituirTarget(ej)}
              aria-label={`Sustituir ${ej.nombre}`}
              data-testid={`builder-sustituir-btn-${ej.id}`}
            >
              <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
              Sustituir
            </StudioButton>
          )}
          {!soloLectura && (
            <StudioButton
              plano
              variant="ghost"
              size="sm"
              onClick={() => setSwapTarget(ej)}
              aria-label={`Sustituir ${ej.nombre} por molestia`}
              data-testid={`builder-quick-swap-btn-${ej.id}`}
            >
              <AlertCircle className="s-ic s-ic-16" aria-hidden="true" />
              Por molestia
            </StudioButton>
          )}
          <Ayuda texto="Indicar si el ejercicio se realiza de forma unilateral (ambos lados se registrarán unificados en la app)">
            <ChipButton
              pressed={Boolean(ej.es_unilateral)}
              icon={
                ej.es_unilateral ? <Check className="s-ic s-ic-16" aria-hidden="true" /> : undefined
              }
              onClick={() => handleUpdateExercise(ej.id, "es_unilateral", !ej.es_unilateral)}
              data-testid={`unilateral-toggle-${ej.id}`}
            >
              {ej.es_unilateral ? "Unilateral" : "Bilateral"}
            </ChipButton>
          </Ayuda>
        </div>

        {/* Ordenar y borrar: 48 px con dedo (R3) */}
        <div className="ml-auto flex items-center gap-1">
          <IconButton
            variant="outline"
            disabled={index === 0}
            onClick={() => handleMoveExercise(index, "UP")}
            aria-label={`Subir orden de ${ej.nombre}`}
          >
            <ChevronUp className="s-ic s-ic-20" aria-hidden="true" />
          </IconButton>
          <IconButton
            variant="outline"
            disabled={index === currentDay!.ejercicios.length - 1}
            onClick={() => handleMoveExercise(index, "DOWN")}
            aria-label={`Bajar orden de ${ej.nombre}`}
          >
            <ChevronDown className="s-ic s-ic-20" aria-hidden="true" />
          </IconButton>
          {!soloLectura && (
            <IconButton
              variant="outline"
              onClick={() => handleRemoveExercise(ej.id)}
              aria-label={`Eliminar ${ej.nombre}`}
            >
              <Trash2 className="s-ic s-ic-20 text-danger-soft-foreground" aria-hidden="true" />
            </IconButton>
          )}
        </div>
      </div>

      {/* Avisos de la superserie */}
      {isSuperset && (
        <div className="space-y-2">
          <div className="s-bloque s-t-sec flex items-center gap-2 text-muted-foreground">
            <LinkIcon className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
            <span>
              Bloque de superserie A{numerosSuperserie.get(ej.grupo_superserie ?? -1) ?? 1} • Ejecutar consecutivamente sin descanso previo
            </span>
          </div>
          <div
            className="s-bloque s-t-sec flex items-center gap-2 text-muted-foreground"
            data-testid="superserie-hint"
          >
            <Lightbulb className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
            <span>
              <strong>Recomendación:</strong> Agregá todos los ejercicios a la superserie antes de fijar las series; al definir el valor en el primero se propagará automáticamente a todo el circuito.
            </span>
          </div>
        </div>
      )}

      {/* Parámetros de entrenamiento: 2 columnas, 3 desde 768 y 6 desde 1024 */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Field label="Series:" error={errorDe(claveSeries)}>
          {(control) => (
            <NumberField
              invalid={Boolean(errorDe(claveSeries))}
              control={
                <DraftNumberInput
                  min="1"
                  max="20"
                  step="1"
                  value={ej.series}
                  onValue={(n) => handleUpdateSeries(ej.id, n)}
                  data-testid="exercise-series-input"
                  {...propsCampo(claveSeries)}
                  {...control}
                />
              }
            />
          )}
        </Field>

        <div className="space-y-1">
          <Field
            label={ej.tipo_medicion === "TIEMPO" ? "Tiempo (s):" : "Reps:"}
            error={errorDe(claveReps)}
            labelAccessory={
              <StudioTabs
                plano
                size="sm"
                value={ej.tipo_medicion === "TIEMPO" ? "TIEMPO" : "REPS"}
                onChange={(tipo) => handleUpdateMedicion(ej.id, tipo)}
                aria-label="Unidad de medición"
                options={[
                  { value: "REPS", label: "Reps", testId: `medicion-reps-${ej.id}` },
                  { value: "TIEMPO", label: "Tiempo", testId: `medicion-tiempo-${ej.id}` },
                ]}
              />
            }
          >
            {(control) =>
              ej.tipo_medicion === "TIEMPO" ? (
                <NumberField
                  invalid={Boolean(errorDe(claveReps))}
                  control={
                    <RangoSegundosInput
                      value={leerRangoSegundos(ej.repeticiones)}
                      onValue={({ min }, texto) =>
                        handleUpdateCampos(ej.id, {
                          tiempo_objetivo_segundos: Number.isInteger(min) ? min : null,
                          repeticiones: texto,
                        })
                      }
                      data-testid="exercise-time-input"
                      placeholder="30 · 30/45"
                      {...propsCampo(claveReps)}
                      {...control}
                    />
                  }
                />
              ) : (
                <Input
                  type="text"
                  className="s-t-num"
                  value={ej.repeticiones}
                  readOnly={ej.tipo_serie === "DROPSET"}
                  onChange={(e) => handleUpdateReps(ej.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === " " && ej.tipo_serie !== "DROPSET") {
                      e.preventDefault();
                    }
                  }}
                  placeholder="10 · 10-8-6 · 8/12"
                  maxLength={20}
                  pattern="^\d{1,3}(-\d{1,3})*$|^\d{1,2}x\d{1,3}$|^\d{1,3}\/\d{1,3}$|^AL FALLO$|^al fallo$"
                  data-testid="exercise-reps-input"
                  {...propsCampo(claveReps)}
                  {...control}
                />
              )
            }
          </Field>
          {!errorDe(claveReps) && pistaReps && (
            <p className="s-t-sec text-subtle-foreground" data-testid="exercise-reps-range-hint">
              {pistaReps}
            </p>
          )}
        </div>

        <div className="space-y-1">
        <Field
          label={esSuperserie && esUltimoDeSuperserie ? "Descanso de ronda (s):" : "Descanso (s):"}
          error={errorDe(claveDescanso)}
          labelAccessory={
            esIntermedioSuperserie ? (
              <span className="s-t-sec text-subtle-foreground" data-testid="superserie-descanso-inmediato">
                0s (inmediato: superserie)
              </span>
            ) : ej.tipo_serie === "DROPSET" ? (
              <span className="s-t-sec text-subtle-foreground">0s (bloqueado)</span>
            ) : undefined
          }
        >
          {(control) => (
            <NumberField
              disabled={isRestDisabled}
              invalid={Boolean(errorDe(claveDescanso))}
              control={
                <RangoSegundosInput
                  disabled={isRestDisabled}
                  value={isRestDisabled ? { min: 0, max: null } : descansoLeido}
                  onValue={({ min, max }) =>
                    handleUpdateCampos(ej.id, { descanso_segundos: min, descanso_max_segundos: max })
                  }
                  placeholder="90 · 60/90"
                  data-testid="exercise-rest-input"
                  {...propsCampo(claveDescanso)}
                  {...control}
                />
              }
            />
          )}
        </Field>
        {!errorDe(claveDescanso) && pistaDescanso && (
          <p className="s-t-sec text-subtle-foreground" data-testid="exercise-rest-range-hint">
            {pistaDescanso}
          </p>
        )}
        </div>

        <Field label="RPE objetivo" error={errorDe(claveRpe)}>
          <Input
            type="text"
            className="s-t-num"
            value={ej.rpe_objetivo === null ? "" : String(ej.rpe_objetivo)}
            onChange={(e) => {
              const raw = e.target.value;
              handleUpdateExercise(ej.id, "rpe_objetivo", raw === "" ? null : raw);
            }}
            onKeyDown={(e) => {
              if (e.key === " ") {
                e.preventDefault();
              }
            }}
            placeholder="8 · 6-7-8-9"
            maxLength={30}
            data-testid="exercise-rpe-input"
            {...propsCampo(claveRpe)}
          />
        </Field>

        <Field
          label="Tempo"
          labelAccessory={
            <Switch
              label="On"
              checked={ej.tempo_activo}
              onChange={(e) => handleUpdateExercise(ej.id, "tempo_activo", e.target.checked)}
              data-testid={`tempo-active-checkbox-${ej.id}`}
              aria-label={`Activar tempo para ${ej.nombre}`}
            />
          }
        >
          <Input
            type="text"
            className="s-t-num"
            placeholder="0"
            value={ej.tempo}
            disabled={!ej.tempo_activo}
            onChange={(e) => handleUpdateExercise(ej.id, "tempo", e.target.value)}
            data-testid={`tempo-input-${ej.id}`}
          />
        </Field>

        <div className="flex flex-col justify-end gap-2">
          <StudioButton
            plano
            variant={isSuperset ? "default" : "outline"}
            block
            aria-pressed={isSuperset}
            onClick={() => handleToggleSuperset(ej.id)}
            data-testid={`superserie-toggle-${ej.id}`}
          >
            {openCircuit !== null && openCircuit === ej.grupo_superserie ? (
              "Cerrar circuito"
            ) : isSuperset ? (
              <>
                <Check className="s-ic s-ic-16" aria-hidden="true" />
                Superserie A
              </>
            ) : (
              <>
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
                Superserie
              </>
            )}
          </StudioButton>
          {openCircuit === null && otros.length > 0 && (
            <Select
              size="sm"
              aria-label="Mover a otra superserie"
              value=""
              onChange={(ev) => handleMoveToGroup(ej.id, ev.target.value)}
              placeholder="Mover a…"
              options={otros.map((g) => ({ value: String(g), label: `Superserie A${numerosSuperserie.get(g) ?? g}` }))}
            />
          )}
          <div className="flex flex-wrap gap-2">
            {(["WARMUP", "DROPSET"] as const).map((tipo) => {
              const isWarmup = tipo === "WARMUP";
              const isSelected = ej.tipo_serie === tipo;
              const ficha = (
                <ChipButton
                  pressed={isSelected}
                  tone={isSelected ? (tipo === "DROPSET" ? "error" : "warning") : undefined}
                  onClick={() => handleToggleTipoSerie(ej.id, tipo)}
                  aria-label={isWarmup ? `Warmup: ${ayudaWarmup}` : "Dropset"}
                  data-testid={`btn-tipo-serie-${tipo.toLowerCase()}-${ej.id}`}
                  className="min-w-0 flex-1 justify-center"
                >
                  {tipo === "DROPSET" ? "Dropset" : "Warmup"}
                </ChipButton>
              );
              return isWarmup ? (
                <Ayuda key={tipo} texto={ayudaWarmup}>
                  {ficha}
                </Ayuda>
              ) : (
                <React.Fragment key={tipo}>{ficha}</React.Fragment>
              );
            })}
          </div>
        </div>
      </div>

      {/* Fila inferior: notas del coach, tempo y RPE obligatorio */}
      <div className="flex flex-col gap-3 border-t border-border pt-3 md:flex-row md:items-center">
        <div className="w-full md:flex-1">
          <Input
            type="text"
            placeholder="Notas técnicas para el alumno…"
            aria-label={`Notas de ${ej.nombre}`}
            value={ej.notas}
            onChange={(e) => handleUpdateExercise(ej.id, "notas", e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Checkbox
            label="Activar tempo"
            checked={ej.tempo_activo}
            onChange={(e) => handleUpdateExercise(ej.id, "tempo_activo", e.target.checked)}
            data-testid={`tempo-toggle-${ej.id}`}
          />
          <Checkbox
            label="RPE obligatorio"
            checked={ej.force_rpe_required}
            onChange={(e) => handleUpdateExercise(ej.id, "force_rpe_required", e.target.checked)}
            data-testid={`force-rpe-checkbox-${ej.id}`}
          />
        </div>
      </div>
    </Card>
  );
}
