"use client";

/** Referencia de colores de la Agenda (solo con el vidrio prendido). */
export function LeyendaActividades() {
  return (
    <span className="s-agenda-leyenda" data-testid="agenda-leyenda-actividades">
      <span>
        <i className="s-dot s-dot--funcional" aria-hidden="true" /> Funcional
      </span>
      <span>
        <i className="s-dot s-dot--boxeo" aria-hidden="true" /> Boxeo
      </span>
    </span>
  );
}
