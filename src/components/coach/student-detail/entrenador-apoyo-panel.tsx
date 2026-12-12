"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Field } from "@/components/ui/field";
import { Alert } from "@/components/ui/alert";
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
}: EntrenadorApoyoPanelProps) {
  const candidatos = React.useMemo(
    () => filtrarCandidatosEntrenadorApoyo(coaches, alumno),
    [coaches, alumno],
  );

  const [selectedCoachId, setSelectedCoachId] = React.useState<string>("");
  const [isSaving, setIsSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);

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

  const apoyoActual = React.useMemo(
    () => (apoyoId ? coaches.find((c) => c.id === apoyoId) ?? null : null),
    [apoyoId, coaches],
  );
  const apoyoNombre = apoyoActual?.nombre ?? "Entrenador asignado";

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
        setStatusMsg("Entrenador de apoyo asignado.");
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
        setStatusMsg("Entrenador de apoyo dado de baja manualmente.");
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
          <Badge
            variant="secondary"
            data-testid="badge-apoyo-solo-entrenamiento"
          >
            Entrenamiento
          </Badge>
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
                Entrenamiento, rutinas y seguimiento. Los montos dependen del permiso de su perfil.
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

          {esViewerApoyo ? (
            <p
              className="s-t-sec text-muted-foreground"
              data-testid="aviso-rol-entrenador-apoyo"
            >
              Operás como entrenador de apoyo: podés gestionar entrenamiento, rutinas y seguimiento.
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
            Queda activo hasta darlo de baja manualmente.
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

    </div>
  );
}
