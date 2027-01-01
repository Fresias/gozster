import * as React from "react";
import { AlertTriangle } from "@/components/ui/icons-iniciales";
import { etiquetaNivelDolor } from "@/lib/dolor";
import type { CeldaSalud } from "@/lib/metricas-salud";

/**
 * La marca de una zona. Es un dibujo (`aria-hidden`): quien la usa escribe al lado lo que dice (`leerCelda`).
 *
 * El grado no depende del color:
 *  - el número de adentro es la EVA;
 *  - la forma cambia con el grado (leve redonda, moderado de puntas redondeadas, alto cuadrada);
 *  - un síntoma de alarma suma el triángulo (y es siempre «alto», tenga la EVA que tenga);
 *  - sin atender va llena; atendido, suave y con borde.
 * Lo declarado en el cuestionario es un anillo, solo o alrededor del dolor.
 */
export function MarcaZona({ celda }: { celda: Pick<CeldaSalud, "declarada" | "dolor"> }) {
  const d = celda.dolor;
  if (!d) {
    return celda.declarada ? <span className="s-zonas__anillo" aria-hidden="true" /> : <span className="s-zonas__punto" aria-hidden="true" />;
  }
  const marca = (
    <span
      className="s-zonas__marca"
      data-grado={etiquetaNivelDolor(d.nivel)}
      data-estado={d.estado === "PENDIENTE" ? "sin-atender" : "atendido"}
      aria-hidden="true"
    >
      {d.alarma ? <AlertTriangle className="s-ic" aria-hidden="true" /> : null}
      {d.eva}
    </span>
  );
  return celda.declarada ? (
    <span className="s-zonas__anillo" aria-hidden="true">
      {marca}
    </span>
  ) : (
    marca
  );
}

const SIN_ATENDER = { estado: "PENDIENTE", fecha: null, reportes: 1, alarma: false } as const;

/** Qué significa cada marca, con ejemplos dibujados y el texto al lado. */
export function LeyendaZonas() {
  return (
    <ul className="s-zonas__leyenda" aria-label="Qué significa cada marca" data-testid="salud-leyenda">
      <li>
        <MarcaZona celda={{ declarada: true, dolor: null }} />
        Lo declaró en el cuestionario
      </li>
      <li>
        Dolor activo sin atender:
        <MarcaZona celda={{ declarada: false, dolor: { ...SIN_ATENDER, eva: 2, nivel: "bajo" } }} />
        leve
        <MarcaZona celda={{ declarada: false, dolor: { ...SIN_ATENDER, eva: 5, nivel: "medio" } }} />
        moderado
        <MarcaZona celda={{ declarada: false, dolor: { ...SIN_ATENDER, eva: 8, nivel: "alto" } }} />
        alto
      </li>
      <li>
        <MarcaZona celda={{ declarada: false, dolor: { ...SIN_ATENDER, estado: "ATENDIDO", eva: 5, nivel: "medio" } }} />
        Dolor atendido
      </li>
      <li>
        <MarcaZona celda={{ declarada: false, dolor: { ...SIN_ATENDER, alarma: true, eva: 3, nivel: "alto" } }} />
        Con síntoma de alarma
      </li>
      <li>El número es la EVA (0 a 10)</li>
    </ul>
  );
}
