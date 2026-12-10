import * as React from "react";

/** Esqueleto v7: misma silueta que Inicio (título, tarjeta héroe y lista de días). */
export default function AthleteLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Cargando entrenamiento"
      data-testid="athlete-loading-skeleton"
      className="a-view"
    >
      <span className="sr-only">Cargando entrenamiento</span>
      <span className="a-skel" style={{ width: 150, height: 26 }} aria-hidden="true" />
      <span className="a-skel a-skel-hero" aria-hidden="true" />
      <span className="a-skel" style={{ width: 84, height: 14, marginTop: 8 }} aria-hidden="true" />
      <div className="a-card" aria-hidden="true">
        {[0, 1, 2].map((idx) => (
          <div key={idx} className="a-skel-row">
            <span className="a-skel" style={{ width: 40, height: 40 }} />
            <span style={{ flex: 1, display: "grid", gap: 8 }}>
              <span className="a-skel" style={{ width: "46%", height: 14 }} />
              <span className="a-skel" style={{ width: "64%", height: 12 }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
