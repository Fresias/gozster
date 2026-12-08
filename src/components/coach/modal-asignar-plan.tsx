import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChipButton } from "@/components/ui/chip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { AlertCircle } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { OptionCard, OptionCardGroup } from "@/components/ui/option-card";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { type PlanMembresiaConVigencia } from "@/lib/planes";
import type { ActividadAlumno } from "@/types/database.types";

export const ACTIVIDAD_DIRECTA_ID = "__actividad_directa__";

export interface ModalAsignarPlanProps {
  abierto: boolean;
  onCerrar: () => void;
  alumnoId: string;
  alumnoNombre: string;
  planesDisponibles: PlanMembresiaConVigencia[];
  tienePlanesActivos?: boolean;
  onConfirmar: (params: {
    alumnoId: string;
    planId: string;
    actividad?: ActividadAlumno | null;
    esAdicional: boolean;
    monto: number;
    pagado: boolean;
    medioPago: "TRANSFERENCIA" | "EFECTIVO";
    concepto?: string;
    notas?: string;
  }) => Promise<void> | void;
}

export function ModalAsignarPlan({
  abierto,
  onCerrar,
  alumnoId,
  alumnoNombre,
  planesDisponibles,
  tienePlanesActivos = false,
  onConfirmar,
}: ModalAsignarPlanProps) {
  const planesActivos = React.useMemo(
    () => planesDisponibles.filter((p) => p.activo !== false),
    [planesDisponibles],
  );

  const [planSeleccionadoId, setPlanSeleccionadoId] = React.useState<string>(
    planesActivos[0]?.id ?? ACTIVIDAD_DIRECTA_ID,
  );
  const [actividadDirecta, setActividadDirecta] = React.useState<ActividadAlumno>("BOXEO");
  const [esAdicional, setEsAdicional] = React.useState<boolean>(true);
  const [montoEditable, setMontoEditable] = React.useState<string>(
    planesActivos[0]?.precio != null ? String(planesActivos[0].precio) : "",
  );
  const [montoEditadoManual, setMontoEditadoManual] = React.useState(false);
  const [pagado, setPagado] = React.useState<boolean>(false);
  const [medioPago, setMedioPago] = React.useState<"TRANSFERENCIA" | "EFECTIVO">("TRANSFERENCIA");
  const [notas, setNotas] = React.useState<string>("");
  const [guardando, setGuardando] = React.useState(false);
  const submittingRef = React.useRef(false);
  const [error, setError] = React.useState<string | null>(null);

  const planSeleccionado = React.useMemo(
    () =>
      planSeleccionadoId === ACTIVIDAD_DIRECTA_ID
        ? undefined
        : planesActivos.find((p) => p.id === planSeleccionadoId) ?? planesActivos[0],
    [planesActivos, planSeleccionadoId],
  );

  const precioEstandar = React.useMemo<number | null>(() => {
    if (planSeleccionado && planSeleccionadoId !== ACTIVIDAD_DIRECTA_ID) {
      return planSeleccionado.precio;
    }
    const planPorAct = planesActivos.find((p) => p.actividad_tipo === actividadDirecta);
    return planPorAct ? planPorAct.precio : null;
  }, [planSeleccionado, planSeleccionadoId, planesActivos, actividadDirecta]);

  // Al abrir, reinicia el formulario (la ventana la maneja `Dialog`).
  React.useEffect(() => {
    if (abierto) {
      if (
        planesActivos.length > 0 &&
        planSeleccionadoId !== ACTIVIDAD_DIRECTA_ID &&
        (!planSeleccionadoId || !planesActivos.some((p) => p.id === planSeleccionadoId))
      ) {
        setPlanSeleccionadoId(planesActivos[0]!.id);
      } else if (planesActivos.length === 0 && planSeleccionadoId !== ACTIVIDAD_DIRECTA_ID) {
        setPlanSeleccionadoId(ACTIVIDAD_DIRECTA_ID);
      }
      setMontoEditadoManual(false);
      setPagado(false);
      setMedioPago("TRANSFERENCIA");
      setError(null);
    }
  }, [abierto, planesActivos, planSeleccionadoId]);

  React.useEffect(() => {
    if (abierto && !montoEditadoManual) {
      setMontoEditable(precioEstandar !== null ? String(precioEstandar) : "");
    }
  }, [abierto, precioEstandar, montoEditadoManual]);

  const handleSeleccionPlan = (nextId: string) => {
    setPlanSeleccionadoId(nextId);
    setMontoEditadoManual(false);
    if (nextId !== ACTIVIDAD_DIRECTA_ID) {
      const elegido = planesActivos.find((p) => p.id === nextId);
      setMontoEditable(elegido ? String(elegido.precio) : "");
    } else {
      const planPorAct = planesActivos.find((p) => p.actividad_tipo === actividadDirecta);
      setMontoEditable(planPorAct ? String(planPorAct.precio) : "");
    }
  };

  const handleSeleccionActividadDirecta = (act: ActividadAlumno) => {
    setActividadDirecta(act);
    setMontoEditadoManual(false);
    const planPorAct = planesActivos.find((p) => p.actividad_tipo === act);
    setMontoEditable(planPorAct ? String(planPorAct.precio) : "");
  };

  const montoValido =
    montoEditable.trim() !== "" &&
    !Number.isNaN(Number(montoEditable)) &&
    Number(montoEditable) >= 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardando || submittingRef.current) return;
    const esDirecta = planSeleccionadoId === ACTIVIDAD_DIRECTA_ID || !planSeleccionado;
    if (!esDirecta && !planSeleccionadoId) {
      setError("Por favor, seleccioná un plan o actividad.");
      return;
    }

    if (!montoValido) {
      setError("Ingresá un monto válido mayor o igual a $0.");
      return;
    }
    const montoNum = Number(montoEditable);

    const actividadParam: ActividadAlumno | null = esDirecta
      ? actividadDirecta
      : planSeleccionado?.actividad_tipo && planSeleccionado.actividad_tipo !== "FUNCIONAL_BOXEO"
      ? (planSeleccionado.actividad_tipo as ActividadAlumno)
      : null;

    const etiquetaAct =
      actividadDirecta === "BOXEO"
        ? "Boxeo"
        : actividadDirecta === "FUNCIONAL"
        ? "Funcional"
        : "Rutinas Online";
    const concepto = esDirecta
      ? esAdicional
        ? `${etiquetaAct} (adicional)`
        : etiquetaAct
      : planSeleccionado?.nombre;

    submittingRef.current = true;
    try {
      setGuardando(true);
      setError(null);
      await onConfirmar({
        alumnoId,
        planId: esDirecta ? "" : planSeleccionadoId,
        actividad: actividadParam,
        esAdicional,
        monto: montoNum,
        pagado,
        medioPago,
        concepto,
        notas: notas.trim() || undefined,
      });
      onCerrar();
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError("Error al asignar el plan.");
      }
    } finally {
      submittingRef.current = false;
      setGuardando(false);
    }
  };

  const esActividadDirecta = planSeleccionadoId === ACTIVIDAD_DIRECTA_ID || !planSeleccionado;

  const etiquetaActividadPlan = (act: string | null | undefined) =>
    act === "RUTINAS"
      ? "Rutinas Online (Asesoría)"
      : act === "FUNCIONAL_BOXEO"
      ? "Pase Libre (Funcional + Boxeo)"
      : act ?? "General";

  return (
    <Dialog open={abierto} onOpenChange={(siguiente) => !siguiente && onCerrar()}>
      <DialogContent
        layout="sections"
        size="md"
        fullOnMobile
        data-testid="modal-asignar-plan"
        aria-labelledby="modal-asignar-plan-titulo"
        closeLabel="Cerrar modal"
      >
        <DialogHeader>
          <DialogTitle id="modal-asignar-plan-titulo">Asignar Plan o Actividad</DialogTitle>
          <DialogDescription className="s-t-sec">
            Alumno: <strong className="s-t-strong text-foreground">{alumnoNombre}</strong>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="contents">
          <DialogBody className="space-y-4">
            {/* Selector de Plan o Actividad adicional */}
            <Field label="Seleccionar Plan o Actividad">
              <Select
                value={planSeleccionadoId}
                onChange={(e) => handleSeleccionPlan(e.target.value)}
                data-testid="select-plan-asignar"
                required
                options={[
                  ...planesActivos.map((plan) => ({
                    value: plan.id,
                    label: `${plan.nombre} — ${
                      plan.precio === 0 ? "CORPO $0" : `$${plan.precio.toLocaleString("es-AR")}`
                    } (${plan.actividad_tipo ?? "General"})`,
                  })),
                  {
                    value: ACTIVIDAD_DIRECTA_ID,
                    label: "+ Actividad puntual / adicional (Boxeo, Funcional o Rutina)",
                  },
                ]}
              />
            </Field>

            {esActividadDirecta && (
              <div className="s-field" data-testid="selector-actividad-directa">
                <span className="s-field__rotulo" id="modal-asignar-plan-actividad">
                  Actividad
                </span>
                <Segmented<ActividadAlumno>
                  aria-label="Actividad"
                  value={actividadDirecta}
                  onChange={handleSeleccionActividadDirecta}
                  options={(["BOXEO", "FUNCIONAL", "RUTINAS"] as ActividadAlumno[]).map((act) => ({
                    value: act,
                    label: act === "BOXEO" ? "Boxeo" : act === "FUNCIONAL" ? "Funcional" : "Rutinas",
                    testId: `btn-actividad-directa-${act}`,
                  }))}
                />
              </div>
            )}

            {/* Detalle visual del plan seleccionado */}
            {planSeleccionado && !esActividadDirecta && (
              <div className="s-bloque space-y-2" data-testid="preview-plan-seleccionado">
                <div className="flex items-center justify-between gap-2">
                  <span className="s-t-strong text-foreground">{planSeleccionado.nombre}</span>
                  <Badge variant={planSeleccionado.precio === 0 ? "default" : "outline"}>
                    {planSeleccionado.precio === 0
                      ? "Convenio $0"
                      : `$${planSeleccionado.precio.toLocaleString("es-AR")}/mes`}
                  </Badge>
                </div>
                <dl className="grid grid-cols-2 gap-2">
                  <div>
                    <dt className="s-t-sec text-muted-foreground">Actividad:</dt>
                    <dd className="s-t-body text-foreground">
                      {etiquetaActividadPlan(planSeleccionado.actividad_tipo)}
                    </dd>
                  </div>
                  <div>
                    <dt className="s-t-sec text-muted-foreground">Límite semanal:</dt>
                    <dd className="s-t-body text-foreground">
                      {planSeleccionado.actividad_tipo === "RUTINAS"
                        ? "No aplica (Online)"
                        : planSeleccionado.limite_semanal
                        ? `${planSeleccionado.limite_semanal} clases/sem`
                        : "Pase Libre"}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {/* Precio editable + Estado de cobro (Pendiente vs Pagó) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field
                label="Monto a cobrar ($)"
                help={
                  precioEstandar !== null
                    ? `(estándar: $${precioEstandar.toLocaleString("es-AR")})`
                    : undefined
                }
              >
                <Input
                  type="number"
                  variant="numeric"
                  min={0}
                  step="100"
                  value={montoEditable}
                  onChange={(e) => {
                    setMontoEditadoManual(true);
                    setMontoEditable(e.target.value);
                  }}
                  placeholder="Ingresá un monto"
                  data-testid="input-asignar-monto"
                  required
                />
              </Field>

              <div className="s-field">
                <span className="s-field__rotulo">Estado del cobro</span>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Estado del cobro">
                  <ChipButton
                    onClick={() => setPagado(false)}
                    data-testid="toggle-asignar-pendiente"
                    pressed={!pagado}
                  >
                    Pendiente de cobro
                  </ChipButton>
                  <ChipButton
                    onClick={() => setPagado(true)}
                    data-testid="toggle-asignar-pago"
                    pressed={pagado}
                  >
                    Pagó
                  </ChipButton>
                </div>
              </div>
            </div>

            {pagado && (
              <Field label="Medio de pago">
                <Select
                  value={medioPago}
                  onChange={(e) => setMedioPago(e.target.value as "TRANSFERENCIA" | "EFECTIVO")}
                  data-testid="select-asignar-medio-pago"
                  options={[
                    { value: "TRANSFERENCIA", label: "Transferencia" },
                    { value: "EFECTIVO", label: "Efectivo" },
                  ]}
                />
              </Field>
            )}

            {/* Modo de asignación (Multiactividad vs Reemplazo) */}
            {tienePlanesActivos && (
              <div className="space-y-2" data-testid="seccion-modo-asignacion">
                <span className="s-t-label text-muted-foreground block" id="modal-asignar-plan-modo">
                  Tipo de Asignación (Multiactividad)
                </span>
                <OptionCardGroup aria-labelledby="modal-asignar-plan-modo">
                  <OptionCard
                    name="modo-asignacion"
                    checked={esAdicional}
                    onChange={() => setEsAdicional(true)}
                    data-testid="radio-plan-adicional"
                    title="Vincular como plan adicional (Multiactividad)"
                    description="Mantiene activos sus planes actuales y suma este cobro adicional (ej. sumar Boxeo a Funcional)."
                  />
                  <OptionCard
                    name="modo-asignacion"
                    checked={!esAdicional}
                    onChange={() => setEsAdicional(false)}
                    data-testid="radio-plan-reemplazar"
                    title="Reemplazar plan principal existente"
                    description="Actualiza la membresía principal del atleta hacia el nuevo plan seleccionado."
                  />
                </OptionCardGroup>
              </div>
            )}

            {/* Notas / Observaciones opcionales */}
            <Field label="Notas / Observaciones de la Asignación">
              <Input
                type="text"
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                placeholder="Ej: Mitad de mes, diferencia por sumar Boxeo, convenio $0"
                data-testid="input-asignar-notas"
              />
            </Field>

            {error && (
              <Alert
                variant="destructive"
                role="alert"
                icon={<AlertCircle className="s-ic s-ic-16" />}
                data-testid="error-asignar-plan"
              >
                {error}
              </Alert>
            )}
          </DialogBody>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onCerrar}
              disabled={guardando}
              data-testid="btn-cancelar-asignar-plan"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              loading={guardando}
              disabled={guardando || !montoValido}
              data-testid="btn-confirmar-asignar-plan"
            >
              {guardando ? "Vinculando..." : esAdicional ? "Vincular Plan Adicional" : "Guardar Cambio de Plan"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
