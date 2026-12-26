import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { AlertCircle, AlertTriangle } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { sumarUnDiaIso } from "@/components/coach/cobros/fecha-vigencia";
import { AvisoImpactoPrecio, rechazaPrecioCero, useImpactoPrecioPlan } from "@/components/coach/cobros/impacto-precio-plan";
import type { DuracionPlan, FormularioPlan } from "@/components/coach/cobros/use-formulario-plan";
import { StudioButton } from "@/components/coach/glass";
import { fechaCorta } from "@/lib/fechas-ar";
import type { ActividadPlanOpcion } from "@/lib/planes";
import { AVISO_VIGENCIA_FUTURA } from "@/lib/planes-formato";

export interface PlanFormDialogProps {
  formulario: FormularioPlan;
  hoyIso: string;
}

/** Crear o modificar un plan de membresía. El estado vive en `useFormularioPlan`. */
export function PlanFormDialog({ formulario, hoyIso }: PlanFormDialogProps): React.JSX.Element {
  const {
    abierto,
    planEnEdicion,
    valores,
    error,
    guardando,
    cambiarAbierto,
    cambiar,
    cambiarActividad,
    cambiarFechaVigencia,
    guardar,
  } = formulario;
  const impacto = useImpactoPrecioPlan(planEnEdicion, valores.precio, valores.fechaVigencia, abierto);
  const faltaImpacto =
    impacto.tipo === "cargando" || impacto.tipo === "error" || rechazaPrecioCero(impacto, valores.precio);
  const fechaMinimaManana = React.useMemo(() => sumarUnDiaIso(hoyIso), [hoyIso]);

  return (
    <Dialog open={abierto} onOpenChange={cambiarAbierto} busy={guardando}>
      <DialogContent
        forceMount
        layout="sections"
        size="md"
        fullOnMobile
        aria-labelledby="plan-form-titulo"
        data-testid="plan-form-dialog"
      >
        <DialogHeader>
          <DialogTitle id="plan-form-titulo">
            {planEnEdicion ? `Modificar plan: ${planEnEdicion.nombre}` : "Crear plan de membresía"}
          </DialogTitle>
        </DialogHeader>

        <DialogForm onSubmit={(e) => (faltaImpacto ? e.preventDefault() : void guardar(e))}>
          <DialogBody className="space-y-4">
            {/* Cartel de aviso de vigencia futura */}
            <Alert
              variant="warning"
              role="note"
              icon={<AlertTriangle className="s-ic s-ic-16" />}
              data-testid="aviso-vigencia-futura"
            >
              <p className="s-aviso__titulo">Regla de vigencia futura</p>
              <p className="s-aviso__desc">
                {AVISO_VIGENCIA_FUTURA}
              </p>
            </Alert>

            {/* Nombre */}
            <Field label="Nombre del plan">
              <Input
                type="text"
                required
                value={valores.nombre}
                onChange={(e) => cambiar({ nombre: e.target.value })}
                placeholder="Ej.: Funcional Trimestral, Boxeo 3x, Rutinas Anual"
                data-testid="input-plan-nombre"
              />
            </Field>

            {/* Actividad / Disciplina */}
            <Field label="Actividad / Disciplina">
              <Select
                value={valores.actividad}
                onChange={(e) => cambiarActividad(e.target.value as ActividadPlanOpcion)}
                data-testid="select-plan-actividad"
                options={[
                  { value: "FUNCIONAL", label: "Funcional" },
                  { value: "BOXEO", label: "Boxeo" },
                  { value: "RUTINAS", label: "Rutina online (Asesoría)" },
                  { value: "FUNCIONAL_BOXEO", label: "Funcional + Boxeo (Pase libre 2 actividades)" },
                ]}
              />
            </Field>

            {/* Duración (Mensual, Trimestral, Semestral, Anual) */}
            <Field label="Duración del plan">
              <Select
                value={String(valores.duracion)}
                onChange={(e) => cambiar({ duracion: Number(e.target.value) as DuracionPlan })}
                data-testid="select-plan-duracion"
                options={[
                  { value: "1", label: "Mensual (1 mes)" },
                  { value: "3", label: "Trimestral (3 meses)" },
                  { value: "6", label: "Semestral (6 meses)" },
                  { value: "12", label: "Anual (12 meses)" },
                ]}
              />
            </Field>

            {/* Límite semanal de clases */}
            {valores.actividad === "RUTINAS" ? (
              <div className="s-field" data-testid="limite-semanal-no-aplica">
                <span className="s-field__rotulo">Límite semanal de clases</span>
                <div className="s-bloque flex items-center justify-between gap-2">
                  <span className="s-t-body text-muted-foreground">No aplica (Rutina online / Asesoría)</span>
                  <Badge variant="neutral">Solo online</Badge>
                </div>
              </div>
            ) : (
              <Field label="Límite semanal de clases">
                <Select
                  value={valores.limiteSemanal === null ? "LIBRE" : String(valores.limiteSemanal)}
                  onChange={(e) => cambiar({ limiteSemanal: e.target.value === "LIBRE" ? null : Number(e.target.value) })}
                  data-testid="select-plan-limite"
                  options={[
                    { value: "LIBRE", label: "Pase libre (sin límite semanal)" },
                    { value: "1", label: "1 vez por semana" },
                    { value: "2", label: "2 veces por semana" },
                    { value: "3", label: "3 veces por semana" },
                    { value: "4", label: "4 veces por semana" },
                    { value: "5", label: "5 veces por semana" },
                  ]}
                />
              </Field>
            )}

            {/* Precio */}
            <Field
              label="Precio de lista ($)"
              help="Permite $0 para planes corporativos CORPO, becas o convenios."
            >
              <Input
                type="number"
                variant="numeric"
                required
                min="0"
                step="any"
                value={valores.precio}
                onChange={(e) => cambiar({ precio: Number(e.target.value) })}
                data-testid="input-plan-precio"
              />
            </Field>

            {/* Notas / Observaciones opcionales */}
            <Field label="Notas / Observaciones (opcional)">
              <Textarea
                rows={2}
                value={valores.notas}
                onChange={(e) => cambiar({ notas: e.target.value })}
                placeholder="Ej.: Convenio empresa Tech Corp, beca deportiva, acuerdo $0"
                data-testid="input-plan-notas"
              />
            </Field>

            {/* Fecha de vigencia futura */}
            <Field
              label="Vigente desde"
              help={`Solo se aceptan fechas posteriores a hoy (mínimo: ${fechaCorta(fechaMinimaManana)}).`}
            >
              <Input
                type="date"
                required
                min={fechaMinimaManana}
                value={valores.fechaVigencia}
                onChange={(e) => cambiarFechaVigencia(e.target.value)}
                data-testid="input-plan-fecha-vigencia"
              />
            </Field>

            <AvisoImpactoPrecio estado={impacto} precio={valores.precio} desde={valores.fechaVigencia} />

            {error && (
              <Alert
                variant="destructive"
                icon={<AlertCircle className="s-ic s-ic-16" />}
                data-testid="error-plan-fecha-vigencia"
              >
                {error}
              </Alert>
            )}
          </DialogBody>

          <DialogFooter>
            <StudioButton
              type="button"
              variant="outline"
              disabled={guardando}
              onClick={() => cambiarAbierto(false)}
              data-testid="btn-cancelar-plan"
            >
              Cancelar
            </StudioButton>
            <StudioButton type="submit" loading={guardando} disabled={faltaImpacto} data-testid="btn-guardar-plan">
              {guardando ? "Guardando…" : "Guardar plan"}
            </StudioButton>
          </DialogFooter>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
}
