import { StudioButton } from "@/components/coach/glass";
import type { StudentDetailProps } from "@/components/coach/student-detail";
import { getContratacionBadge, getCuentaBadge, getPlanBadge } from "@/components/coach/student-detail/insignias-ficha";
import type { FichaFinanzas } from "@/components/coach/student-detail/use-ficha-finanzas";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { FileText, Plus } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { fechaCorta } from "@/lib/fechas-ar";
import { formatearDinero } from "@/lib/formato";
import type { MedioPago } from "@/types/database.types";

interface ContratacionPanelProps
  extends Pick<StudentDetailProps, "rutinaActiva" | "onRegistrarRenovacion" | "onExtenderExcepcional"> {
  finanzas: FichaFinanzas;
  isLiveStudent: boolean;
  errorAccion: string | null;
}

/** Contratación, planes de membresía, renovación manual y extensión excepcional. */
export function ContratacionPanel({
  finanzas,
  rutinaActiva,
  isLiveStudent,
  errorAccion,
  onRegistrarRenovacion,
  onExtenderExcepcional,
}: ContratacionPanelProps) {
  // Sin React Compiler: `getPlanBadge` compara con la hora actual en cada render.
  "use no memo";

  const {
    contratacion,
    estadoCuenta,
    proximaFechaAnclada,
    cobroItem,
    planesCobros,
    todasContratacionesAlumno,
    planes: { setAsignarAbierto: setModalAsignarPlanAbierto },
    renovacion: {
      medio: renovMedio,
      setMedio: setRenovMedio,
      monto: renovMonto,
      setMonto: setRenovMonto,
      guardando: isRenovando,
      confirmar: handleRegistrarRenovacion,
    },
    extension: {
      fecha: extFecha,
      setFecha: setExtFecha,
      motivo: extMotivo,
      setMotivo: setExtMotivo,
      guardando: isExtendiendoExc,
      confirmar: handleExtenderExcepcional,
    },
  } = finanzas;

  return (
    /* Estado comercial y contratación (ADR-001: entidades/estados separados) */
    <Card data-testid="contratacion-panel">
        <CardHeader className="pb-3">
          <CardTitle>
            Estado comercial y contratación
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-5 p-4 pt-0 sm:p-6 sm:pt-0">
          <div className="s-mosaico s-mosaico--4">
            <div className="s-bloque">
              <p className="s-t-label">
                Estado de la cuenta
              </p>
              <div className="mt-1.5" data-testid="estado-cuenta">
                {getCuentaBadge(estadoCuenta)}
              </div>
            </div>
            <div className="s-bloque">
              <p className="s-t-label">
                Estado de la contratación
              </p>
              <div className="mt-1.5" data-testid="estado-contratacion">
                {getContratacionBadge(contratacion.estado)}
              </div>
            </div>
            <div className="s-bloque">
              <p className="s-t-label">
                Vencimiento
              </p>
              <p
                className="mt-1 text-sm font-bold text-foreground"
                data-testid="fecha-vencimiento"
              >
                {fechaCorta(contratacion.fecha_fin)}
              </p>
              <p className="text-xs text-muted-foreground">
                Día {contratacion.dia_vencimiento} anclado
              </p>
            </div>
            <div className="s-bloque">
              <p className="s-t-label">
                Estado de la rutina
              </p>
              <div className="mt-1.5" data-testid="estado-rutina">
                {rutinaActiva ? (
                  getPlanBadge(rutinaActiva.estado, rutinaActiva.fecha_fin)
                ) : (
                  <Badge variant="outline">Sin rutina</Badge>
                )}
              </div>
            </div>
          </div>

          {/* Cabecera y Acción Rápida de Asignación / Cambio de Plan */}
          <div className="flex items-center justify-between pt-2">
            <div>
              <h4 className="text-sm font-bold text-foreground flex items-center gap-2">
                Planes de membresía
                {todasContratacionesAlumno.length > 1 && (
                  <Badge variant="outline">
                    Varias actividades ({todasContratacionesAlumno.length} planes)
                  </Badge>
                )}
              </h4>
              <p className="text-xs text-muted-foreground">
                Membresías activas del alumno.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <StudioButton
                size="sm"
                variant="outline"
                onClick={() => setModalAsignarPlanAbierto(true)}
                data-testid="btn-asignar-nuevo-plan"
                
              >
                <Plus className="s-ic s-ic-16" aria-hidden="true" />
                Asignar o cambiar plan
              </StudioButton>
              <StudioButton
                size="sm"
                variant="outline"
                onClick={() => setModalAsignarPlanAbierto(true)}
                data-testid="btn-asignar-plan"
                className="sr-only"
                aria-hidden="true"
                tabIndex={-1}
              >
                Asignar
              </StudioButton>
            </div>
          </div>

          {/* Plan de Membresía y Actividad Presencial (GH #122 / GOZS-362 / GOZS-642) */}
          <div className="space-y-3" data-testid="membresia-clases-panel">
            {todasContratacionesAlumno.length === 0 && !cobroItem ? (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-border bg-muted p-4"
                data-testid="sin-plan-asignado-panel"
              >
                <div>
                  <p className="text-sm font-semibold text-foreground">Sin plan asignado</p>
                  <p className="text-xs text-muted-foreground">
                    Asigná un plan o actividad para registrar la suscripción y el cobro en Studio.
                  </p>
                </div>
                <StudioButton
                  size="sm"
                  variant="default"
                  onClick={() => setModalAsignarPlanAbierto(true)}
                  data-testid="btn-asignar-plan-sin-plan"
                  
                >
                  Asignar plan
                </StudioButton>
              </div>
            ) : null}
            {todasContratacionesAlumno.map((c, idx) => {
              const plan = planesCobros.find((p) => p.id === c.plan_membresia_id);
              const nombrePlan =
                plan?.nombre ??
                (!isLiveStudent && c.plan_membresia_id === "demo-plan-funcional-2x"
                  ? "Funcional 2x semana"
                  : !isLiveStudent && c.plan_membresia_id === "demo-plan-pase-libre"
                  ? "Pase libre Funcional + Boxeo"
                  : c.actividad === "BOXEO"
                  ? "Boxeo"
                  : c.actividad === "FUNCIONAL"
                  ? "Funcional"
                  : c.tipo_servicio === "ASESORIA_ONLINE"
                  ? "Rutina online"
                  : c.plan_membresia_id ?? "Plan presencial");

              const esGratis = c.precio_pactado === 0 || plan?.precio === 0;

              return (
                <div
                  key={c.id || idx}
                  className="grid grid-cols-1 sm:grid-cols-2 gap-3 s-bloque"
                  data-testid="item-plan-desglose"
                >
                  <div className="s-bloque">
                    <div className="flex items-center justify-between">
                      <p className="s-t-label">
                        Plan {todasContratacionesAlumno.length > 1 ? `#${idx + 1}` : "de membresía"}
                      </p>
                      {esGratis ? (
                        <Badge
                          variant="default"
                          className="bg-neutral-soft text-neutral-soft-foreground border-neutral-soft-border text-xs font-bold"
                          data-testid="badge-corpo-0"
                        >
                          CORPO $0
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-xs font-bold">
                          {c.precio_pactado ? formatearDinero(c.precio_pactado) : "Membresía"}
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-bold text-foreground" data-testid="plan-membresia-nombre">
                      {nombrePlan}
                    </p>
                    <p className="text-xs text-muted-foreground" data-testid="plan-membresia-detalle">
                      {c.tipo_servicio === "ASESORIA_ONLINE" || plan?.actividad_tipo === "RUTINAS"
                        ? "Asesoría online · Sin límite de clases"
                        : !isLiveStudent && c.plan_membresia_id === "demo-plan-funcional-2x"
                        ? "Límite: 2 clases por semana · $25.000/mes"
                        : !isLiveStudent && c.plan_membresia_id === "demo-plan-pase-libre"
                        ? "Pase libre sin límite semanal · $40.000/mes"
                        : plan?.limite_semanal
                        ? `Límite: ${plan.limite_semanal} clases por semana`
                        : "Pase libre sin límite semanal"}
                    </p>
                    {plan?.notas && (
                      <p className="mt-1 s-t-sec" data-testid="plan-membresia-notas">
                        <FileText className="s-ic s-ic-16" aria-hidden="true" /> {plan.notas}
                      </p>
                    )}
                  </div>

                  <div className="s-bloque">
                    <p className="s-t-label">
                      Actividad de la contratación
                    </p>
                    <p className="mt-1 text-sm font-bold text-foreground" data-testid="actividad-contratacion">
                      {c.actividad
                        ? c.actividad === "FUNCIONAL"
                          ? "Funcional"
                          : c.actividad === "BOXEO"
                          ? "Boxeo"
                          : c.actividad
                        : c.tipo_servicio === "ASESORIA_ONLINE" || plan?.actividad_tipo === "RUTINAS"
                        ? "Rutina online (Asesoría)"
                        : "Funcional + Boxeo (Pase libre)"}
                    </p>
                    <p className="text-xs text-muted-foreground" data-testid="tipo-servicio-contratacion">
                      {c.tipo_servicio === "ASESORIA_ONLINE" || plan?.actividad_tipo === "RUTINAS"
                        ? "Modalidad online"
                        : "Modalidad presencial"}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="s-form s-form--2">
            {/* Renovación manual (Transferencia / Efectivo) */}
            <div
              className="space-y-3 rounded-lg border border-border p-3.5"
              data-testid="renovacion-manual"
            >
              <div>
                <h4 className="text-sm font-semibold text-foreground">
                  Renovación manual
                </h4>
                <p className="text-xs text-muted-foreground">
                  No se corre la fecha: el próximo corte queda el{" "}
                  <strong className="text-foreground">
                    {fechaCorta(proximaFechaAnclada)}
                  </strong>{" "}
                  (día {contratacion.dia_vencimiento}).
                </p>
              </div>
              <div className="s-form s-form--2">
                <Field label="Medio de pago">
                  <Select
                    value={renovMedio}
                    onChange={(e) => setRenovMedio(e.target.value as MedioPago)}
                    data-testid="renovacion-medio"
                  >
                    <option value="TRANSFERENCIA">Transferencia</option>
                    <option value="EFECTIVO">Efectivo</option>
                  </Select>
                </Field>
                <Field label="Monto">
                  <Input
                    type="number"
                    inputMode="decimal"
                    min={0}
                    value={renovMonto}
                    onChange={(e) => setRenovMonto(e.target.value)}
                    placeholder="0"
                    data-testid="renovacion-monto"
                  />
                </Field>
              </div>
              <StudioButton
                className="w-full"
                onClick={handleRegistrarRenovacion}
                disabled={isRenovando || !onRegistrarRenovacion}
                data-testid="renovacion-confirmar"
              >
                {isRenovando
                  ? "Confirmando…"
                  : "Confirmar renovación y pago"}
              </StudioButton>
            </div>

            {/* Extensión excepcional (motivo obligatorio) */}
            <div
              className="space-y-3 rounded-lg border border-warning-soft-border bg-warning-soft p-3.5"
              data-testid="extension-excepcional"
            >
              <div>
                <h4 className="text-sm font-semibold text-foreground">
                  Extensión excepcional
                </h4>
                <p className="text-xs text-muted-foreground">
                  Fuera de ciclo. Requiere motivo obligatorio para auditoría.
                </p>
              </div>
              <Field label="Nueva fecha de vencimiento">
                <Input
                  type="date"
                  value={extFecha}
                  onChange={(e) => setExtFecha(e.target.value)}
                  data-testid="extension-fecha"
                />
              </Field>
              <Field label="Motivo (obligatorio)" required>
                <Textarea
                  value={extMotivo}
                  onChange={(e) => setExtMotivo(e.target.value)}
                  rows={2}
                  placeholder="Ej.: compensación por lesión / viaje coordinado con el equipo."
                  data-testid="extension-motivo"
                />
              </Field>
              <StudioButton
                variant="outline"
                className="w-full"
                onClick={handleExtenderExcepcional}
                disabled={
                  isExtendiendoExc ||
                  !onExtenderExcepcional ||
                  !extFecha ||
                  !extMotivo.trim()
                }
                data-testid="extension-confirmar"
              >
                {isExtendiendoExc
                  ? "Aplicando…"
                  : "Aplicar extensión excepcional"}
              </StudioButton>
              {errorAccion && (
                <Alert variant="destructive" data-testid="error-accion-coach">{errorAccion}</Alert>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
  );
}
