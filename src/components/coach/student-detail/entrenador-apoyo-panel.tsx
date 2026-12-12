"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui/field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DollarSign } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import {
  filtrarCandidatosEntrenadorApoyo,
  type CoachCandidato,
} from "@/lib/entrenador-apoyo";
import type { Perfil } from "@/types/database.types";

export interface EntrenadorApoyoPanelProps {
  alumno: Perfil;
  coaches: CoachCandidato[];
  puedeGestionar: boolean;
  esViewerApoyo?: boolean;
  onAsignarApoyo: (profesorApoyoId: string) => Promise<{ ok: boolean; error?: string }>;
  onQuitarApoyo: () => Promise<{ ok: boolean; error?: string }>;
  onCambiarAccesoFinanciero: (acceso: boolean) => Promise<{ ok: boolean; error?: string }>;
  /** Permite renderizar el diálogo de confirmación abierto en tests deterministas. */
  initialConfirmDialogOpen?: boolean;
}

const ETIQUETA_ROL: Record<CoachCandidato["rol"], string> = {
  ENTRENADOR: "Entrenador",
  ADMIN: "Administrador",
  ALUMNO: "Alumno",
};

export function EntrenadorApoyoPanel({
  alumno,
  coaches,
  puedeGestionar,
  esViewerApoyo = false,
  onAsignarApoyo,
  onQuitarApoyo,
  onCambiarAccesoFinanciero,
  initialConfirmDialogOpen = false,
}: EntrenadorApoyoPanelProps) {
  const candidatos = React.useMemo(
    () => filtrarCandidatosEntrenadorApoyo(coaches, alumno),
    [coaches, alumno],
  );

  const [selectedCoachId, setSelectedCoachId] = React.useState<string>("");
  const [isSaving, setIsSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(initialConfirmDialogOpen);

  React.useEffect(() => {
    if (!selectedCoachId && candidatos.length > 0) {
      setSelectedCoachId(candidatos[0]!.id);
    } else if (
      selectedCoachId &&
      candidatos.length > 0 &&
      !candidatos.some((c) => c.id === selectedCoachId)
    ) {
      setSelectedCoachId(candidatos[0]!.id);
    }
  }, [candidatos, selectedCoachId]);

  const apoyoId = alumno.profesor_apoyo_id ?? null;
  const accesoFinanciero = Boolean(apoyoId && alumno.apoyo_acceso_financiero);

  const apoyoActual = React.useMemo(
    () => (apoyoId ? coaches.find((c) => c.id === apoyoId) ?? null : null),
    [apoyoId, coaches],
  );
  const apoyoNombre = apoyoActual?.nombre ?? "Entrenador asignado";

  const abrirConfirmacionFinanciera = () => {
    setErrorMsg(null);
    setConfirmOpen(true);
  };

  const cerrarConfirmacionFinanciera = () => {
    setConfirmOpen(false);
  };

  const handleAsignar = async () => {
    if (!selectedCoachId || isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onAsignarApoyo(selectedCoachId);
      if (!res.ok) {
        setErrorMsg(res.error ?? "No se pudo asignar el entrenador de apoyo.");
      } else {
        setStatusMsg("Entrenador de apoyo asignado sin acceso financiero ($).");
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuitar = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onQuitarApoyo();
      if (!res.ok) {
        setErrorMsg(res.error ?? "No se pudo dar de baja al entrenador de apoyo.");
      } else {
        cerrarConfirmacionFinanciera();
        setStatusMsg("Entrenador de apoyo dado de baja manualmente.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleFinancieroClick = async () => {
    if (isSaving || !apoyoId) return;
    if (!accesoFinanciero) {
      // Habilitar permiso financiero ($) siempre exige confirmación explícita.
      abrirConfirmacionFinanciera();
      return;
    }
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onCambiarAccesoFinanciero(false);
      if (!res.ok) {
        setErrorMsg(res.error ?? "No se pudo revocar el acceso financiero ($).");
      } else {
        setStatusMsg("Acceso financiero ($) revocado.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmarAccesoFinanciero = async () => {
    if (isSaving || !apoyoId) return;
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onCambiarAccesoFinanciero(true);
      if (!res.ok) {
        setErrorMsg(res.error ?? "No se pudo habilitar el acceso financiero ($).");
      } else {
        cerrarConfirmacionFinanciera();
        setStatusMsg("Acceso financiero ($) habilitado para el entrenador de apoyo.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="s-bloque space-y-3"
      data-testid="entrenador-apoyo-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="s-t-strong text-foreground">
            Entrenador de apoyo
          </h3>
          <p className="s-t-sec mt-1 text-muted-foreground">
            Colaboración manual sin fecha de vencimiento.
          </p>
        </div>
        {apoyoId ? (
          accesoFinanciero ? (
            <Badge
              variant="warning"
              data-testid="badge-apoyo-acceso-financiero"
            >
              Acceso financiero ($)
            </Badge>
          ) : (
            <Badge
              variant="secondary"
              data-testid="badge-apoyo-solo-entrenamiento"
            >
              Solo entrenamiento
            </Badge>
          )
        ) : (
          <Badge variant="outline" data-testid="badge-sin-apoyo">
            Sin apoyo
          </Badge>
        )}
      </div>

      {apoyoId ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 s-bloque s-bloque--borde">
            <div className="min-w-0">
              <p
                className="s-t-strong truncate text-foreground"
                data-testid="entrenador-apoyo-nombre"
              >
                {apoyoNombre}
              </p>
              <p className="s-t-sec text-muted-foreground">
                {accesoFinanciero
                  ? "Puede gestionar entrenamiento y finanzas ($) de este alumno."
                  : "Solo entrenamiento, rutinas y seguimiento (sin acceso a $)."}
              </p>
            </div>

            {puedeGestionar && (
              <StudioButton
                type="button"
                variant="destructive-soft"
                size="sm"
                onClick={handleQuitar}
                disabled={isSaving}
                data-testid="btn-quitar-entrenador-apoyo"
              >
                {isSaving ? "Guardando…" : "Dar de baja apoyo"}
              </StudioButton>
            )}
          </div>

          {puedeGestionar ? (
            <div className="flex flex-wrap items-center justify-between gap-3 s-bloque s-bloque--borde">
              <div className="min-w-0 flex-1">
                <p className="s-t-strong text-foreground">
                  Acceso financiero ($)
                </p>
                <p className="s-t-sec text-muted-foreground">
                  Permite ver y gestionar dinero, membresías, cobros y pagos de este alumno.
                </p>
              </div>
              <StudioButton
                type="button"
                variant={accesoFinanciero ? "default" : "secondary"}
                size="sm"
                role="switch"
                aria-checked={accesoFinanciero}
                aria-label="Acceso financiero ($)"
                onClick={handleToggleFinancieroClick}
                disabled={isSaving}
                data-testid="toggle-acceso-financiero-apoyo"
              >
                {accesoFinanciero ? "$ Activo · Revocar" : "Habilitar acceso ($)"}
              </StudioButton>
            </div>
          ) : esViewerApoyo ? (
            <p
              className="s-t-sec text-muted-foreground"
              data-testid="aviso-rol-entrenador-apoyo"
            >
              {accesoFinanciero
                ? "Operás como entrenador de apoyo con acceso financiero ($) habilitado por el titular."
                : "Operás como entrenador de apoyo: podés gestionar entrenamiento, rutinas y seguimiento sin acceso a dinero, membresías, cobros ni pagos."}
            </p>
          ) : null}
        </div>
      ) : puedeGestionar ? (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <Field label="Seleccionar entrenador de apoyo" className="flex-1">
              <Select
                value={selectedCoachId}
                onChange={(e) => setSelectedCoachId(e.target.value)}
                disabled={isSaving || candidatos.length === 0}
                data-testid="select-entrenador-apoyo"
              >
                {candidatos.length === 0 ? (
                  <option value="">Sin otros entrenadores disponibles</option>
                ) : (
                  candidatos.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre} · {ETIQUETA_ROL[c.rol] ?? c.rol}
                    </option>
                  ))
                )}
              </Select>
            </Field>
            <StudioButton
              variant="secondary"
              onClick={handleAsignar}
              disabled={isSaving || !selectedCoachId || candidatos.length === 0}
              data-testid="btn-asignar-entrenador-apoyo"
              className="shrink-0"
            >
              {isSaving ? "Asignando…" : "Asignar apoyo"}
            </StudioButton>
          </div>
          <p className="s-t-sec text-subtle-foreground">
            Se guarda con acceso financiero ($) desactivado por defecto y queda activo hasta darlo de baja manualmente.
          </p>
        </div>
      ) : (
        <p className="s-t-sec text-muted-foreground">
          Sin entrenador de apoyo asignado.
        </p>
      )}

      {errorMsg && (
        <Alert variant="destructive" role="alert" data-testid="error-entrenador-apoyo">
          {errorMsg}
        </Alert>
      )}

      {statusMsg && (
        <Alert variant="success" role="status" data-testid="aviso-entrenador-apoyo">
          {statusMsg}
        </Alert>
      )}

      {/* Confirmación explícita al activar Acceso financiero ($): K9 chico con rol alertdialog */}
      <Dialog
        open={confirmOpen}
        onOpenChange={(next) => {
          if (!next && !isSaving) cerrarConfirmacionFinanciera();
        }}
      >
        <DialogContent
          role="alertdialog"
          size="sm"
          aria-labelledby="dialog-acceso-financiero-titulo"
          data-testid="dialog-confirmar-acceso-financiero"
        >
          <DialogHeader>
            <span
              aria-hidden="true"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-warning-soft-border bg-warning-soft text-warning-soft-foreground"
            >
              <DollarSign className="s-ic s-ic-20" />
            </span>
            <DialogTitle id="dialog-acceso-financiero-titulo">
              Confirmar acceso financiero ($)
            </DialogTitle>
          </DialogHeader>
          <DialogBody className="space-y-4">
            <p className="s-t-sec m-0 text-muted-foreground">
              Estás por habilitar el permiso financiero ($) para{" "}
              <strong className="text-foreground">{apoyoNombre}</strong> sobre{" "}
              <strong className="text-foreground">{alumno.nombre_completo}</strong>.
            </p>
            <Alert variant="warning">
              <AlertDescription>
                Este entrenador podrá ver y gestionar <strong>dinero, membresías, cobros y pagos</strong>{" "}
                de {alumno.nombre_completo} hasta que revoques este permiso o des de baja al entrenador de apoyo.
              </AlertDescription>
            </Alert>
          </DialogBody>
          <DialogFooter>
            <StudioButton
              variant="secondary"
              onClick={cerrarConfirmacionFinanciera}
              disabled={isSaving}
              data-testid="btn-cancelar-acceso-financiero"
            >
              Cancelar
            </StudioButton>
            <StudioButton
              variant="default"
              onClick={handleConfirmarAccesoFinanciero}
              disabled={isSaving}
              data-testid="btn-confirmar-acceso-financiero"
            >
              {isSaving ? "Habilitando…" : "Confirmar acceso ($)"}
            </StudioButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
