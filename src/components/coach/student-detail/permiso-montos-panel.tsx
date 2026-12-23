"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { ConfirmacionStudio } from "@/components/coach/confirmaciones";
import { DollarSign } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";

export interface PermisoMontosPanelProps {
  /** Nombre del entrenador auxiliar (perfil que se está viendo). */
  nombre: string;
  /** Valor guardado de `perfiles.acceso_financiero`. */
  permitido: boolean;
  onCambiar: (permitido: boolean) => Promise<{ ok: boolean; error?: string }>;
  /** Permite renderizar el diálogo de confirmación abierto en tests deterministas. */
  initialConfirmDialogOpen?: boolean;
}

/**
 * GOZS-1412: interruptor «Puede ver montos ($)» en el perfil de un entrenador auxiliar. Solo lo
 * renderiza el ADMIN (la base además rechaza a cualquier otro). Habilitarlo pide confirmación.
 */
export function PermisoMontosPanel({
  nombre,
  permitido,
  onCambiar,
  initialConfirmDialogOpen = false,
}: PermisoMontosPanelProps) {
  const [isSaving, setIsSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = React.useState(initialConfirmDialogOpen);

  const guardar = async (valor: boolean) => {
    if (isSaving) return;
    setIsSaving(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await onCambiar(valor);
      if (!res.ok) {
        setErrorMsg(res.error ?? "No pudimos guardar el permiso para ver montos.");
      } else {
        setConfirmOpen(false);
        setStatusMsg(valor ? "Ahora puede ver montos ($)." : "Ya no puede ver montos ($).");
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggle = () => {
    if (isSaving) return;
    if (!permitido) {
      setErrorMsg(null);
      setConfirmOpen(true);
      return;
    }
    void guardar(false);
  };

  return (
    <div className="s-bloque space-y-3" data-testid="permiso-montos-panel">
      <div className="flex flex-wrap items-center justify-between gap-3 s-bloque s-bloque--borde">
        <div className="min-w-0 flex-1">
          <p className="s-t-strong text-foreground">Puede ver montos ($)</p>
          <p className="s-t-sec text-muted-foreground">
            Cobros, cuotas, pagos y totales del negocio. Sin este permiso los ve como ***.
          </p>
        </div>
        <Badge variant={permitido ? "warning" : "secondary"} data-testid="badge-permiso-montos">
          {permitido ? "Ve montos" : "Montos ocultos"}
        </Badge>
        <StudioButton
          type="button"
          variant={permitido ? "default" : "secondary"}
          size="sm"
          role="switch"
          aria-checked={permitido}
          aria-label="Puede ver montos ($)"
          onClick={handleToggle}
          disabled={isSaving}
          data-testid="toggle-puede-ver-montos"
          className="min-h-11"
        >
          {isSaving ? "Guardando…" : permitido ? "Revocar" : "Habilitar"}
        </StudioButton>
      </div>

      {errorMsg && !confirmOpen && (
        <Alert variant="destructive" role="alert" data-testid="error-permiso-montos">
          {errorMsg}
        </Alert>
      )}
      {statusMsg && (
        <Alert variant="success" role="status" data-testid="aviso-permiso-montos">
          {statusMsg}
        </Alert>
      )}

      <ConfirmacionStudio
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="¿Mostrarle los montos?"
        titleId="dialog-permiso-montos-titulo"
        description={
          <>
            <strong className="text-foreground">{nombre}</strong> va a ver cobros, cuotas y pagos de sus alumnos y los
            totales del negocio, igual que vos, hasta que lo revoques.
          </>
        }
        icon={<DollarSign className="s-ic s-ic-20" />}
        confirmLabel="Mostrar montos"
        busyLabel="Habilitando…"
        busy={isSaving}
        error={errorMsg}
        onConfirm={() => void guardar(true)}
        testIds={{ cancel: "btn-cancelar-permiso-montos", confirm: "btn-confirmar-permiso-montos" }}
        data-testid="dialog-confirmar-permiso-montos"
      />
    </div>
  );
}
