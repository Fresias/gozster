"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { AlertTriangle } from "@/components/ui/icons-iniciales";
import { StudioButton } from "@/components/coach/glass";
import { reportarErrorAppDiferido as reportarErrorApp } from "@/lib/reportar-error-app-diferido";

export interface StudioErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function StudioError({ error, reset }: StudioErrorProps) {
  const ultimoErrorReportadoRef = React.useRef<unknown>(null);

  React.useEffect(() => {
    console.error("Coach Studio Error Boundary:", error);
    if (ultimoErrorReportadoRef.current === error) return;
    ultimoErrorReportadoRef.current = error;
    void reportarErrorApp({
      contexto: "studio_error_boundary",
      mensajeHumano: "Error inesperado en pantalla de Coach Studio",
      error,
    });
  }, [error]);

  return (
    <main
      data-testid="studio-error-boundary"
      className="s-error-ruta"
      role="alert"
      aria-live="assertive"
    >
      {/* L01-P15 · K16 en tono de error dentro de K4 */}
      <Card>
        <span className="s-error-ruta__ic">
          <AlertTriangle className="s-ic s-ic-24" />
        </span>

        <h2 className="s-t-title text-foreground">No pudimos cargar la vista</h2>
        <p className="s-t-body s-error-ruta__texto">
          Ocurrió un error al cargar el contenido de Coach Studio. Podés volver a intentarlo ahora.
        </p>

        <StudioButton
          type="button"
          onClick={() => reset()}
          data-testid="studio-error-retry-btn"
        >
          Reintentar
        </StudioButton>
      </Card>
    </main>
  );
}
