"use client";

import { AlertCircle } from "@/components/ui/icons";
import { Alert } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipButton } from "@/components/ui/chip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogForm,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StudioButton, VidrioAlAbrir } from "@/components/coach/glass";
import { ConfirmarDescarte } from "@/components/coach/confirmaciones";
import type { ActividadClase } from "@/types/database.types";
import { diaIsoDeFecha } from "./fechas-agenda";
import type { CrearClase } from "./use-crear-clase";
import { useSalidaCrearClase } from "./use-salida-crear-clase";

const DIAS_RECURRENCIA = [
  { iso: 1, label: "Lun" },
  { iso: 2, label: "Mar" },
  { iso: 3, label: "Mié" },
  { iso: 4, label: "Jue" },
  { iso: 5, label: "Vie" },
  { iso: 6, label: "Sáb" },
  { iso: 7, label: "Dom" },
] as const;

/** Diálogo «Crear nueva clase» (montado siempre; el vidrio de adentro recién al abrirlo). */
export function DialogoCrearClase({ form }: { form: CrearClase }) {
  const salida = useSalidaCrearClase(form);
  const {
    crearAbierto,
    crearActividad,
    setCrearActividad,
    crearFecha,
    setCrearFecha,
    crearHora,
    setCrearHora,
    crearDuracion,
    setCrearDuracion,
    crearCapacidad,
    setCrearCapacidad,
    crearSinLimite,
    setCrearSinLimite,
    crearRecurrencia,
    setCrearRecurrencia,
    crearDiasSemana,
    setCrearDiasSemana,
    crearFinModo,
    setCrearFinModo,
    crearSemanas,
    setCrearSemanas,
    crearFechaFin,
    setCrearFechaFin,
    creandoClase,
    crearErrorLocal,
    handleCrearClase,
  } = form;

  return (
    <>
    <Dialog open={crearAbierto} onOpenChange={(abierto) => !abierto && salida.pedirCerrar()} busy={creandoClase}>
      <DialogContent
        forceMount
        layout="sections"
        fullOnMobile
        aria-labelledby="crear-clase-titulo"
        data-testid="create-class-dialog"
      >
      <VidrioAlAbrir abierto={crearAbierto}>
      <DialogForm onSubmit={handleCrearClase}>
        <DialogHeader>
          <DialogTitle id="crear-clase-titulo">Crear nueva clase</DialogTitle>
        </DialogHeader>

        <DialogBody>
          {crearErrorLocal && (
            <Alert
              variant="destructive"
              icon={<AlertCircle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
              data-testid="create-class-error"
            >
              {crearErrorLocal}
            </Alert>
          )}

          <Field label="Actividad">
            <Select
              id="crear-actividad"
              value={crearActividad}
              onChange={(e) => setCrearActividad(e.target.value as ActividadClase)}
              data-testid="create-class-activity"
            >
              <option value="FUNCIONAL">Funcional</option>
              <option value="BOXEO">Boxeo</option>
            </Select>
          </Field>

          <div className="s-form s-form--2">
            <Field label={crearRecurrencia === "SEMANAL" ? "Fecha de inicio" : "Fecha"}>
              <Input
                id="crear-fecha"
                type="date"
                value={crearFecha}
                onChange={(e) => {
                  const val = e.target.value;
                  setCrearFecha(val);
                  if (crearRecurrencia === "SEMANAL" && crearDiasSemana.length === 0) {
                    setCrearDiasSemana([diaIsoDeFecha(val)]);
                  }
                }}
                data-testid="create-class-date"
                required
              />
            </Field>
            <Field label="Hora de inicio">
              <Input
                id="crear-hora"
                type="time"
                value={crearHora}
                onChange={(e) => setCrearHora(e.target.value)}
                data-testid="create-class-time"
                required
              />
            </Field>
          </div>

          {/* Repetición estilo Google Calendar */}
          <div className="s-bloque--borde space-y-3 rounded-lg border border-border p-4">
            <Field label="Repetición">
              <Select
                id="crear-recurrencia"
                value={crearRecurrencia}
                onChange={(e) => {
                  const next = e.target.value as "UNICA" | "SEMANAL";
                  setCrearRecurrencia(next);
                  if (next === "SEMANAL" && crearDiasSemana.length === 0) {
                    setCrearDiasSemana([diaIsoDeFecha(crearFecha)]);
                  }
                }}
                data-testid="create-class-recurrence"
              >
                <option value="UNICA">No se repite (única)</option>
                <option value="SEMANAL">Semanalmente</option>
              </Select>
            </Field>

            {crearRecurrencia === "SEMANAL" && (
              <div className="space-y-3" data-testid="create-recurrence-options">
                <div role="group" aria-labelledby="crear-dias-rotulo" className="s-field">
                  <span id="crear-dias-rotulo" className="s-field__rotulo">
                    Se repite los días
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {DIAS_RECURRENCIA.map((d) => {
                      const activo = crearDiasSemana.includes(d.iso);
                      return (
                        <ChipButton
                          key={d.iso}
                          pressed={activo}
                          onClick={() => {
                            setCrearDiasSemana((prev) => {
                              if (prev.includes(d.iso)) {
                                return prev.length > 1 ? prev.filter((x) => x !== d.iso) : prev;
                              }
                              return [...prev, d.iso].sort((a, b) => a - b);
                            });
                          }}
                          data-testid={`create-recurrence-day-${d.iso}`}
                        >
                          {d.label}
                        </ChipButton>
                      );
                    })}
                  </div>
                </div>

                <div className="s-form s-form--2 items-end">
                  <Field label="Finaliza">
                    <Select
                      id="crear-fin-modo"
                      value={crearFinModo}
                      onChange={(e) => setCrearFinModo(e.target.value as "semanas" | "fecha")}
                      data-testid="create-recurrence-end-mode"
                    >
                      <option value="semanas">Cantidad de semanas</option>
                      <option value="fecha">En fecha</option>
                    </Select>
                  </Field>

                  {crearFinModo === "semanas" ? (
                    <Field label="Semanas (máx. 12)">
                      <Input
                        id="crear-semanas"
                        type="number"
                        variant="numeric"
                        min={1}
                        max={12}
                        value={crearSemanas}
                        onChange={(e) =>
                          setCrearSemanas(Math.max(1, Math.min(12, Number(e.target.value) || 1)))
                        }
                        data-testid="create-recurrence-weeks"
                        required
                      />
                    </Field>
                  ) : (
                    <Field label="Fecha de fin">
                      <Input
                        id="crear-fecha-fin"
                        type="date"
                        min={crearFecha}
                        value={crearFechaFin}
                        onChange={(e) => setCrearFechaFin(e.target.value)}
                        data-testid="create-recurrence-end-date"
                        required
                      />
                    </Field>
                  )}
                </div>
              </div>
            )}
          </div>

          <Field label="Duración">
            <Select
              id="crear-duracion"
              value={crearDuracion}
              onChange={(e) => setCrearDuracion(Number(e.target.value))}
              data-testid="create-class-duration"
            >
              <option value={45}>45 minutos</option>
              <option value={60}>60 minutos (estándar)</option>
              <option value={90}>90 minutos</option>
            </Select>
          </Field>

          <Field
            label="Cupo flexible"
            htmlFor="crear-capacidad"
            labelAccessory={
              <Checkbox
                label="Sin límite"
                checked={crearSinLimite}
                onChange={(e) => {
                  const sinLimite = e.target.checked;
                  setCrearSinLimite(sinLimite);
                  if (!sinLimite && !crearCapacidad) {
                    setCrearCapacidad(6);
                  }
                }}
                data-testid="create-class-unlimited-checkbox"
              />
            }
          >
            {(control) =>
              !crearSinLimite ? (
                <Input
                  {...control}
                  type="number"
                  variant="numeric"
                  min="1"
                  max="50"
                  value={crearCapacidad ?? 6}
                  onChange={(e) => setCrearCapacidad(Number(e.target.value))}
                  data-testid="create-class-capacity"
                  required
                />
              ) : null
            }
          </Field>
        </DialogBody>

        <DialogFooter>
          <StudioButton
            type="button"
            variant="outline"
            onClick={salida.pedirCerrar}
            disabled={creandoClase}
          >
            Cancelar
          </StudioButton>
          <StudioButton type="submit" loading={creandoClase} data-testid="create-class-submit">
            {creandoClase
              ? "Guardando…"
              : crearRecurrencia === "SEMANAL"
                ? "Crear clases"
                : "Crear clase"}
          </StudioButton>
        </DialogFooter>
      </DialogForm>
      </VidrioAlAbrir>
      </DialogContent>
    </Dialog>
    <ConfirmarDescarte
      open={salida.preguntando}
      onSeguir={salida.seguirEditando}
      onDescartar={salida.descartar}
      data-testid="create-class-discard-dialog"
    />
    </>
  );
}
