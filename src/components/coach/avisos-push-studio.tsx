"use client";

// GOZS-1837: «Activar avisos» en la bandeja de chat de Studio (antes solo estaba en el chat del alumno),
// para que al coach le llegue el push cuando le escribe un alumno.
import * as React from "react";
import { Check } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import { useAvisosPush } from "@/lib/use-avisos-push";

export function AvisosPushStudio() {
  const { habilitado, estado, alternar } = useAvisosPush(null, "Te avisamos cuando te escriba un alumno.");
  if (!habilitado) return null;
  return (
    <div className="flex items-center gap-2" data-testid="studio-push-container">
      <span className="s-t-sec min-w-0 flex-1 text-muted-foreground" role="status">
        {estado.message ||
          (estado.isSubscribed
            ? "Te avisamos cuando te escriba un alumno."
            : "¿Querés recibir un aviso cuando te escriba un alumno?")}
      </span>
      <StudioButton
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0"
        data-testid="studio-toggle-push-btn"
        aria-pressed={estado.isSubscribed}
        disabled={estado.loading}
        onClick={() => void alternar()}
      >
        {estado.loading ? (
          "…"
        ) : estado.isSubscribed ? (
          <>
            <Check className="s-ic s-ic-16" aria-hidden="true" /> Avisos activos
          </>
        ) : (
          "Activar avisos"
        )}
      </StudioButton>
    </div>
  );
}
