"use client";

import * as React from "react";
import { reportarErrorApp } from "@/lib/reportar-error-app";

export interface AthleteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function AthleteError({ error, reset }: AthleteErrorProps) {
  const ultimoErrorReportadoRef = React.useRef<unknown>(null);

  React.useEffect(() => {
    console.error("Athlete App Error Boundary:", error);
    if (ultimoErrorReportadoRef.current === error) return;
    ultimoErrorReportadoRef.current = error;
    void reportarErrorApp({
      contexto: "athlete_error_boundary",
      mensajeHumano: "Error inesperado en pantalla de Athlete App",
      error,
    });
  }, [error]);

  return (
    <div data-testid="athlete-error-boundary" className="a-view a-stagger" role="alert" aria-live="assertive">
      <section className="a-card a-state">
        <span className="a-ic">
          <svg
            width={24}
            height={24}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
            />
          </svg>
        </span>
        <h2 className="a-t-title">No pudimos cargar la vista</h2>
        <p className="a-t-sec">Ocurrió un error inesperado al cargar la pantalla del atleta.</p>
        <button
          type="button"
          onClick={() => reset()}
          className="a-btn"
          data-testid="athlete-error-retry-btn"
        >
          Reintentar
        </button>
      </section>
    </div>
  );
}
