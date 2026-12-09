import * as React from "react";
import {
  parsearBloquesLegales,
  parsearTramosLegales,
  TEXTO_CONSENTIMIENTO_MD,
} from "@/lib/legal/consentimiento";

/**
 * Renderiza el texto legal (subconjunto de markdown: `# título`, párrafos, **negrita**, *cursiva*)
 * como JSX, sin librería ni `dangerouslySetInnerHTML`. Lo usan `/legal/privacidad` y la
 * pantalla de consentimiento de la Athlete App.
 */
export function TextoLegal({
  markdown = TEXTO_CONSENTIMIENTO_MD,
  className,
  tituloClassName,
  parrafoClassName,
  omitirTitulo = false,
}: {
  markdown?: string;
  className?: string;
  tituloClassName?: string;
  parrafoClassName?: string;
  omitirTitulo?: boolean;
}) {
  const bloques = parsearBloquesLegales(markdown);
  return (
    <div className={className} data-testid="texto-legal">
      {bloques.map((b, i) => {
        if (b.tipo === "titulo") {
          return omitirTitulo ? null : (
            <h1 key={i} className={tituloClassName}>
              {b.texto}
            </h1>
          );
        }
        return (
          <p key={i} className={parrafoClassName}>
            {parsearTramosLegales(b.texto).map((t, j) =>
              t.estilo === "negrita" ? (
                <strong key={j}>{t.texto}</strong>
              ) : t.estilo === "cursiva" ? (
                <em key={j}>{t.texto}</em>
              ) : (
                <React.Fragment key={j}>{t.texto}</React.Fragment>
              ),
            )}
          </p>
        );
      })}
    </div>
  );
}
