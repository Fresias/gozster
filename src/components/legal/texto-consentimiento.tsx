import * as React from "react";
import { CONSENTIMIENTO_SECCIONES } from "@/lib/consentimiento-texto";

/** Texto del consentimiento como JSX estático (sin librería de markdown). Sin hooks: sirve en server y client. */
export function TextoConsentimiento({ className }: { className?: string }) {
  return (
    <div className={className} data-testid="texto-consentimiento">
      {CONSENTIMIENTO_SECCIONES.map((seccion, i) =>
        seccion.titulo ? (
          <p key={i} className="m-0">
            <b>{seccion.titulo}:</b> {seccion.texto}
          </p>
        ) : (
          <p key={i} className="m-0 italic">
            {seccion.texto}
          </p>
        ),
      )}
    </div>
  );
}
