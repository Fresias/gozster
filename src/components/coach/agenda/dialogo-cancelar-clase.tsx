"use client";

import { AlertTriangle } from "@/components/ui/icons";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { OptionCard } from "@/components/ui/option-card";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";
import type { Agenda } from "./use-agenda";
import type { CancelarClase } from "./use-cancelar-clase";

const MOTIVO_MINIMO = 5;

interface DialogoCancelarClaseProps {
  cancelacion: CancelarClase;
  inscriptosClase: Agenda["inscriptosClase"];
}

/** Confirmación accesible de «Cancelar clase» (GOZS-399). */
export function DialogoCancelarClase({ cancelacion, inscriptosClase }: DialogoCancelarClaseProps) {
  const {
    cancelDialogAbierto,
    setCancelDialogAbierto,
    cancelandoClase,
    motivo,
    setMotivo,
    pushearAvisoInicio,
    setPushearAvisoInicio,
    confirmarCancelacion,
  } = cancelacion;

  return (
    <ConfirmacionStudio
      open={cancelDialogAbierto}
      onOpenChange={setCancelDialogAbierto}
      forceMount
      fullOnMobile
      title="¿Cancelar la clase?"
      titleId="cancelar-clase-titulo"
      description={
        inscriptosClase.length === 0
          ? "Esta clase no tiene alumnos inscriptos. Queda en la agenda tachada como cancelada, sin enviar mensajes."
          : "Al cancelar, se anularán las reservas de todos los alumnos anotados y se les notificará por chat."
      }
      cancelLabel="Volver"
      confirmLabel="Cancelar clase"
      busyLabel="Cancelando…"
      destructive
      busy={cancelandoClase}
      confirmDisabled={inscriptosClase.length > 0 && motivo.trim().length < MOTIVO_MINIMO}
      onConfirm={() => void confirmarCancelacion()}
      testIds={{ confirm: "confirm-cancel-class-btn" }}
      data-testid="cancel-class-dialog"
    >
      {inscriptosClase.length > 0 && (
        <Alert
          variant="warning"
          icon={<AlertTriangle className="s-ic s-ic-16 h-4 w-4" aria-hidden="true" />}
          data-testid="cancel-affected-athletes-warning"
        >
          Atención: {inscriptosClase.length}{" "}
          {inscriptosClase.length === 1
            ? "alumno inscripto se verá afectado"
            : "alumnos inscriptos se verán afectados"}{" "}
          y recibirán aviso de cancelación.
        </Alert>
      )}

      <Field
        label={
          inscriptosClase.length === 0
            ? "Motivo o nota (opcional)"
            : `Motivo de la cancelación (mínimo ${MOTIVO_MINIMO} caracteres)`
        }
      >
        <Textarea
          id="motivo-cancelacion"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          minLength={MOTIVO_MINIMO}
          rows={3}
          placeholder={
            inscriptosClase.length === 0
              ? "Opcional: motivo o nota…"
              : "Ej.: Feriado nacional, el profesor no puede venir…"
          }
          data-testid="cancel-class-reason"
        />
      </Field>

      {inscriptosClase.length > 0 && (
        <div data-testid="cancel-push-home-label">
          <OptionCard
            type="checkbox"
            id="pushear-aviso-inicio"
            checked={pushearAvisoInicio}
            onChange={(e) => setPushearAvisoInicio(e.target.checked)}
            title="Avisar al abrir la app"
            description="Muestra la tarjeta de aviso destacada apenas el alumno abra GOZSter."
            data-testid="cancel-push-home-checkbox"
          />
        </div>
      )}
    </ConfirmacionStudio>
  );
}
